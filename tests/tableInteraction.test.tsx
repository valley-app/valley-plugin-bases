import * as React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { createMockValleyApi } from '@valley/plugin-testkit'
import BaseEditor from '../src/BaseEditor'
import { register } from '../src/index'

type Place = 'standalone' | 'embed' | 'code block'
const PLACES: Place[] = ['standalone', 'embed', 'code block']

const TABLE = [
  'views:',
  '  - type: table',
  '    name: Items',
  '    order: [file.name, title, when, at]',
  '',
].join('\n')

const NOTES: Record<string, string> = {
  'Alpha.md': '---\ntitle: Alpha\nwhen: 2026-12-01\nat: 2026-12-01T09:30\n---\n# Alpha\n',
  'Beta.md': '---\ntitle: Beta\nwhen: 2026-11-02\nat: 2026-11-02T18:05\n---\n# Beta\n',
}
const FRONTMATTER: Record<string, Record<string, unknown>> = {
  'Alpha.md': { title: 'Alpha', when: '2026-12-01', at: '2026-12-01T09:30' },
  'Beta.md': { title: 'Beta', when: '2026-11-02', at: '2026-11-02T18:05' },
}

afterEach(() => { cleanup(); vi.restoreAllMocks() })

function mount(place: Place, source = TABLE) {
  const files: Record<string, string> = { ...NOTES }
  if (place === 'code block') files['Note.md'] = `# Plan\n\n\`\`\`base\n${source}\`\`\`\n`
  else files['Items.base'] = source
  if (place === 'embed') files['Note.md'] = '# Plan\n\n![[Items.base]]\n'
  const mock = createMockValleyApi({
    manifest: { id: 'bases' },
    files,
    indexEntries: Object.entries(FRONTMATTER).map(([relPath, frontmatter], index) => ({ relPath, title: relPath.replace(/\.md$/, ''), kind: 'note' as const, mtimeMs: 1000 + index, frontmatter })),
  })
  register(mock.api)
  const element = place === 'standalone'
    ? <BaseEditor relPath="Items.base" />
    : place === 'embed'
      ? <BaseEditor relPath="Items.base" thisPath="Note.md" embedded />
      : <BaseEditor editableSource relPath="Note.md" thisPath="Note.md" source={source} />
  return { mock, ...render(element) }
}

const cellOf = (container: HTMLElement, row: string, property: string): HTMLElement =>
  container.querySelector<HTMLElement>(`[data-row-path="${row}"] [data-property="${property}"]`)!
const ready = async (container: HTMLElement): Promise<void> => { await waitFor(() => expect(container.querySelector('.base-row')).toBeTruthy()) }

type Pick = { options: { mode: string; value: string; signal?: AbortSignal; onChange?: (value: string) => void }; resolve: (value: string | null) => void }
function pickerSpy(mock: ReturnType<typeof createMockValleyApi>) {
  const picks: Pick[] = []
  const spy = vi.spyOn(mock.api.ui, 'pickDateTime').mockImplementation((options) => new Promise((resolve) => {
    picks.push({ options: options as Pick['options'], resolve })
    options.signal?.addEventListener('abort', () => resolve(null), { once: true })
  }))
  return { picks, spy }
}

describe.each(PLACES)('date cell editing (%s)', (place) => {
  it('writes a picked day after focus left the cell for the host picker', async () => {
    const { mock, container } = mount(place)
    await ready(container)
    const { picks } = pickerSpy(mock)
    const cell = cellOf(container, 'Alpha.md', 'note.when')
    act(() => { cell.focus(); fireEvent.click(cell) })
    await waitFor(() => expect(picks).toHaveLength(1))
    expect(picks[0].options).toMatchObject({ mode: 'date', value: '2026-12-01' })
    act(() => { cell.blur(); fireEvent.blur(window) })
    expect(picks[0].options.signal?.aborted).toBe(false)
    await act(async () => { picks[0].resolve('2026-12-15') })
    await waitFor(async () => expect(await mock.api.realm.readFile('Alpha.md')).toContain('when: 2026-12-15'))
  })

  it('writes a datetime pick and keeps the time of day when only a day comes back', async () => {
    const { mock, container } = mount(place)
    await ready(container)
    const { picks } = pickerSpy(mock)
    const cell = cellOf(container, 'Alpha.md', 'note.at')
    act(() => { cell.focus(); fireEvent.click(cell) })
    await waitFor(() => expect(picks).toHaveLength(1))
    expect(picks[0].options).toMatchObject({ mode: 'datetime', value: '2026-12-01T09:30' })
    act(() => { cell.blur() })
    await act(async () => { picks[0].resolve('2026-12-24') })
    await waitFor(async () => expect(await mock.api.realm.readFile('Alpha.md')).toContain('at: 2026-12-24T09:30'))
    const beta = cellOf(container, 'Beta.md', 'note.at')
    act(() => { beta.focus(); fireEvent.click(beta) })
    await waitFor(() => expect(picks).toHaveLength(2))
    await act(async () => { picks[1].resolve('2026-12-10T07:45') })
    await waitFor(async () => expect(await mock.api.realm.readFile('Beta.md')).toContain('at: 2026-12-10T07:45'))
  })

  it('clears with an empty value and writes nothing on dismissal', async () => {
    const { mock, container } = mount(place)
    await ready(container)
    const { picks } = pickerSpy(mock)
    const before = await mock.api.realm.readFile('Beta.md')
    const cell = cellOf(container, 'Beta.md', 'note.when')
    act(() => { cell.focus(); fireEvent.click(cell) })
    await waitFor(() => expect(picks).toHaveLength(1))
    await act(async () => { picks[0].resolve(null) })
    expect(await mock.api.realm.readFile('Beta.md')).toBe(before)
    expect(cell).not.toHaveClass('is-editing')
    act(() => { fireEvent.click(cell) })
    await waitFor(() => expect(picks).toHaveLength(2))
    await act(async () => { picks[1].resolve('') })
    await waitFor(async () => expect(await mock.api.realm.readFile('Beta.md')).toMatch(/\nwhen: *(null)?\n/))
  })

  it('closes the picker when the edit moves to another cell', async () => {
    const { mock, container } = mount(place)
    await ready(container)
    const { picks } = pickerSpy(mock)
    const before = await mock.api.realm.readFile('Alpha.md')
    const cell = cellOf(container, 'Alpha.md', 'note.when')
    act(() => { cell.focus(); fireEvent.click(cell) })
    await waitFor(() => expect(picks).toHaveLength(1))
    act(() => { fireEvent.click(cellOf(container, 'Alpha.md', 'note.title')) })
    expect(picks[0].options.signal?.aborted).toBe(true)
    await act(async () => {})
    expect(await mock.api.realm.readFile('Alpha.md')).toBe(before)
    expect(cellOf(container, 'Alpha.md', 'note.title')).toHaveClass('is-editing')
  })
})

describe('date picker across a frozen draft', () => {
  it('keeps the picker open and writes the pick when the base draft is prepared and released mid-pick', async () => {
    const target = { mountId: 'items-mount', generation: 1, area: 'main' as const, paneId: 'pane', tabId: 'items-tab', filePath: 'Items.base', pluginId: 'bases' }
    const mock = createMockValleyApi({ manifest: { id: 'bases' }, files: { ...NOTES, 'Items.base': TABLE }, indexEntries: Object.entries(FRONTMATTER).map(([relPath, frontmatter], index) => ({ relPath, title: relPath.replace(/\.md$/, ''), kind: 'note' as const, mtimeMs: 1000 + index, frontmatter })) })
    register(mock.api)
    const { container } = render(<BaseEditor relPath="Items.base" tab={{ id: target.tabId }} mountedView={target} />)
    await ready(container)
    const { picks } = pickerSpy(mock)
    const cell = cellOf(container, 'Alpha.md', 'note.when')
    act(() => { cell.focus(); fireEvent.click(cell) })
    await waitFor(() => expect(picks).toHaveLength(1))
    const lease = await act(async () => mock.prepareFileEditors('Items.base'))
    await act(async () => { await lease.release() })
    expect(picks).toHaveLength(1)
    expect(picks[0].options.signal?.aborted).toBe(false)
    await act(async () => { picks[0].resolve('2026-12-20') })
    await waitFor(async () => expect(await mock.api.realm.readFile('Alpha.md')).toContain('when: 2026-12-20'))
  })
})

describe.each(PLACES)('date cell icon (%s)', (place) => {
  it('shows the calendar for dates and for dates with a time, while the header keeps its own icon', async () => {
    const { container } = mount(place)
    await ready(container)
    const icon = (property: string): string => cellOf(container, 'Alpha.md', property).querySelector('.base-date-icon')!.innerHTML
    const header = (property: string): string => [...container.querySelectorAll<HTMLElement>('.base-th')].find((node) => node.textContent === property.replace('note.', ''))!.querySelector('.base-table-header-icon')!.innerHTML
    expect(icon('note.at')).toBe(icon('note.when'))
    expect(header('note.when')).toContain(icon('note.when'))
    expect(header('note.at')).not.toContain(icon('note.at'))
  })
})
