import * as React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMockValleyApi } from '@valley/plugin-testkit'
import { parse } from 'yaml'
import BaseEditor from '../src/BaseEditor'
import { forgetCalendarState } from '../src/views/CalendarView'
import css from '../src/styles'
import { register } from '../src/index'
import {
  calendarEvents, formatMoment, layoutSpans, layoutTimed, monthWeeks, parseMoment, startOfWeek, weekStartIndex,
} from '../src/calendarLayout'
import type { BaseRow } from '../src/engine/types'
import { rowsWithoutIcons } from './menuIcons'

const CALENDAR = [
  'views:',
  '  - type: calendar',
  '    name: Schedule',
  '    startDate: note.start',
  '    endDate: note.end',
  '    weekStartDay: monday',
  '    order: [file.name, start, end]',
  '',
].join('\n')

const NOTES: Record<string, Record<string, string>> = {
  'Standup.md': { start: '2026-12-10T09:00', end: '2026-12-10T09:30' },
  'Retreat.md': { start: '2026-12-14', end: '2026-12-16' },
  'Review.md': { start: '2026-12-03' },
  'Winter break.md': { start: '2026-12-23', end: '2027-01-03' },
}

function noteFile(frontmatter: Record<string, unknown>): string {
  return `---\n${Object.entries(frontmatter).map(([key, value]) => `${key}: "${value}"`).join('\n')}\n---\n# Body\n`
}

type Place = 'standalone' | 'embed' | 'code block'
const PLACES: Place[] = ['standalone', 'embed', 'code block']

function mount(place: Place, source = CALENDAR, notes = NOTES) {
  const files: Record<string, string> = Object.fromEntries(Object.entries(notes).map(([path, frontmatter]) => [path, noteFile(frontmatter)]))
  if (place === 'code block') files['Note.md'] = `# Plan\n\n\`\`\`base\n${source}\`\`\`\n\nAfter äöü\n`
  else files['Plan.base'] = source
  if (place === 'embed') files['Note.md'] = '# Plan\n\n![[Plan.base#Schedule]]\n'
  const mock = createMockValleyApi({
    manifest: { id: 'bases' },
    files,
    indexEntries: Object.entries(notes).map(([relPath, frontmatter], index) => ({ relPath, title: relPath.replace('.md', ''), kind: 'note' as const, mtimeMs: 1000 + index, frontmatter })),
  })
  vi.spyOn(mock.api.ui, 'registerCatalogs').mockImplementation((catalogs) => {
    vi.spyOn(mock.api.ui, 't').mockImplementation((key, params) => (catalogs.en[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String((params as Record<string, unknown> | undefined)?.[name] ?? '')))
    return () => {}
  })
  vi.spyOn(mock.api.ui, 'language').mockReturnValue('en')
  register(mock.api)
  const element = place === 'standalone'
    ? <BaseEditor relPath="Plan.base" />
    : place === 'embed'
      ? <BaseEditor relPath="Plan.base" thisPath="Note.md" viewName="Schedule" />
      : <BaseEditor editableSource relPath="Note.md" thisPath="Note.md" source={source} />
  const sourcePath = place === 'code block' ? 'Note.md' : 'Plan.base'
  const savedBase = async () => {
    const content = await mock.api.realm.readFile(sourcePath)
    return parse(place === 'code block' ? /```base\n([\s\S]*?)```/.exec(content)![1] : content)
  }
  const frontmatter = async (path: string) => parse(/^---\n([\s\S]*?)\n---/.exec(await mock.api.realm.readFile(path))![1])
  return { mock, savedBase, frontmatter, ...render(element) }
}

function drag(from: HTMLElement, to: HTMLElement, init: { clientY?: number } = {}): void {
  const transfer = { setData: vi.fn(), getData: vi.fn(() => ''), effectAllowed: 'all', dropEffect: 'none', types: ['text/plain'] }
  fireEvent.dragStart(from, { dataTransfer: transfer })
  const at = (type: 'dragOver' | 'drop'): Event => {
    const dom = createEvent[type](to, { dataTransfer: transfer })
    for (const [key, value] of Object.entries(init)) Object.defineProperty(dom, key, { value })
    return dom
  }
  fireEvent(to, at('dragOver'))
  fireEvent(to, at('drop'))
  fireEvent.dragEnd(from, { dataTransfer: transfer })
}

const day = (container: HTMLElement, key: string, selector = '.base-calendar-month .base-calendar-day'): HTMLElement => {
  const node = container.querySelector<HTMLElement>(`${selector}[data-day="${key}"]`)
  if (!node) throw new Error(`no day ${key}`)
  return node
}
const event = (container: HTMLElement, id: string): HTMLElement => {
  const node = container.querySelector<HTMLElement>(`.base-calendar-event[data-base-row="${id}"]`)
  if (!node) throw new Error(`no event ${id}`)
  return node
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 10, 11, 0))
  forgetCalendarState()
})
afterEach(() => { vi.useRealTimers() })

const row = (id: string, raw: Record<string, unknown>): BaseRow => ({ id, cells: { 'file.name': id }, raw, widgets: {}, hasFrontmatter: true })

describe('calendar layout', () => {
  it('reads date-only, date-time and space-separated values in local time and rejects invalid dates', () => {
    expect(parseMoment(undefined, '2026-12-02')).toEqual({ date: new Date(2026, 11, 2), time: false })
    expect(parseMoment(undefined, '2026-12-02T09:15')).toEqual({ date: new Date(2026, 11, 2, 9, 15), time: true })
    expect(parseMoment(undefined, '2026-12-02 18:05:30')).toEqual({ date: new Date(2026, 11, 2, 18, 5, 30), time: true })
    expect(parseMoment({ __baseValue: 'date', value: '2026-12-02', time: false }, undefined)).toEqual({ date: new Date(2026, 11, 2), time: false })
    expect(parseMoment(undefined, '2026-02-30')).toBeNull()
    expect(parseMoment(undefined, 'soon')).toBeNull()
    expect(parseMoment(undefined, 42)).toBeNull()
  })

  it('treats date-only ends as inclusive, gives timed events without an end one hour and ignores ends before the start', () => {
    const events = calendarEvents([
      row('a', { 'note.start': '2026-12-14', 'note.end': '2026-12-16' }),
      row('b', { 'note.start': '2026-12-10T09:00' }),
      row('c', { 'note.start': '2026-12-05', 'note.end': '2026-12-01' }),
      row('d', { 'note.start': 'never' }),
    ], 'note.start', 'note.end')
    expect(events.map((item) => item.row.id)).toEqual(['c', 'b', 'a'])
    const [c, b, a] = events
    expect(a.end).toEqual(new Date(2026, 11, 17))
    expect(a.allDay).toBe(true)
    expect(b.end).toEqual(new Date(2026, 11, 10, 10, 0))
    expect(b.allDay).toBe(false)
    expect(c.end).toEqual(new Date(2026, 11, 6))
  })

  it('builds month weeks from the configured first weekday', () => {
    const monday = monthWeeks(new Date(2026, 11, 10), 1)
    expect(monday[0][0]).toEqual(new Date(2026, 10, 30))
    // Deliberate change (11 Dec): the month grid always has six weeks, so December 2026 ends with 4-10 January.
    expect(monday.at(-1)!.at(-1)).toEqual(new Date(2027, 0, 10))
    expect(monday).toHaveLength(6)
    const sunday = monthWeeks(new Date(2026, 11, 10), 0)
    expect(sunday[0][0]).toEqual(new Date(2026, 10, 29))
    expect(startOfWeek(new Date(2026, 11, 13), 1)).toEqual(new Date(2026, 11, 7))
  })

  it('reads every weekday as the first day of the week and falls back to Monday', () => {
    expect(['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map(weekStartIndex)).toEqual([0, 1, 2, 3, 4, 5, 6])
    expect(weekStartIndex('Friday')).toBe(5)
    expect(weekStartIndex(undefined)).toBe(1)
    expect(weekStartIndex('someday')).toBe(1)
    expect(monthWeeks(new Date(2026, 11, 10), 3)[0][0]).toEqual(new Date(2026, 10, 25))
    expect(monthWeeks(new Date(2026, 11, 10), 6)[0][0]).toEqual(new Date(2026, 10, 28))
    expect(startOfWeek(new Date(2026, 11, 10), 5)).toEqual(new Date(2026, 11, 4))
  })

  it('stacks overlapping spans in lanes and marks spans cut by the week edge', () => {
    const events = calendarEvents([
      row('long', { 'note.start': '2026-12-05', 'note.end': '2026-12-09' }),
      row('short', { 'note.start': '2026-12-08' }),
      row('later', { 'note.start': '2026-12-10', 'note.end': '2026-12-11' }),
    ], 'note.start', 'note.end')
    const week = Array.from({ length: 7 }, (_, index) => new Date(2026, 11, 7 + index))
    const segments = layoutSpans(events, week)
    expect(segments.map(({ event: item, from, to, lane, continuesBefore }) => [item.row.id, from, to, lane, continuesBefore])).toEqual([
      ['long', 0, 2, 0, true],
      ['short', 1, 1, 1, false],
      ['later', 3, 4, 0, false],
    ])
  })

  it('places overlapping timed events side by side and keeps separate ones full width', () => {
    const events = calendarEvents([
      row('a', { 'note.start': '2026-12-10T09:00', 'note.end': '2026-12-10T10:30' }),
      row('b', { 'note.start': '2026-12-10T10:00', 'note.end': '2026-12-10T11:00' }),
      row('c', { 'note.start': '2026-12-10T14:00' }),
    ], 'note.start', 'note.end')
    const placed = layoutTimed(events, new Date(2026, 11, 10))
    expect(placed.map(({ event: item, top, height, column, columns }) => [item.row.id, top, height, column, columns])).toEqual([
      ['a', 540, 90, 0, 2],
      ['b', 600, 60, 1, 2],
      ['c', 840, 60, 0, 1],
    ])
  })

  it('writes dates back in the shape they were stored in', () => {
    const date = new Date(2026, 11, 4, 7, 5, 9)
    expect(formatMoment(date, '2026-12-01', false)).toBe('2026-12-04')
    expect(formatMoment(date, '2026-12-01T10:00', true)).toBe('2026-12-04T07:05')
    expect(formatMoment(date, '2026-12-01T10:00:00', true)).toBe('2026-12-04T07:05:09')
    expect(formatMoment(date, '2026-12-01 10:00', true)).toBe('2026-12-04 07:05')
  })
})

describe.each(PLACES)('calendar view (%s)', (place) => {
  it('shows the month with today marked, spans across days and the time of timed events', async () => {
    const { container } = mount(place)
    await screen.findByText('December 2026')
    expect(day(container, '2026-12-10').classList.contains('is-today')).toBe(true)
    expect(day(container, '2026-11-30').classList.contains('is-outside')).toBe(true)
    const retreat = event(container, 'Retreat.md')
    expect(retreat.classList.contains('is-bar')).toBe(true)
    expect(retreat.style.gridColumn).toBe('1 / 4')
    const standup = event(container, 'Standup.md')
    expect(within(standup).getByText('Standup')).toBeTruthy()
    expect(standup.querySelector('.base-calendar-event-time')?.textContent).toMatch(/9/)
    const breaks = container.querySelectorAll('.base-calendar-event[data-base-row="Winter break.md"]')
    expect(breaks).toHaveLength(2)
    expect(breaks[0].classList.contains('continues-after')).toBe(true)
    expect(breaks[1].classList.contains('continues-before')).toBe(true)
  })

  it('moves an event to another day and shifts its end with it in one undoable edit', async () => {
    const { container, frontmatter, mock } = mount(place)
    await screen.findByText('December 2026')
    drag(event(container, 'Retreat.md'), day(container, '2026-12-17'))
    await waitFor(async () => expect(await frontmatter('Retreat.md')).toMatchObject({ start: '2026-12-17', end: '2026-12-19' }))
    expect(mock.undoActions).toHaveLength(1)
    await act(async () => { await mock.undoActions.at(-1)!.undo() })
    await waitFor(async () => expect(await frontmatter('Retreat.md')).toMatchObject({ start: '2026-12-14', end: '2026-12-16' }))
  })

  it('keeps the time of day when a timed event moves to another day', async () => {
    const { container, frontmatter } = mount(place)
    await screen.findByText('December 2026')
    drag(event(container, 'Standup.md'), day(container, '2026-12-11'))
    await waitFor(async () => expect(await frontmatter('Standup.md')).toMatchObject({ start: '2026-12-11T09:00', end: '2026-12-11T09:30' }))
  })

  it('changes only the end date when the edge of an event is dragged', async () => {
    const { container, frontmatter } = mount(place)
    await screen.findByText('December 2026')
    const handle = event(container, 'Retreat.md').querySelector<HTMLElement>('.base-calendar-resize')!
    drag(handle, day(container, '2026-12-18'))
    await waitFor(async () => expect(await frontmatter('Retreat.md')).toMatchObject({ start: '2026-12-14', end: '2026-12-18' }))
  })

  it('opens a note on click and in a new tab on Cmd-click', async () => {
    const { container, mock } = mount(place)
    await screen.findByText('December 2026')
    const open = vi.spyOn(mock.api.workspace, 'openFile')
    fireEvent.click(event(container, 'Review.md'))
    fireEvent.click(event(container, 'Review.md'), { metaKey: true })
    await waitFor(() => expect(open).toHaveBeenCalledTimes(2))
    expect(open.mock.calls[0]).toEqual(['Review.md', undefined, { newTab: false }])
    expect(open.mock.calls[1]).toEqual(['Review.md', undefined, { newTab: true }])
  })

  it('creates a note dated on the empty day that was clicked', async () => {
    const { container, frontmatter } = mount(place)
    await screen.findByText('December 2026')
    fireEvent.click(day(container, '2026-12-22'))
    await waitFor(async () => expect(await frontmatter('Untitled.md')).toMatchObject({ start: '2026-12-22' }))
  })

  it('switches between month, week and day and steps through periods', async () => {
    const { container } = mount(place)
    await screen.findByText('December 2026')
    fireEvent.click(screen.getByRole('radio', { name: 'Week' }))
    expect(container.querySelectorAll('.base-calendar-column')).toHaveLength(7)
    expect(container.querySelector('.base-calendar-column[data-day="2026-12-07"]')).toBeTruthy()
    expect(container.querySelector('.base-calendar-column[data-day="2026-12-10"] .base-calendar-now.is-today')).toBeTruthy()
    expect(container.querySelectorAll('.base-calendar-now')).toHaveLength(7)
    expect(container.querySelectorAll('.base-calendar-now.is-today')).toHaveLength(1)
    expect(container.querySelector('.base-calendar-hours .base-calendar-now-time')?.textContent).toMatch(/\d{1,2}:\d{2}/)
    expect(container.querySelector('.base-calendar-column[data-day="2026-12-10"] .base-calendar-event[data-base-row="Standup.md"]')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(container.querySelector('.base-calendar-allday .base-calendar-event[data-base-row="Retreat.md"]')).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: 'Day' }))
    expect(container.querySelectorAll('.base-calendar-column')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Today' }))
    expect(container.querySelector('.base-calendar-column[data-day="2026-12-10"]')).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: 'Month' }))
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }))
    expect(screen.getByText('November 2026')).toBeTruthy()
  })

  it('shows the title, the number of notes found and the Day, Week, Month and Year modes in order', async () => {
    const { container } = mount(place)
    await screen.findByText('December 2026')
    const toolbar = container.querySelector('.base-calendar-toolbar') as HTMLElement
    expect(within(toolbar).getByText('4 notes found')).toBeTruthy()
    expect(within(toolbar).getAllByRole('radio').map((node) => node.textContent)).toEqual(['Day', 'Week', 'Month', 'Year'])
    expect([...toolbar.children].map((node) => node.className)).toEqual(['base-calendar-title', 'base-calendar-count', 'base-calendar-spacer', 'base-calendar-modes', 'base-calendar-mode-menu', 'base-calendar-divider', 'base-calendar-nav'])
    expect([...toolbar.querySelectorAll('.base-calendar-nav button')].map((node) => node.getAttribute('aria-label') ?? node.textContent)).toEqual(['Previous', 'Today', 'Next'])
  })

  it('keeps a short title and a mode dropdown ready for narrow widths', async () => {
    const { container, mock } = mount(place)
    await screen.findByText('December 2026')
    const title = container.querySelector('.base-calendar-title') as HTMLElement
    expect(title.getAttribute('title')).toBe('December 2026')
    expect(title.querySelector('.base-calendar-title-short')?.textContent).toBe('Dec 2026')
    const picker = container.querySelector('.base-calendar-mode-picker') as HTMLElement
    expect(picker.textContent).toBe('Month')
    const style = document.createElement('style')
    style.textContent = css.replace(/@container[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '')
    document.head.appendChild(style)
    expect(getComputedStyle(picker.parentElement as HTMLElement).display).toBe('none')
    expect(picker.parentElement?.className).toBe('base-calendar-mode-menu')
    expect(getComputedStyle(container.querySelector('.base-calendar-modes') as HTMLElement).display).not.toBe('none')
    style.remove()
    const menu = vi.spyOn(mock.api.ui, 'openMenu').mockResolvedValue(null)
    fireEvent.click(picker)
    const items = menu.mock.calls[0][0] as Array<{ label: string; checked: boolean; onSelect(): void }>
    expect(items.map((item) => item.label)).toEqual(['Day', 'Week', 'Month', 'Year'])
    expect(items.find((item) => item.checked)?.label).toBe('Month')
    // Plain values carry no glyph, so the host draws the selection tick in the icon slot.
    expect(menu.mock.calls[0][0].every((item) => item.icon === undefined && item.type === 'radio')).toBe(true)
    act(() => { items[0].onSelect() })
    expect(screen.getByRole('radio', { name: 'Day' }).getAttribute('aria-checked')).toBe('true')
    expect(container.querySelector('.base-calendar-title-long')?.textContent).toBe('Thursday, December 10, 2026')
    expect(container.querySelector('.base-calendar-title-short')?.textContent).toBe('Thu, Dec 10, 2026')
  })

  it('shows a year of months with marked event days and opens a month or a day from it', async () => {
    const { container } = mount(place)
    await screen.findByText('December 2026')
    fireEvent.click(screen.getByRole('radio', { name: 'Year' }))
    expect(container.querySelector('.base-calendar-title-long')?.textContent).toBe('2026')
    expect(container.querySelectorAll('.base-calendar-mini')).toHaveLength(12)
    const mini = (key: string) => container.querySelector(`.base-calendar-mini-day[data-day="${key}"]`) as HTMLElement
    expect(mini('2026-12-10').classList.contains('is-today')).toBe(true)
    expect(['2026-12-03', '2026-12-10', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-23', '2026-12-31'].every((key) => mini(key).classList.contains('has-events'))).toBe(true)
    expect(mini('2026-12-17').classList.contains('has-events')).toBe(false)
    expect(container.querySelectorAll('.base-calendar-mini-day.has-events')).toHaveLength(14)
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(container.querySelector('.base-calendar-title-long')?.textContent).toBe('2027')
    expect((container.querySelector('.base-calendar-mini-day[data-day="2027-01-03"]') as HTMLElement).classList.contains('has-events')).toBe(true)
    expect(container.querySelectorAll('.base-calendar-mini-day.has-events')).toHaveLength(3)
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }))
    fireEvent.click(screen.getByRole('button', { name: 'March' }))
    expect(screen.getByText('March 2026')).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'Month' }).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('radio', { name: 'Year' }))
    fireEvent.click(mini('2026-12-14'))
    expect(screen.getByRole('radio', { name: 'Day' }).getAttribute('aria-checked')).toBe('true')
    expect(container.querySelector('.base-calendar-column[data-day="2026-12-14"]')).toBeTruthy()
  })

  it('steps one period per horizontal swipe and ignores vertical scrolling', async () => {
    const { container } = mount(place)
    await screen.findByText('December 2026')
    const view = container.querySelector('.base-calendar-view') as HTMLElement
    fireEvent.wheel(view, { deltaX: 0, deltaY: 200 })
    expect(screen.getByText('December 2026')).toBeTruthy()
    fireEvent.wheel(view, { deltaX: 40, deltaY: 2 })
    expect(screen.getByText('December 2026')).toBeTruthy()
    fireEvent.wheel(view, { deltaX: 40, deltaY: 2 })
    expect(screen.getByText('January 2027')).toBeTruthy()
    expect(container.querySelector('.base-calendar-month')?.classList.contains('is-slide-next')).toBe(true)
    fireEvent.wheel(view, { deltaX: 120, deltaY: 0 })
    expect(screen.getByText('January 2027')).toBeTruthy()
    await act(() => new Promise((resolve) => setTimeout(resolve, 250)))
    fireEvent.wheel(view, { deltaX: -80, deltaY: 0 })
    expect(screen.getByText('December 2026')).toBeTruthy()
    expect(container.querySelector('.base-calendar-month')?.classList.contains('is-slide-prev')).toBe(true)
  })

  it('steps with the arrow keys inside the calendar but not while typing', async () => {
    const { container } = mount(place)
    await screen.findByText('December 2026')
    const today = screen.getByRole('button', { name: 'Today' })
    fireEvent.keyDown(today, { key: 'ArrowRight' })
    expect(screen.getByText('January 2027')).toBeTruthy()
    fireEvent.keyDown(today, { key: 'ArrowLeft', metaKey: true })
    expect(screen.getByText('January 2027')).toBeTruthy()
    fireEvent.keyDown(container.querySelector('.base-calendar-month') as HTMLElement, { key: 'ArrowLeft' })
    expect(screen.getByText('December 2026')).toBeTruthy()
    const input = container.querySelector('input')
    if (input) {
      fireEvent.keyDown(input, { key: 'ArrowLeft' })
      expect(screen.getByText('December 2026')).toBeTruthy()
    }
    fireEvent.keyDown(document.body, { key: 'ArrowLeft' })
    expect(screen.queryByText('November 2026') !== null).toBe(place === 'standalone')
  })
})

describe.each(PLACES)('calendar event content (%s)', (place) => {
  const LOG = ['views:', '  - type: calendar', '    name: Schedule', '    startDate: note.date', '    order: [mood, sleep, meditated]', ''].join('\n')
  const DAYS = {
    '2026-12-02.md': { date: '2026-12-02', mood: 'calm', sleep: 6, meditated: false },
    '2026-12-03.md': { date: '2026-12-03', mood: 'focused', sleep: 7.5, meditated: true },
    '2026-12-04.md': { date: '2026-12-04', sleep: 8, meditated: true },
  } as unknown as Record<string, Record<string, string>>
  const details = (node: HTMLElement): string[] => [...node.querySelectorAll('.base-calendar-event-detail')].map((detail) => detail.querySelector('input') ? `[${(detail.querySelector('input') as HTMLInputElement).checked ? 'x' : ' '}]` : detail.textContent ?? '')

  it('shows the order properties: the first text value as title, a checked box for true and nothing for false or empty', async () => {
    const { container } = mount(place, LOG, DAYS)
    await screen.findByText('December 2026')
    const calm = event(container, '2026-12-02.md')
    expect(calm.querySelector('.base-calendar-event-title')?.textContent).toBe('calm')
    expect(details(calm)).toEqual(['6'])
    const focused = event(container, '2026-12-03.md')
    expect(focused.querySelector('.base-calendar-event-title')?.textContent).toBe('focused')
    expect(details(focused)).toEqual(['7.5', '[x]'])
    expect((focused.querySelector('.base-calendar-event-detail input') as HTMLInputElement).getAttribute('aria-label')).toBe('meditated')
    expect(event(container, '2026-12-04.md').querySelector('.base-calendar-event-title')?.textContent).toBe('8')
    expect(details(event(container, '2026-12-04.md'))).toEqual(['[x]'])
    expect(container.querySelector('.base-calendar-month')?.textContent).not.toContain('2026-12-0')
  })

  it('shows every week the month grid needs and puts each detail on its own line under the title', async () => {
    const { container } = mount(place, LOG, { ...DAYS, '2027-01-08.md': { date: '2027-01-08', mood: 'rested' } } as unknown as Record<string, Record<string, string>>)
    await screen.findByText('December 2026')
    expect(container.querySelectorAll('.base-calendar-weeks > .base-calendar-week')).toHaveLength(6)
    expect(day(container, '2027-01-10')).toBeTruthy()
    expect(event(container, '2027-01-08.md').querySelector('.base-calendar-event-title')?.textContent).toBe('rested')
    const focused = event(container, '2026-12-03.md')
    expect([...focused.children].map((child) => child.className)).toEqual(['base-calendar-event-line', 'base-calendar-event-detail', 'base-calendar-event-detail'])
    expect(focused.querySelector('.base-calendar-event-line .base-calendar-event-title')?.textContent).toBe('focused')
  })

  it('titles an event with its file name when file.name comes first in the order', async () => {
    const { container } = mount(place, LOG.replace('order: [mood, sleep, meditated]', 'order: [file.name, mood]'), DAYS)
    await screen.findByText('December 2026')
    expect(event(container, '2026-12-02.md').querySelector('.base-calendar-event-title')?.textContent).toBe('2026-12-02')
    expect(details(event(container, '2026-12-02.md'))).toEqual(['calm'])
  })
})

const BUSY: Record<string, Record<string, string>> = {
  'Long.md': { start: '2026-12-07', end: '2026-12-13' },
  ...Object.fromEntries(Array.from({ length: 8 }, (_, index) => [`Event ${index + 1}.md`, { start: '2026-12-09' }])),
}

describe('calendar toolbar width styles', () => {
  it('hides the note count first, then folds the modes into a dropdown, then shortens the title', () => {
    const rule = (width: number) => new RegExp(`@container base-calendar \\(max-width: ${width}px\\) \\{([^@]*)\\}`).exec(css)?.[1] ?? ''
    expect(css).toContain('container:base-calendar / inline-size')
    expect(rule(700)).toContain('.base-calendar-count { display:none; }')
    expect(rule(560)).toMatch(/\.base-calendar-modes \{ display:none; \} \.base-calendar-mode-menu \{ display:inline-flex; \}/)
    expect(rule(420)).toMatch(/\.base-calendar-title-long \{ display:none; \}[\s\S]*\.base-calendar-title-short \{ display:inline; \}/)
  })
})

describe('calendar month overflow styles', () => {
  it('lets month rows grow to their events and keeps "+n more" above every event', () => {
    expect(css).toMatch(/\.base-calendar-weeks \.base-calendar-week \{[^}]*min-height:96px/)
    const zIndex = (selector: string): number => Number(new RegExp(`${selector.replace(/\./g, '\\.')} \\{[^}]*z-index:(\\d+)`).exec(css)![1])
    expect(zIndex('.base-calendar-more')).toBeGreaterThan(zIndex('.base-calendar-event'))
    expect(css).toMatch(/\.base-calendar-more \{[^}]*position:relative/)
  })
})

describe('calendar event width styles', () => {
  it('moves a timed title under its time when the cell is too narrow for both, and breaks it only between words that fit', () => {
    const rule = (selector: string): string => new RegExp(`${selector.replace(/\./g, '\\.')} \\{([^}]*)\\}`).exec(css)![1]
    expect(rule('.base-calendar-event-line')).toContain('flex-wrap:wrap')
    const title = rule('.base-calendar-event-title')
    expect(Number(/flex:1 1 (\d+(?:\.\d+)?)em/.exec(title)![1])).toBeGreaterThanOrEqual(6)
    expect(title).toContain('overflow-wrap:break-word')
    expect(title).not.toContain('anywhere')
    expect(rule('.base-calendar-event-time')).toContain('flex:0 0 auto')
  })
})

describe.each(PLACES)('calendar month overflow (%s)', (place) => {
  it('counts multi-day bars as lanes and gives "+n more" its own row after the visible events', async () => {
    const { container } = mount(place, CALENDAR, BUSY)
    await screen.findByText('December 2026')
    expect(container.querySelector<HTMLElement>('.base-calendar-weeks')!.style.gridTemplateRows).toBe('repeat(6, max-content)')
    const week = day(container, '2026-12-09').parentElement as HTMLElement
    const chips = [...week.querySelectorAll<HTMLElement>('.base-calendar-event')]
    expect(chips.map((chip) => [chip.dataset.baseRow, chip.style.gridRow])).toEqual([['Long.md', '2'], ['Event 1.md', '3'], ['Event 2.md', '4']])
    expect(week.style.gridTemplateRows).toBe('24px repeat(3, minmax(20px, auto)) 18px')
    const buttons = week.querySelectorAll('.base-calendar-more')
    expect(buttons).toHaveLength(1)
    const more = within(week).getByRole('button', { name: '+6 more' })
    expect(more.style.gridRow).toBe('5')
    expect(more.style.gridColumn).toBe('3')
    expect(chips.every((chip) => Number(chip.style.gridRow) < Number(more.style.gridRow))).toBe(true)
    expect(chips.every((chip) => chip.compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true)
    expect(more.closest('.base-calendar-event')).toBeNull()
  })

  it('reaches every event of a crowded day from "+n more"', async () => {
    const { container, mock } = mount(place, CALENDAR, BUSY)
    await screen.findByText('December 2026')
    const menu = vi.spyOn(mock.api.ui, 'openMenu').mockResolvedValue(null)
    const open = vi.spyOn(mock.api.workspace, 'openFile')
    fireEvent.click(within(day(container, '2026-12-09').parentElement as HTMLElement).getByRole('button', { name: '+6 more' }))
    const items = menu.mock.calls[0][0] as Array<{ label: string; onSelect(): void }>
    expect(items.map((item) => item.label)).toEqual(['Long', ...Array.from({ length: 8 }, (_, index) => `Event ${index + 1}`)])
    expect(rowsWithoutIcons(menu.mock.calls[0][0])).toEqual([])
    for (const item of items.slice(3)) act(() => { item.onSelect() })
    await waitFor(() => expect(open).toHaveBeenCalledTimes(6))
    expect(open.mock.calls.map((call) => call[0])).toEqual(['Event 3.md', 'Event 4.md', 'Event 5.md', 'Event 6.md', 'Event 7.md', 'Event 8.md'])
  })

  it('offers the file menu of a table cell on an event', async () => {
    const { container, mock } = mount(place)
    await screen.findByText('December 2026')
    const menu = vi.spyOn(mock.api.ui, 'openMenu').mockResolvedValue(null)
    const clipboard = vi.spyOn(mock.api.ui, 'writeClipboardText').mockResolvedValue(undefined)
    const open = vi.spyOn(mock.api.workspace, 'openFile')
    fireEvent.contextMenu(event(container, 'Review.md'), { clientX: 40, clientY: 60 })
    await waitFor(() => expect(menu).toHaveBeenCalled())
    const items = menu.mock.calls.at(-1)![0] as Array<{ id?: string; onSelect?(context?: { newTab?: boolean }): void }>
    expect(menu.mock.calls.at(-1)![1]).toEqual({ x: 40, y: 60 })
    expect(items.map((item) => item.id).filter(Boolean)).toEqual(['open', 'open-tab', 'open-right', 'change-date', 'rename', 'copy-path', 'open-default', 'reveal-files', 'reveal-system', 'delete'])
    expect(rowsWithoutIcons(menu.mock.calls.at(-1)![0])).toEqual([])
    act(() => { items.find((item) => item.id === 'open-right')!.onSelect!() })
    expect(open).toHaveBeenCalledWith('Review.md', undefined, { split: 'right' })
    act(() => { items.find((item) => item.id === 'copy-path')!.onSelect!() })
    expect(clipboard).toHaveBeenCalledWith('Review.md')
  })
})

describe.each(PLACES)('calendar change date (%s)', (place) => {
  const menuOf = async (container: HTMLElement, mock: ReturnType<typeof mount>['mock'], path: string) => {
    const menu = vi.spyOn(mock.api.ui, 'openMenu').mockResolvedValue(null)
    fireEvent.contextMenu(event(container, path), { clientX: 40, clientY: 60 })
    await waitFor(() => expect(menu).toHaveBeenCalled())
    return menu.mock.calls.at(-1)![0] as Array<{ id?: string; label?: string; onSelect?(): void }>
  }

  it('moves an all-day event to a picked day and shifts its end by the same days', async () => {
    const { container, mock, frontmatter } = mount(place)
    await screen.findByText('December 2026')
    const pick = vi.spyOn(mock.api.ui, 'pickDateTime').mockResolvedValue('2026-12-21')
    const item = (await menuOf(container, mock, 'Retreat.md')).find((entry) => entry.id === 'change-date')!
    expect(item.label).toBe('Change date…')
    act(() => { item.onSelect!() })
    expect(pick.mock.calls[0][0]).toMatchObject({ mode: 'date', value: '2026-12-14' })
    await waitFor(async () => expect(await frontmatter('Retreat.md')).toMatchObject({ start: '2026-12-21', end: '2026-12-23' }))
  })

  it('moves a timed event to a picked date and time and keeps its length', async () => {
    const { container, mock, frontmatter } = mount(place)
    await screen.findByText('December 2026')
    const pick = vi.spyOn(mock.api.ui, 'pickDateTime').mockResolvedValue('2026-12-11T14:15')
    const item = (await menuOf(container, mock, 'Standup.md')).find((entry) => entry.id === 'change-date')!
    act(() => { item.onSelect!() })
    expect(pick.mock.calls.at(-1)![0]).toMatchObject({ mode: 'datetime', value: '2026-12-10T09:00' })
    await waitFor(async () => expect(await frontmatter('Standup.md')).toMatchObject({ start: '2026-12-11T14:15', end: '2026-12-11T14:45' }))
  })

  it('moves an event without an end and leaves the file alone when the picker is dismissed', async () => {
    const { container, mock, frontmatter } = mount(place)
    await screen.findByText('December 2026')
    const pick = vi.spyOn(mock.api.ui, 'pickDateTime').mockResolvedValueOnce(null).mockResolvedValueOnce('2026-12-05')
    const before = await mock.api.realm.readFile('Review.md')
    const first = (await menuOf(container, mock, 'Review.md')).find((entry) => entry.id === 'change-date')!
    act(() => { first.onSelect!() })
    await waitFor(() => expect(pick).toHaveBeenCalledTimes(1))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(await mock.api.realm.readFile('Review.md')).toBe(before)
    const second = (await menuOf(container, mock, 'Review.md')).find((entry) => entry.id === 'change-date')!
    act(() => { second.onSelect!() })
    await waitFor(async () => expect(await frontmatter('Review.md')).toEqual({ start: '2026-12-05' }))
  })
})

describe('calendar view states', () => {
  it('starts weeks on Sunday when configured', async () => {
    const { container } = mount('standalone', CALENDAR.replace('weekStartDay: monday', 'weekStartDay: sunday'))
    await screen.findByText('December 2026')
    expect(container.querySelector('.base-calendar-weekday')?.textContent).toBe('Sun')
    expect(container.querySelector('.base-calendar-month .base-calendar-day')?.getAttribute('data-day')).toBe('2026-11-29')
  })

  it('offers all seven weekdays as the first day and honours the choice in month and week view', async () => {
    const { container, mock, savedBase } = mount('standalone')
    await screen.findByText('December 2026')
    vi.spyOn(mock.api.ui, 'openPopover').mockImplementation((content, _target, options) => new Promise((resolve) => {
      const panel = render(<div role="dialog" aria-label={options?.ariaLabel}>{content({ close })}</div>)
      function close() { queueMicrotask(() => panel.unmount()); resolve() }
    }))
    const menu = vi.spyOn(mock.api.ui, 'openMenu').mockResolvedValue(null)
    fireEvent.click(within(container.querySelector('.base-toolbar') as HTMLElement).getByRole('button', { name: 'Schedule' }))
    const views = await screen.findByRole('dialog', { name: 'Schedule' })
    fireEvent.click(within(views).getAllByRole('button', { name: 'Configure view' })[0])
    fireEvent.click(await within(views).findByRole('button', { name: /Week starts on/ }))
    const items = menu.mock.calls.at(-1)![0] as Array<{ label: string; onSelect(): void }>
    expect(items.map((item) => item.label)).toEqual(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'])
    expect(menu.mock.calls.at(-1)![0].every((item) => item.icon === undefined)).toBe(true)
    act(() => { items.find((item) => item.label === 'Wednesday')!.onSelect() })
    await waitFor(async () => expect((await savedBase()).views[0].weekStartDay).toBe('wednesday'))
    await waitFor(() => expect(container.querySelector('.base-calendar-month .base-calendar-day')?.getAttribute('data-day')).toBe('2026-11-25'))
    expect(container.querySelector('.base-calendar-weekdays .base-calendar-weekday')?.textContent).toBe('Wed')
    fireEvent.click(screen.getByRole('radio', { name: 'Week' }))
    expect(container.querySelector('.base-calendar-column')?.getAttribute('data-day')).toBe('2026-12-09')
  })

  it('collapses events beyond the lane limit into a "+n more" menu that opens them', async () => {
    const busy = Object.fromEntries(Array.from({ length: 6 }, (_, index) => [`Task ${index + 1}.md`, { start: '2026-12-08' }]))
    const { container, mock } = mount('standalone', CALENDAR, busy)
    await screen.findByText('December 2026')
    const more = screen.getByRole('button', { name: '+3 more' })
    expect(container.querySelectorAll('.base-calendar-event')).toHaveLength(3)
    const menu = vi.spyOn(mock.api.ui, 'openMenu').mockResolvedValue(null)
    const open = vi.spyOn(mock.api.workspace, 'openFile')
    fireEvent.click(more)
    const items = menu.mock.calls[0][0] as Array<{ label: string; onSelect(): void }>
    expect(items.map((item) => item.label)).toEqual(['Task 1', 'Task 2', 'Task 3', 'Task 4', 'Task 5', 'Task 6'])
    expect(rowsWithoutIcons(menu.mock.calls[0][0])).toEqual([])
    act(() => { items[5].onSelect() })
    await waitFor(() => expect(open).toHaveBeenCalledWith('Task 6.md', undefined, { newTab: false }))
  })

  it('asks for a date property when none is set and saves the choice', async () => {
    const { savedBase, mock } = mount('standalone', 'views:\n  - type: calendar\n    name: Schedule\n')
    await screen.findByText('Show notes on a calendar')
    const menu = vi.spyOn(mock.api.ui, 'openMenu').mockResolvedValue(null)
    fireEvent.click(screen.getByRole('button', { name: /Start date/ }))
    const items = menu.mock.calls[0][0] as Array<{ label: string; onSelect(): void }>
    expect(rowsWithoutIcons(menu.mock.calls[0][0])).toEqual([])
    act(() => { items.find((item) => item.label === 'start')!.onSelect() })
    await waitFor(async () => expect((await savedBase()).views[0].startDate).toBe('note.start'))
  })

  it('keeps events placed by a formula date read-only', async () => {
    const formula = [
      'formulas:',
      '  due: date(note.start)',
      'views:',
      '  - type: calendar',
      '    name: Schedule',
      '    startDate: formula.due',
      '',
    ].join('\n')
    const { container } = mount('standalone', formula)
    await screen.findByText('December 2026')
    expect(event(container, 'Review.md').getAttribute('draggable')).toBe('false')
  })

  it('drops a timed event on a slot in week mode at the snapped time', async () => {
    const { container, frontmatter } = mount('standalone')
    await screen.findByText('December 2026')
    fireEvent.click(screen.getByRole('radio', { name: 'Week' }))
    const target = container.querySelector<HTMLElement>('.base-calendar-column[data-day="2026-12-11"]')!
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({ top: 0, left: 0, right: 100, bottom: 1152, width: 100, height: 1152, x: 0, y: 0, toJSON: () => ({}) })
    drag(container.querySelector<HTMLElement>('.base-calendar-column .base-calendar-event[data-base-row="Standup.md"]')!, target, { clientY: 14.2 * 48 })
    await waitFor(async () => expect(await frontmatter('Standup.md')).toMatchObject({ start: '2026-12-11T14:15', end: '2026-12-11T14:45' }))
  })

  it('creates a timed note from an empty slot in week mode and ignores a drop without a position', async () => {
    const { container, frontmatter } = mount('standalone')
    await screen.findByText('December 2026')
    fireEvent.click(screen.getByRole('radio', { name: 'Week' }))
    const target = container.querySelector<HTMLElement>('.base-calendar-column[data-day="2026-12-12"]')!
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({ top: 0, left: 0, right: 100, bottom: 1152, width: 100, height: 1152, x: 0, y: 0, toJSON: () => ({}) })
    drag(container.querySelector<HTMLElement>('.base-calendar-column .base-calendar-event[data-base-row="Standup.md"]')!, target)
    fireEvent.click(target, { clientY: 15.7 * 48 })
    await waitFor(async () => expect(await frontmatter('Untitled.md')).toMatchObject({ start: '2026-12-12T15:30', end: '2026-12-12T16:30' }))
    expect(await frontmatter('Standup.md')).toMatchObject({ start: '2026-12-10T09:00' })
  })

  it('remembers the chosen mode for the view when it remounts', async () => {
    const first = mount('standalone')
    await screen.findByText('December 2026')
    fireEvent.click(screen.getByRole('radio', { name: 'Week' }))
    first.unmount()
    const second = mount('standalone')
    await waitFor(() => expect(second.container.querySelectorAll('.base-calendar-column')).toHaveLength(7))
  })
})
