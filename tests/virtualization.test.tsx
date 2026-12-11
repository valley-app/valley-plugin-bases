import * as React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { createMockValleyApi } from '@valley/plugin-testkit'
import type { IndexEntry } from '@valley/plugin-sdk/types'
import type { MountedPluginView } from '@valley/plugin-sdk'
import BaseEditor from '../src/BaseEditor'
import { register } from '../src/index'

const COUNT = 10_000
const VIEW_HEIGHT = 600
const NOTE_HEIGHT = 400
const HEADER = 30

const note = (index: number): IndexEntry => ({
  relPath: `Notes/N${index}.md`, title: `N${index}`, kind: 'note', aliases: [], mtimeMs: index, ctimeMs: index, size: 1,
  frontmatter: { status: ['Todo', 'Doing', 'Done'][index % 3], price: 1, rank: index }, links: [], linkPaths: [], embedPaths: [], tags: [],
}) as IndexEntry

const TABLE = [
  'views:',
  '  - type: table',
  '    name: Rows',
  '    order: [file.name, price, rank]',
  '    sort:',
  '      - property: rank',
  '        direction: ASC',
  '    summaries:',
  '      price: Sum',
  '',
].join('\n')
const GROUPED = TABLE.replace('    summaries:', '    groupBy:\n      property: status\n      direction: ASC\n    summaries:')

type Place = 'standalone' | 'embed' | 'code block'
const PLACES: Place[] = ['standalone', 'embed', 'code block']

/** Layout jsdom lacks: each base view is a 600px scroller; a code block sits 200px down a 400px note scroller. */
const layout = { view: 0, note: 0, viewTop: 0 }
function rect(top: number, height: number): DOMRect {
  return { x: 0, y: top, top, left: 0, right: 800, bottom: top + height, width: 800, height, toJSON: () => ({}) } as DOMRect
}
beforeEach(() => {
  layout.view = 0; layout.note = 0; layout.viewTop = 0
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) {
    return this.classList.contains('base-view') ? VIEW_HEIGHT : this.classList.contains('note-scroller') ? NOTE_HEIGHT : 0
  })
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const viewTop = layout.viewTop - layout.note
    if (this.classList.contains('base-view')) return rect(viewTop, VIEW_HEIGHT)
    if (this.classList.contains('note-scroller')) return rect(0, NOTE_HEIGHT)
    if (this.hasAttribute('data-virtual-anchor') && this instanceof HTMLElement) {
      const offset = this.closest('.base-table-view') ? HEADER : 12
      return rect(viewTop + offset - layout.view, Number.parseFloat(this.style.height) || 0)
    }
    return rect(0, 0)
  })
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

function mount(place: Place, source = TABLE, count = COUNT) {
  const entries = Array.from({ length: count }, (_, index) => note(index))
  const files: Record<string, string> = { 'Notes/N0.md': '---\nstatus: Todo\nprice: 1\nrank: 0\n---\n# N0\n' }
  if (place === 'code block') files['Note.md'] = `# Plan\n\n\`\`\`base\n${source}\`\`\`\n`
  else files['Rows.base'] = source
  if (place === 'embed') files['Note.md'] = '# Plan\n\n![[Rows.base#Rows]]\n'
  const mock = createMockValleyApi({ manifest: { id: 'bases' }, files, indexEntries: entries })
  register(mock.api)
  if (place === 'code block') layout.viewTop = 200
  const element = place === 'standalone'
    ? <BaseEditor relPath="Rows.base" />
    : place === 'embed'
      ? <BaseEditor relPath="Rows.base" thisPath="Note.md" viewName="Rows" />
      : <div className="note-scroller" style={{ overflow: 'auto' }}><BaseEditor editableSource relPath="Note.md" thisPath="Note.md" source={source} /></div>
  return { mock, ...render(element) }
}

const view = (container: HTMLElement): HTMLElement => container.querySelector('.base-view') as HTMLElement
const spacerTotal = (container: HTMLElement): number => [...container.querySelectorAll<HTMLElement>('.base-virtual-spacer')].reduce((sum, node) => sum + Number.parseFloat(node.style.height), 0)
const rowIds = (container: HTMLElement): string[] => [...container.querySelectorAll<HTMLElement>('.base-row')].map((node) => node.dataset.rowPath!)
const ready = async (container: HTMLElement, selector = '.base-row'): Promise<void> => {
  await waitFor(() => expect(container.querySelector(selector)).toBeTruthy(), { timeout: 10_000 })
}
function scrollView(container: HTMLElement, top: number): void {
  layout.view = top
  act(() => { fireEvent.scroll(view(container)) })
}

describe.each(PLACES)('table windowing (%s)', (place) => {
  it('mounts only a window of 10 000 rows and keeps the full height in spacers', async () => {
    const { container } = mount(place)
    await ready(container)
    const rows = container.querySelectorAll('.base-row')
    expect(rows.length).toBeGreaterThan(5)
    expect(rows.length).toBeLessThan(100)
    expect(rowIds(container)[0]).toBe('Notes/N0.md')
    expect(spacerTotal(container) + rows.length * 30).toBe(COUNT * 30)
    expect(container.querySelector('[data-row-path="Notes/N0.md"]')).toHaveAttribute('data-virtual-index', '0')
  }, 20_000)

  it('moves the window when the view scrolls', async () => {
    const { container } = mount(place)
    await ready(container)
    if (place === 'code block') { layout.note = 200; act(() => { fireEvent.scroll(container.querySelector('.note-scroller')!) }) }
    scrollView(container, 150_000)
    const ids = rowIds(container)
    expect(ids).toContain('Notes/N5000.md')
    expect(ids).not.toContain('Notes/N0.md')
    expect(ids.length).toBeLessThan(100)
    expect(spacerTotal(container) + ids.length * 30).toBe(COUNT * 30)
    const first = Number(ids[0].replace(/\D/g, ''))
    expect(first).toBeGreaterThan(4900)
    expect(ids).toEqual(Array.from({ length: ids.length }, (_, offset) => `Notes/N${first + offset}.md`))
  }, 20_000)

  it('keeps the window and the mounted rows when the rows update', async () => {
    const { container, mock } = mount(place)
    await ready(container)
    if (place === 'code block') { layout.note = 200; act(() => { fireEvent.scroll(container.querySelector('.note-scroller')!) }) }
    scrollView(container, 150_000)
    const before = rowIds(container)
    const node = container.querySelector('[data-row-path="Notes/N5000.md"]')
    const entries = Array.from({ length: COUNT }, (_, index) => note(index))
    entries[5000] = { ...entries[5000], frontmatter: { ...entries[5000].frontmatter, price: 7 } }
    act(() => mock.emitState({ indexEntries: entries }))
    await waitFor(() => expect(container.querySelector('[data-row-path="Notes/N5000.md"] [data-property="note.price"]')?.textContent).toBe('7'))
    expect(rowIds(container)).toEqual(before)
    expect(container.querySelector('[data-row-path="Notes/N5000.md"]')).toBe(node)
  }, 20_000)

  it('windows grouped tables across group boundaries', async () => {
    const { container } = mount(place, GROUPED)
    await ready(container)
    // Groups sort ASC: Doing (3333 rows), Done (3333), Todo (3334); each has a 40px heading and a 30px summary row.
    const mounted = (): number => container.querySelectorAll('.base-row, .base-group-summary-row').length * 30 + container.querySelectorAll('.base-group-heading').length * 40
    expect(spacerTotal(container) + mounted()).toBe(COUNT * 30 + 3 * 70)
    if (place === 'code block') { layout.note = 200; act(() => { fireEvent.scroll(container.querySelector('.note-scroller')!) }) }
    scrollView(container, 40 + 3333 * 30 - 200)
    const headings = [...container.querySelectorAll<HTMLElement>('.base-group-heading')]
    expect(headings).toHaveLength(1)
    expect(headings[0].textContent).toContain('Done')
    const rows = [...container.querySelectorAll<HTMLElement>('.base-row')]
    const above = rows.filter((row) => row.compareDocumentPosition(headings[0]) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(above.length).toBeGreaterThan(0)
    expect(rows.length - above.length).toBeGreaterThan(0)
    expect(above.every((row) => Number(row.dataset.rowPath!.replace(/\D/g, '')) % 3 === 1)).toBe(true)
    expect(rows.slice(above.length).every((row) => Number(row.dataset.rowPath!.replace(/\D/g, '')) % 3 === 2)).toBe(true)
    expect(container.querySelectorAll('.base-row').length).toBeLessThan(100)
    expect(spacerTotal(container) + mounted()).toBe(COUNT * 30 + 3 * 70)
  }, 20_000)

  it('summarizes every row, not only the mounted ones', async () => {
    const { container } = mount(place)
    await ready(container)
    expect(container.querySelectorAll('.base-row').length).toBeLessThan(100)
    const footer = container.querySelector('.base-table-footer') as HTMLElement
    expect(footer.querySelector('.base-summary-value')?.textContent).toMatch(/^10[,.' ’ ]?000$/)
  }, 20_000)

  it('keeps an edited row and a focused row mounted while they are scrolled out', async () => {
    const { container } = mount(place)
    await ready(container)
    const first = container.querySelector('[data-row-path="Notes/N0.md"]') as HTMLElement
    fireEvent.click(first.querySelector('[data-property="note.price"]')!)
    await waitFor(() => expect(container.querySelector('[data-row-path="Notes/N0.md"] .base-td.is-editing input')).toBeTruthy())
    if (place === 'code block') { layout.note = 200; act(() => { fireEvent.scroll(container.querySelector('.note-scroller')!) }) }
    scrollView(container, 200_000)
    expect(container.querySelector('[data-row-path="Notes/N0.md"] .base-td.is-editing input')).toBeTruthy()
    expect(rowIds(container)).toContain('Notes/N6670.md')
    expect(spacerTotal(container) + container.querySelectorAll('.base-row').length * 30).toBe(COUNT * 30)
    act(() => { fireEvent.keyDown(container.querySelector('.base-td.is-editing input')!, { key: 'Escape' }) })
    await waitFor(() => expect(container.querySelector('.base-td.is-editing')).toBeNull())
    const cell = container.querySelector('[data-row-path="Notes/N6670.md"] [data-property="note.rank"]') as HTMLElement
    act(() => cell.focus())
    scrollView(container, 0)
    expect(document.activeElement).toBe(cell)
    expect(container.querySelector('[data-row-path="Notes/N6670.md"]')).toBeTruthy()
    expect(rowIds(container)).toContain('Notes/N0.md')
  }, 20_000)

  it('moves keyboard focus to a row beyond the window', async () => {
    const { container } = mount(place)
    await ready(container)
    const ids = rowIds(container)
    const last = ids.at(-1)!
    const next = `Notes/N${Number(last.replace(/\D/g, '')) + 1}.md`
    expect(container.querySelector(`[data-row-path="${next}"]`)).toBeNull()
    const cell = container.querySelector(`[data-row-path="${last}"] [data-property="note.rank"]`) as HTMLElement
    act(() => cell.focus())
    act(() => { fireEvent.keyDown(cell, { key: 'ArrowDown' }) })
    await waitFor(() => expect(document.activeElement?.closest('[data-row-path]')?.getAttribute('data-row-path')).toBe(next))
    expect(document.activeElement).toHaveAttribute('data-property', 'note.rank')
  }, 20_000)

  it('moves Tab and Shift+Tab across rows beyond the window', async () => {
    const { container } = mount(place)
    await ready(container)
    const last = rowIds(container).at(-1)!
    const next = `Notes/N${Number(last.replace(/\D/g, '')) + 1}.md`
    expect(container.querySelector(`[data-row-path="${next}"]`)).toBeNull()
    const cell = container.querySelector(`[data-row-path="${last}"] [data-property="note.rank"]`) as HTMLElement
    act(() => cell.focus())
    act(() => { fireEvent.keyDown(cell, { key: 'Tab' }) })
    await waitFor(() => expect(document.activeElement?.closest('[data-row-path]')?.getAttribute('data-row-path')).toBe(next))
    expect(document.activeElement).toHaveAttribute('data-property', 'file.name')
    act(() => { fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true }) })
    expect(document.activeElement).toBe(container.querySelector(`[data-row-path="${last}"] [data-property="note.rank"]`))
  }, 20_000)

  it('renders every row below the threshold', async () => {
    const { container } = mount(place, TABLE, 150)
    await ready(container)
    expect(container.querySelectorAll('.base-row')).toHaveLength(150)
    expect(container.querySelector('.base-virtual-spacer')).toBeNull()
    expect(view(container).classList.contains('is-windowed')).toBe(false)
  }, 20_000)

  it('windows list and cards layouts', async () => {
    const { container } = mount(place, TABLE.replace('type: table', 'type: list'))
    await ready(container, '.base-list-item')
    expect(container.querySelectorAll('.base-list-item').length).toBeLessThan(200)
    expect(container.querySelector('.base-list-item a')?.textContent).toBe('N0')
    if (place === 'code block') { layout.note = 200; act(() => { fireEvent.scroll(container.querySelector('.note-scroller')!) }) }
    scrollView(container, 21 * 5000)
    const items = [...container.querySelectorAll('.base-list-item a')].map((node) => node.textContent)
    expect(items).toContain('N5000')
    expect(items).not.toContain('N0')
    expect(items.length).toBeLessThan(200)
    cleanup()
    layout.view = 0
    const cards = mount(place, TABLE.replace('type: table', 'type: cards'))
    await ready(cards.container, '.base-card')
    const before = cards.container.querySelectorAll('.base-card').length
    expect(before).toBeLessThan(200)
    expect(cards.container.querySelector('.base-card')).toHaveAttribute('data-base-row', 'Notes/N0.md')
    if (place === 'code block') { layout.note = 200; act(() => { fireEvent.scroll(cards.container.querySelector('.note-scroller')!) }) }
    scrollView(cards.container, 50_000)
    const shown = [...cards.container.querySelectorAll<HTMLElement>('.base-card')].map((node) => node.dataset.baseRow)
    expect(shown).not.toContain('Notes/N0.md')
    expect(shown.length).toBeLessThan(200)
    expect(shown.length).toBeGreaterThan(0)
  }, 30_000)
})

const WIDE_PROPERTIES = Array.from({ length: 120 }, (_, index) => `p${index}`)
const WIDE = [
  'formulas:',
  ...Array.from({ length: 30 }, (_, index) => `  f${index}: rank + ${index}`),
  'views:',
  '  - type: table',
  '    name: Rows',
  `    order: [file.name, ${WIDE_PROPERTIES.join(', ')}, ${Array.from({ length: 30 }, (_, index) => `formula.f${index}`).join(', ')}]`,
  '    sort:',
  '      - property: rank',
  '        direction: ASC',
  '',
].join('\n')

describe.each(PLACES)('wide table windowing (%s)', (place) => {
  it('windows 200 rows of 150 columns by their cell count', async () => {
    const { container } = mount(place, WIDE, 200)
    await ready(container)
    const rows = container.querySelectorAll('.base-row')
    expect(rows.length).toBeGreaterThan(5)
    expect(rows.length).toBeLessThan(60)
    expect(view(container).classList.contains('is-windowed')).toBe(true)
    expect(rows[0].querySelectorAll('[data-property]').length).toBeGreaterThanOrEqual(150)
    expect(spacerTotal(container) + rows.length * 30).toBe(200 * 30)
    expect(container.querySelector('[data-row-path="Notes/N0.md"] [data-property="formula.f2"]')?.textContent).toBe('2')
  }, 20_000)

  it('keeps every row of a narrow table below the row threshold', async () => {
    const { container } = mount(place, TABLE, 200)
    await ready(container)
    expect(container.querySelectorAll('.base-row')).toHaveLength(200)
    expect(view(container).classList.contains('is-windowed')).toBe(false)
  }, 20_000)
})

describe('windowing scroll contexts', () => {
  it('measures the window of the frame the view renders in, not the window the plugin code runs in', async () => {
    const real = window
    const frame = new Proxy(real, { get: (target, key) => key === 'innerHeight' ? 768 : ((value) => typeof value === 'function' ? value.bind(target) : value)(Reflect.get(target, key)) })
    vi.spyOn(document, 'defaultView', 'get').mockReturnValue(frame as Window & typeof globalThis)
    const own = Object.getOwnPropertyDescriptor(real, 'innerHeight')
    Object.defineProperty(real, 'innerHeight', { value: 0, configurable: true })
    try {
      const { container } = mount('standalone')
      await ready(container)
      scrollView(container, 150_000)
      const ids = rowIds(container)
      expect(ids).toContain('Notes/N5000.md')
      expect(ids).not.toContain('Notes/N0.md')
    } finally {
      if (own) Object.defineProperty(real, 'innerHeight', own)
      else delete (real as { innerHeight?: number }).innerHeight
    }
  }, 20_000)

  it('reads the cell and header fonts with the frame the table renders in', async () => {
    const real = window
    const measured: Element[] = []
    const style = real.getComputedStyle.bind(real)
    const frameStyle = (element: Element) => { measured.push(element); return style(element) }
    const frame = new Proxy(real, { get: (target, key) => key === 'getComputedStyle' ? frameStyle : ((value) => typeof value === 'function' ? value.bind(target) : value)(Reflect.get(target, key)) })
    vi.spyOn(document, 'defaultView', 'get').mockReturnValue(frame as Window & typeof globalThis)
    const global = vi.spyOn(real, 'getComputedStyle')
    const { container } = mount('standalone', TABLE, 200)
    await ready(container)
    expect(measured.some((element) => element.classList.contains('base-td'))).toBe(true)
    expect(measured.some((element) => element.classList.contains('base-table-header-name'))).toBe(true)
    expect(global.mock.calls.some(([element]) => element.classList.contains('base-td') || element.classList.contains('base-table-header-name'))).toBe(false)
  }, 20_000)

  it('follows the note scroller around a code block that is only partly visible', async () => {
    const { container } = mount('code block')
    await ready(container)
    const partial = container.querySelectorAll('.base-row').length
    layout.note = 200
    act(() => { fireEvent.scroll(container.querySelector('.note-scroller')!) })
    const whole = container.querySelectorAll('.base-row').length
    expect(whole).toBeGreaterThan(partial)
    expect(whole).toBeLessThan(100)
  }, 20_000)

  it('windows grouped numbered lists and grouped cards with their headings', async () => {
    const { container } = mount('standalone', GROUPED.replace('type: table', 'type: list').replace('    order:', '    markers: number\n    order:'))
    await ready(container, '.base-list-item')
    const list = container.querySelector('ol.base-list.is-windowed') as HTMLElement
    expect(list.querySelector('li.base-group-heading')?.textContent).toContain('Doing')
    expect([...list.querySelectorAll<HTMLLIElement>('.base-list-item')].slice(0, 3).map((item) => item.value)).toEqual([1, 2, 3])
    expect(list.querySelectorAll('.base-list-item').length).toBeLessThan(200)
    scrollView(container, 21 * 3333 + 30 - 100)
    const heading = list.querySelector<HTMLElement>('li.base-group-heading.is-later')
    expect(heading?.textContent).toContain('Done')
    expect((heading?.nextElementSibling as HTMLLIElement).value).toBe(1)
    cleanup()
    layout.view = 0
    const cards = mount('standalone', GROUPED.replace('type: table', 'type: cards'))
    await ready(cards.container, '.base-card')
    expect(cards.container.querySelector('.base-cards-view.is-windowed > .base-group-heading')?.textContent).toContain('Doing')
    expect(cards.container.querySelectorAll('.base-card').length).toBeLessThan(200)
  }, 30_000)

  it('breaks card rows by the container width', async () => {
    const width = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) { return this.classList.contains('base-cards-view') ? 4 * 200 + 24 : 0 })
    const { container } = mount('standalone', TABLE.replace('type: table', 'type: cards'))
    await ready(container, '.base-card')
    const grids = [...container.querySelectorAll<HTMLElement>('.base-cards-grid')]
    expect(grids.length).toBeGreaterThan(1)
    expect(grids.every((grid) => grid.querySelectorAll('.base-card').length === 4)).toBe(true)
    expect(grids[0].style.gridTemplateColumns).toBe('repeat(4, minmax(0, 1fr))')
    width.mockRestore()
  }, 20_000)

  it('focuses a cell that is outside the window through the cell-focus action', async () => {
    const target: MountedPluginView = { mountId: 'rows-mount', generation: 1, area: 'main', paneId: 'pane', tabId: 'rows-tab', filePath: 'Rows.base', pluginId: 'bases' }
    const entries = Array.from({ length: COUNT }, (_, index) => note(index))
    const mock = createMockValleyApi({ manifest: { id: 'bases' }, files: { 'Rows.base': TABLE }, indexEntries: entries })
    register(mock.api)
    const { container } = render(<BaseEditor relPath="Rows.base" tab={{ id: target.tabId }} mountedView={target} />)
    await ready(container)
    expect(container.querySelector('[data-row-path="Notes/N9000.md"]')).toBeNull()
    const command = (id: string) => mock.commands.find((entry) => entry.id === `bases:${id}` || entry.id === id)!
    const inspect = () => command('view-inspect').run(command('view-inspect').input!.parse({ target }), { caller: 'agent' }) as { revision: string }
    await waitFor(() => expect(inspect().revision).toBeTruthy())
    // The row mounts on the next commit, so the action resolves outside an act() scope, as it does in the app.
    const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    environment.IS_REACT_ACT_ENVIRONMENT = false
    try {
      await command('view-action').run(command('view-action').input!.parse({ target, expectedRevision: inspect().revision, action: 'cell-focus', value: { row: 'Notes/N9000.md', column: 'note.rank', edit: false } }), { caller: 'agent' })
    } finally { environment.IS_REACT_ACT_ENVIRONMENT = true }
    expect(document.activeElement).toHaveAttribute('data-property', 'note.rank')
    expect(document.activeElement?.closest('[data-row-path]')).toHaveAttribute('data-row-path', 'Notes/N9000.md')
    expect(container.querySelectorAll('.base-row').length).toBeLessThan(100)
  }, 20_000)

  it('measures render time and DOM size for 10 000 rows', async () => {
    const started = performance.now()
    const { container } = mount('standalone')
    await ready(container)
    const elapsed = performance.now() - started
    const nodes = container.querySelectorAll('*').length
    console.info(`[virtualization] 10000 rows: ${Math.round(elapsed)} ms to first table, ${nodes} DOM nodes, ${container.querySelectorAll('.base-row').length} rows mounted`)
    expect(nodes).toBeLessThan(5000)
  }, 60_000)
})
