import * as React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMockValleyApi } from './harness'
import { flushSync } from 'react-dom'
import type { MountedPluginView, UiMenuItem } from '@valley/plugin-sdk'
import { parse } from 'yaml'
import BaseEditor from '../src/BaseEditor'
import css from '../src/styles'
import { register } from '../src/index'
import { rowsWithoutIcons } from './menuIcons'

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
  'Alpha.md': '---\ntitle: Alpha\nwhen: 2026-12-01\nat: 2026-12-01T09:30\nrelated: "[[Beta]]"\n---\n# Alpha\n',
  'Beta.md': '---\ntitle: Beta\nwhen: 2026-11-02\nat: 2026-11-02T18:05\n---\n# Beta\n',
}
const FRONTMATTER: Record<string, Record<string, unknown>> = {
  'Alpha.md': { title: 'Alpha', when: '2026-12-01', at: '2026-12-01T09:30', related: '[[Beta]]' },
  'Beta.md': { title: 'Beta', when: '2026-11-02', at: '2026-11-02T18:05' },
}

afterEach(() => { cleanup(); vi.restoreAllMocks() })

const VIEW: MountedPluginView = { mountId: 'items-mount', generation: 1, area: 'main', paneId: 'pane', tabId: 'items-tab', filePath: 'Items.base', pluginId: 'valley.bases' }

function mount(place: Place, source = TABLE, notes = NOTES, frontmatter = FRONTMATTER, container?: HTMLElement, view?: MountedPluginView) {
  const files: Record<string, string> = { ...notes }
  if (place === 'code block') files['Note.md'] = `# Plan\n\n\`\`\`base\n${source}\`\`\`\n`
  else files['Items.base'] = source
  if (place === 'embed') files['Note.md'] = '# Plan\n\n![[Items.base]]\n'
  const mock = createMockValleyApi({
    manifest: { id: 'valley.bases' },
    files,
    indexEntries: Object.entries(frontmatter).map(([relPath, frontmatter], index) => ({ relPath, title: relPath.replace(/\.md$/, ''), kind: 'note' as const, mtimeMs: 1000 + index, frontmatter })),
  })
  vi.spyOn(mock.api.ui, 'registerCatalogs').mockImplementation((catalogs) => {
    vi.spyOn(mock.api.ui, 't').mockImplementation((key, params) => (catalogs.en[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String((params as Record<string, unknown> | undefined)?.[name] ?? '')))
    return () => {}
  })
  const popovers = vi.spyOn(mock.api.ui, 'openPopover').mockImplementation((content, _target, options) => new Promise((resolve) => {
    const panel = render(<div role="dialog" aria-label={options?.ariaLabel}>{content({ close })}</div>)
    function close() { queueMicrotask(() => panel.unmount()); resolve() }
  }))
  const menu = vi.spyOn(mock.api.ui, 'openMenu').mockResolvedValue(null)
  register(mock.api)
  const sourcePath = place === 'code block' ? 'Note.md' : 'Items.base'
  const savedBase = async () => {
    const content = await mock.api.realm.readFile(sourcePath)
    return parse(place === 'code block' ? /```base\n([\s\S]*?)```/.exec(content)![1] : content)
  }
  const element = place === 'standalone'
    ? <BaseEditor relPath="Items.base" {...(view ? { tab: { id: view.tabId }, mountedView: view } : {})} />
    : place === 'embed'
      ? <BaseEditor relPath="Items.base" thisPath="Note.md" embedded />
      : <BaseEditor editableSource relPath="Note.md" thisPath="Note.md" source={source} />
  return { mock, menu, popovers, savedBase, ...render(element, container ? { container, baseElement: container } : undefined) }
}

type MenuSpy = { mock: { calls: unknown[][] } }
const lastMenu = (menu: MenuSpy): UiMenuItem[] => menu.mock.calls.at(-1)![0] as UiMenuItem[]
const menuIds = (menu: MenuSpy): string[] => lastMenu(menu).map((item) => item.id ?? '-')
function choose(menu: MenuSpy, id: string): void {
  const item = lastMenu(menu).find((entry) => entry.id === id)
  if (!item) throw new Error(`No menu item ${id} in ${menuIds(menu).join(', ')}`)
  act(() => { void item.onSelect?.({ newTab: false }) })
}
const headerOf = (container: HTMLElement, label: string): HTMLElement =>
  [...container.querySelectorAll<HTMLElement>('.base-th')].find((node) => node.querySelector('.base-table-header-name')?.textContent === label)!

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

/**
 * Types as a keyboard does. The browser runs what waits between two listeners of a real key, so React draws between the
 * capture and the bubble step; an event sent by a script leaves no such pause.
 */
function typeByHand(field: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  field.addEventListener('input', () => flushSync(() => {}), { once: true })
  fireEvent.input(field, { target: { value } })
}

describe('typing by hand in a base of its own tab (30 Dec)', () => {
  const open = async (source = TABLE) => {
    const mounted = mount('standalone', source, NOTES, FRONTMATTER, undefined, VIEW)
    await ready(mounted.container)
    return mounted
  }

  it('keeps every letter typed into a cell and saves the text', async () => {
    const { mock, container } = await open()
    const cell = cellOf(container, 'Alpha.md', 'note.title')
    act(() => { cell.focus(); fireEvent.click(cell) })
    const field = await waitFor(() => { const input = cell.querySelector('input'); expect(input).not.toBeNull(); return input! })
    typeByHand(field, 'Alphab')
    expect(field.value).toBe('Alphab')
    typeByHand(field, 'Alphabe')
    expect(field.value).toBe('Alphabe')
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(async () => expect(await mock.api.realm.readFile('Alpha.md')).toContain('title: Alphabe\n'))
  })

  it('keeps what is typed into the search row', async () => {
    const { container } = await open()
    fireEvent.click(screen.getByRole('button', { name: 'Search' }))
    const field = await waitFor(() => { const input = container.querySelector<HTMLInputElement>('.base-search-row input'); expect(input).not.toBeNull(); return input! })
    typeByHand(field, 'Beta')
    expect(field.value).toBe('Beta')
    await waitFor(() => expect(cellOf(container, 'Alpha.md', 'note.title')).toBeNull())
  })

  it('keeps what is typed into a name in a popover', async () => {
    const { container, menu, savedBase } = await open()
    fireEvent.contextMenu(headerOf(container, 'title'))
    await waitFor(() => expect(menuIds(menu)).toContain('edit-property'))
    choose(menu, 'edit-property')
    const field = await screen.findByRole('textbox', { name: 'Display name' }) as HTMLInputElement
    act(() => { field.focus() })
    typeByHand(field, 'Heading')
    expect(field.value).toBe('Heading')
    fireEvent.blur(field)
    await waitFor(async () => expect((await savedBase()).properties).toEqual({ 'note.title': { displayName: 'Heading' } }))
  })

  it('keeps what is typed into a formula', async () => {
    const { container, menu } = await open(WITH_FORMULA)
    fireEvent.contextMenu(headerOf(container, 'shout'))
    await waitFor(() => expect(menuIds(menu)).toContain('edit-formula'))
    choose(menu, 'edit-formula')
    const field = await screen.findByRole('combobox', { name: 'Formula' }) as HTMLTextAreaElement
    act(() => { field.focus() })
    typeByHand(field, 'title + "?"')
    expect(field.value).toBe('title + "?"')
  })

  it.each([
    ['a number', 'count', '42', 'count: 42\n'],
    ['a list', 'kinds', 'green', /kinds:.*red.*green/s],
  ])('keeps what is typed into a cell with %s and saves it', async (_name, property, typed, saved) => {
    const { mock, container } = mount('standalone', TABLE.replace('title, when, at', 'count, kinds'),
      { 'Alpha.md': '---\ncount: 3\nkinds: [red]\n---\n# Alpha\n' }, { 'Alpha.md': { count: 3, kinds: ['red'] } }, undefined, VIEW)
    await ready(container)
    const cell = cellOf(container, 'Alpha.md', `note.${property}`)
    act(() => { cell.focus(); fireEvent.click(cell) })
    const field = await waitFor(() => { const input = cell.querySelector('input'); expect(input).not.toBeNull(); return input! })
    typeByHand(field, typed)
    expect(field.value).toBe(typed)
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(async () => expect(await mock.api.realm.readFile('Alpha.md')).toMatch(saved))
  })

  it('keeps what is typed into the value of a filter', async () => {
    const { savedBase } = await open(`${TABLE}    filters:\n      and:\n        - title == "Alpha"\n`)
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }))
    const field = await waitFor(() => { const input = document.querySelector<HTMLInputElement>('input.base-filter-value'); expect(input).not.toBeNull(); return input! })
    act(() => { field.focus() })
    typeByHand(field, 'Beta')
    expect(field.value).toBe('Beta')
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(async () => expect(JSON.stringify((await savedBase()).views[0].filters)).toContain('Beta'))
  })

  it('takes no typed letter while the base is held', async () => {
    const { mock, container } = await open()
    fireEvent.click(screen.getByRole('button', { name: 'Search' }))
    const field = await waitFor(() => { const input = container.querySelector<HTMLInputElement>('.base-search-row input'); expect(input).not.toBeNull(); return input! })
    act(() => { field.blur() })
    const lease = await act(async () => mock.prepareFileEditors('Items.base'))
    typeByHand(field, 'Beta')
    await act(async () => { await lease.release() })
    expect(field.value).toBe('')
    expect(cellOf(container, 'Alpha.md', 'note.title')).not.toBeNull()
    typeByHand(field, 'Beta')
    await waitFor(() => expect(cellOf(container, 'Alpha.md', 'note.title')).toBeNull())
  })
})

describe('date picker across a frozen draft', () => {
  it('keeps the picker open and writes the pick when the base draft is prepared and released mid-pick', async () => {
    const target = { mountId: 'items-mount', generation: 1, area: 'main' as const, paneId: 'pane', tabId: 'items-tab', filePath: 'Items.base', pluginId: 'valley.bases' }
    const mock = createMockValleyApi({ manifest: { id: 'valley.bases' }, files: { ...NOTES, 'Items.base': TABLE }, indexEntries: Object.entries(FRONTMATTER).map(([relPath, frontmatter], index) => ({ relPath, title: relPath.replace(/\.md$/, ''), kind: 'note' as const, mtimeMs: 1000 + index, frontmatter })) })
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

const WITH_FORMULA = [
  'formulas:',
  '  shout: title + "!"',
  'views:',
  '  - type: table',
  '    name: Items',
  '    order: [file.name, title, when, formula.shout]',
  '',
].join('\n')

describe.each(PLACES)('column header menu (%s)', (place) => {
  it('offers Edit property... for a note column and saves its display name', async () => {
    const { container, menu, savedBase } = mount(place, WITH_FORMULA)
    await ready(container)
    fireEvent.contextMenu(headerOf(container, 'title'))
    await waitFor(() => expect(menuIds(menu)).toContain('edit-property'))
    expect(menuIds(menu)).not.toContain('edit-formula')
    expect(lastMenu(menu)[0].label).toBe('Edit property…')
    expect(menuIds(menu)).toEqual(expect.arrayContaining(['hide', 'summarize', 'group', 'asc', 'desc']))
    expect(lastMenu(menu).find((item) => item.id === 'property-type')!.submenu!.length).toBeGreaterThan(1)
    expect(rowsWithoutIcons(lastMenu(menu))).toEqual([])
    choose(menu, 'edit-property')
    const dialog = await screen.findByRole('dialog', { name: 'Edit title' })
    expect(dialog.querySelector('.is-back')).toBeNull()
    const input = await waitFor(() => screen.getByRole('textbox', { name: 'Display name' }) as HTMLInputElement)
    act(() => { input.focus() })
    fireEvent.change(input, { target: { value: 'Heading' } })
    fireEvent.blur(input)
    await waitFor(async () => expect((await savedBase()).properties).toEqual({ 'note.title': { displayName: 'Heading' } }))
    await waitFor(() => expect(headerOf(container, 'Heading')).toBeTruthy())
  })

  it('offers Edit formula... for a formula column and saves the formula', async () => {
    const { container, menu, savedBase } = mount(place, WITH_FORMULA)
    await ready(container)
    fireEvent.contextMenu(headerOf(container, 'shout'))
    await waitFor(() => expect(menuIds(menu)).toContain('edit-formula'))
    expect(menuIds(menu)).not.toContain('edit-property')
    expect(lastMenu(menu)[0].label).toBe('Edit formula…')
    expect(rowsWithoutIcons(lastMenu(menu))).toEqual([])
    choose(menu, 'edit-formula')
    await screen.findByRole('dialog', { name: 'Edit shout' })
    const input = await screen.findByRole('combobox', { name: 'Formula' }) as HTMLTextAreaElement
    expect(input.value).toBe('title + "!"')
    act(() => { input.focus() })
    fireEvent.change(input, { target: { value: 'title + "?"', selectionStart: 11, selectionEnd: 11 } })
    fireEvent.blur(input)
    await waitFor(async () => expect((await savedBase()).formulas.shout).toBe('title + "?"'))
  })
})

const WITH_LINK = TABLE.replace('order: [file.name, title, when, at]', 'order: [file.name, title, when, related]')

describe.each(PLACES)('cell context menu (%s)', (place) => {
  it('offers the file actions the host supports on a file cell', async () => {
    const { container, menu, mock } = mount(place, WITH_LINK)
    await ready(container)
    const clipboard = vi.spyOn(mock.api.ui, 'writeClipboardText').mockResolvedValue(undefined)
    fireEvent.contextMenu(cellOf(container, 'Alpha.md', 'file.name'))
    await waitFor(() => expect(menu).toHaveBeenCalled())
    // Deliberately changed with F-39: the file menu also opens the file to the right.
    expect(menuIds(menu).filter((id) => id !== '-')).toEqual(['open', 'open-tab', 'open-right', 'rename', 'copy-path', 'open-default', 'reveal-files', 'reveal-system', 'delete'])
    expect(lastMenu(menu).find((item) => item.id === 'reveal-system')!.label).toBe('Reveal in Finder')
    expect(lastMenu(menu).find((item) => item.id === 'delete')!.danger).toBe(true)
    expect(rowsWithoutIcons(lastMenu(menu))).toEqual([])
    choose(menu, 'copy-path')
    expect(clipboard).toHaveBeenCalledWith('Alpha.md')
    choose(menu, 'reveal-files')
    expect(mock.api.workspace.revealInFiles).toHaveBeenCalledWith('Alpha.md')
    choose(menu, 'reveal-system')
    choose(menu, 'open-default')
    expect(mock.osFileActions).toEqual(expect.arrayContaining([expect.objectContaining({ action: 'openWithDefaultApp', relPath: 'Alpha.md' })]))
    const open = vi.spyOn(mock.api.workspace, 'openFile')
    choose(menu, 'open-tab')
    expect(open).toHaveBeenCalledWith('Alpha.md', undefined, { newTab: true })
  })

  it('opens the file of a file cell in a split pane to the right', async () => {
    const { container, menu, mock } = mount(place, WITH_LINK)
    await ready(container)
    fireEvent.contextMenu(cellOf(container, 'Alpha.md', 'file.name'))
    await waitFor(() => expect(menu).toHaveBeenCalled())
    expect(lastMenu(menu).find((item) => item.id === 'open-right')!.label).toBe('Open to the right')
    const open = vi.spyOn(mock.api.workspace, 'openFile')
    choose(menu, 'open-right')
    expect(open).toHaveBeenCalledWith('Alpha.md', undefined, { split: 'right' })
  })

  it('acts on the linked file from a link cell', async () => {
    const { container, menu, mock } = mount(place, WITH_LINK)
    await ready(container)
    const clipboard = vi.spyOn(mock.api.ui, 'writeClipboardText').mockResolvedValue(undefined)
    await waitFor(() => expect(cellOf(container, 'Alpha.md', 'note.related').querySelector('[data-base-link]')).toBeTruthy())
    fireEvent.contextMenu(cellOf(container, 'Alpha.md', 'note.related'))
    await waitFor(() => expect(menu).toHaveBeenCalled())
    expect(menuIds(menu)).toContain('open')
    expect(menuIds(menu)).not.toContain('copy-value')
    expect(rowsWithoutIcons(lastMenu(menu))).toEqual([])
    choose(menu, 'copy-path')
    expect(clipboard).toHaveBeenCalledWith('Beta.md')
  })

  it('renames the file in place through the guarded rename', async () => {
    const { container, menu, mock } = mount(place, WITH_LINK)
    await ready(container)
    fireEvent.contextMenu(cellOf(container, 'Alpha.md', 'file.name'))
    await waitFor(() => expect(menu).toHaveBeenCalled())
    choose(menu, 'rename')
    await screen.findByRole('dialog', { name: 'Rename Alpha.md' })
    const input = screen.getByRole('textbox', { name: 'File name' }) as HTMLInputElement
    expect(input.value).toBe('Alpha')
    fireEvent.change(input, { target: { value: 'sub/Gamma' } })
    fireEvent.submit(input.closest('form')!)
    expect(await screen.findByRole('alert')).toHaveTextContent('slash')
    fireEvent.change(input, { target: { value: 'Gamma' } })
    fireEvent.submit(input.closest('form')!)
    await waitFor(() => expect(mock.api.realm.renameTextDocumentGuarded).toHaveBeenCalledWith('Alpha.md', 'Gamma.md', expect.any(String)))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Rename Alpha.md' })).toBeNull())
    expect(await mock.api.realm.readFile('Gamma.md')).toContain('title: Alpha')
  })

  it('moves the file to the trash only after confirmation and offers undo', async () => {
    const { container, menu, mock } = mount(place, WITH_LINK)
    await ready(container)
    const confirm = vi.spyOn(mock.api.ui, 'confirm').mockResolvedValueOnce('cancel').mockResolvedValueOnce('delete')
    const undo = vi.spyOn(mock.api.undo, 'push')
    fireEvent.contextMenu(cellOf(container, 'Beta.md', 'note.title'))
    await waitFor(() => expect(menu).toHaveBeenCalled())
    choose(menu, 'delete')
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
    expect(confirm.mock.calls[0][0].title).toBe('Delete Beta.md')
    expect(mock.api.realm.trashTextDocumentGuarded).not.toHaveBeenCalled()
    choose(menu, 'delete')
    await waitFor(() => expect(mock.api.realm.trashTextDocumentGuarded).toHaveBeenCalledWith('Beta.md', expect.any(String)))
    await waitFor(() => expect(undo).toHaveBeenCalledTimes(1))
    expect(await mock.api.realm.readFile('Beta.md')).toBe('')
    await act(async () => { await undo.mock.calls[0][0].undo() })
    expect(await mock.api.realm.readFile('Beta.md')).toContain('title: Beta')
  })

  it('copies the shown value of other cells, followed by the row file actions', async () => {
    const { container, menu, mock } = mount(place, WITH_LINK)
    await ready(container)
    const clipboard = vi.spyOn(mock.api.ui, 'writeClipboardText').mockResolvedValue(undefined)
    fireEvent.contextMenu(cellOf(container, 'Alpha.md', 'note.title'))
    await waitFor(() => expect(menu).toHaveBeenCalled())
    expect(menuIds(menu)[0]).toBe('copy-value')
    expect(lastMenu(menu)[0].label).toBe('Copy value')
    expect(menuIds(menu)).toEqual(expect.arrayContaining(['open', 'rename', 'copy-path', 'delete']))
    expect(rowsWithoutIcons(lastMenu(menu))).toEqual([])
    choose(menu, 'copy-value')
    expect(clipboard).toHaveBeenLastCalledWith('Alpha')
    fireEvent.contextMenu(cellOf(container, 'Alpha.md', 'note.when'))
    await waitFor(() => expect(menu).toHaveBeenCalledTimes(2))
    choose(menu, 'copy-value')
    expect(clipboard).toHaveBeenLastCalledWith(cellOf(container, 'Alpha.md', 'note.when').textContent)
    expect(clipboard.mock.calls.at(-1)![0]).toMatch(/2026/)
    choose(menu, 'copy-path')
    expect(clipboard).toHaveBeenLastCalledWith('Alpha.md')
  })
})

describe.each(PLACES)('keyboard in the table (%s)', (place) => {
  const focusCell = (cell: HTMLElement): void => { act(() => { cell.focus() }) }
  const key = (target: Element, init: KeyboardEventInit): void => { act(() => { fireEvent.keyDown(target, init) }) }

  it('selects a cell on click and shows the selection in the accent colour', async () => {
    const { container } = mount(place)
    await ready(container)
    const name = cellOf(container, 'Beta.md', 'file.name')
    fireEvent.click(name)
    expect(document.activeElement).toBe(name)
    expect(name.classList.contains('is-editing')).toBe(false)
    expect(css).toMatch(/\.base-row \.base-td:focus[^{]*\{[^}]*box-shadow:0 0 0 2px var\(--accent-color\)/)
  })

  it('moves the selection with the arrow keys and Tab', async () => {
    const { container } = mount(place)
    await ready(container)
    focusCell(cellOf(container, 'Alpha.md', 'note.title'))
    key(document.activeElement!, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(cellOf(container, 'Beta.md', 'note.title'))
    key(document.activeElement!, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(cellOf(container, 'Beta.md', 'note.when'))
    key(document.activeElement!, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(cellOf(container, 'Alpha.md', 'note.when'))
    key(document.activeElement!, { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(cellOf(container, 'Alpha.md', 'note.title'))
    key(document.activeElement!, { key: 'Tab' })
    expect(document.activeElement).toBe(cellOf(container, 'Alpha.md', 'note.when'))
    key(document.activeElement!, { key: 'Tab' })
    key(document.activeElement!, { key: 'Tab' })
    expect(document.activeElement).toBe(cellOf(container, 'Beta.md', 'file.name'))
    key(document.activeElement!, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(cellOf(container, 'Alpha.md', 'note.at'))
  })

  it('starts editing with Enter or typing and returns to the cell after Enter or Escape', async () => {
    const { container, mock } = mount(place)
    await ready(container)
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    const title = cellOf(container, 'Alpha.md', 'note.title')
    focusCell(title)
    key(title, { key: 'Enter' })
    const input = await waitFor(() => title.querySelector('input')!)
    expect(input.value).toBe('Alpha')
    key(input, { key: 'Escape' })
    await waitFor(() => expect(title.querySelector('input')).toBeNull())
    expect(document.activeElement).toBe(title)
    key(title, { key: 'Z' })
    const typed = await waitFor(() => title.querySelector('input')!)
    expect(typed.value).toBe('Z')
    fireEvent.change(typed, { target: { value: 'Zeta' } })
    key(typed, { key: 'Enter' })
    await waitFor(async () => expect(await mock.api.realm.readFile('Alpha.md')).toContain('title: Zeta'))
    await waitFor(() => expect(title.querySelector('input')).toBeNull())
    expect(document.activeElement).toBe(title)
    key(title, { key: 'c', ctrlKey: true })
    expect(title.querySelector('input')).toBeNull()
  })

  it('commits the edit and moves on with Tab while editing', async () => {
    const { container, mock } = mount(place)
    await ready(container)
    const title = cellOf(container, 'Beta.md', 'note.title')
    fireEvent.click(title)
    const input = await waitFor(() => title.querySelector('input')!)
    fireEvent.change(input, { target: { value: 'Bravo' } })
    key(input, { key: 'Tab' })
    expect(document.activeElement).toBe(cellOf(container, 'Beta.md', 'note.when'))
    await waitFor(async () => expect(await mock.api.realm.readFile('Beta.md')).toContain('title: Bravo'))
    expect(title.querySelector('input')).toBeNull()
    key(document.activeElement!, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(title)
  })

  it('copies the selected cell as shown with Cmd or Ctrl+C', async () => {
    const { container, mock } = mount(place)
    await ready(container)
    const clipboard = vi.spyOn(mock.api.ui, 'writeClipboardText').mockResolvedValue(undefined)
    focusCell(cellOf(container, 'Beta.md', 'note.title'))
    key(document.activeElement!, { key: 'c', metaKey: true })
    expect(clipboard).toHaveBeenLastCalledWith('Beta')
    focusCell(cellOf(container, 'Beta.md', 'file.name'))
    key(document.activeElement!, { key: 'c', ctrlKey: true })
    expect(clipboard).toHaveBeenLastCalledWith('Beta')
    focusCell(cellOf(container, 'Beta.md', 'note.at'))
    key(document.activeElement!, { key: 'c', metaKey: true })
    expect(clipboard.mock.calls.at(-1)![0]).toBe(cellOf(container, 'Beta.md', 'note.at').textContent)
    expect(clipboard).toHaveBeenCalledTimes(3)
    expect(container.querySelector('.base-td.is-editing')).toBeNull()
  })
})

describe.each(PLACES)('link suggestions in a text cell (%s)', (place) => {
  const LINKS = TABLE.replace('order: [file.name, title, when, at]', 'order: [file.name, title, related]')
  const key = (target: Element, init: KeyboardEventInit): void => { act(() => { fireEvent.keyDown(target, init) }) }
  const options = (): string[] => [...document.querySelectorAll('.base-link-suggestions [role="option"] .base-link-suggestion-name')].map((node) => node.textContent ?? '')

  it('suggests notes after [[ and inserts the picked one as a link', async () => {
    const { container, mock } = mount(place, LINKS)
    await ready(container)
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    const related = cellOf(container, 'Beta.md', 'note.related')
    act(() => { related.focus() })
    key(related, { key: 'Enter' })
    const input = await waitFor(() => related.querySelector('input')!)
    fireEvent.change(input, { target: { value: 'See [[al' } })
    await waitFor(() => expect(options()).toEqual(['Alpha']))
    expect(input.getAttribute('aria-expanded')).toBe('true')
    key(input, { key: 'Enter' })
    await waitFor(() => expect(input.value).toBe('See [[Alpha]]'))
    expect(options()).toEqual([])
    expect(related.querySelector('input')).toBe(input)
    key(input, { key: 'Enter' })
    await waitFor(async () => expect(await mock.api.realm.readFile('Beta.md')).toContain('related: See [[Alpha]]'))
  })

  it('moves through suggestions with the arrow keys, picks with a click and closes the list with Escape without ending the edit', async () => {
    const { container, mock } = mount(place, LINKS)
    await ready(container)
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    const related = cellOf(container, 'Beta.md', 'note.related')
    act(() => { related.focus() })
    key(related, { key: 'Enter' })
    const input = await waitFor(() => related.querySelector('input')!)
    fireEvent.change(input, { target: { value: '[[' } })
    await waitFor(() => expect(options()).toEqual(['Beta', 'Alpha'].sort((a, b) => a.length - b.length || a.localeCompare(b))))
    key(input, { key: 'ArrowDown' })
    expect(document.querySelectorAll('.base-link-suggestion.is-active')[0].textContent).toBe(options()[1])
    fireEvent.change(input, { target: { value: '[[Be' } })
    await waitFor(() => expect(options()).toEqual(['Beta']))
    key(input, { key: 'Escape' })
    await waitFor(() => expect(options()).toEqual([]))
    expect(related.querySelector('input')).toBe(input)
    fireEvent.change(input, { target: { value: '[[Alp' } })
    await waitFor(() => expect(options()).toEqual(['Alpha']))
    fireEvent.mouseDown(document.querySelector('.base-link-suggestion')!)
    await waitFor(() => expect(input.value).toBe('[[Alpha]]'))
    key(input, { key: 'Escape' })
    await waitFor(() => expect(related.querySelector('input')).toBeNull())
    expect(await mock.api.realm.readFile('Beta.md')).not.toContain('related')
  })
})

describe.each(PLACES)('keyboard place after a mouse edit (%s)', (place) => {
  const key = (target: Element, init: KeyboardEventInit): void => { act(() => { fireEvent.keyDown(target, init) }) }
  const CHECKS = [
    'views:',
    '  - type: table',
    '    name: Items',
    '    order: [file.name, title, done]',
    '',
  ].join('\n')
  const notes = { 'Alpha.md': '---\ntitle: Alpha\ndone: true\n---\n', 'Beta.md': '---\ntitle: Beta\ndone: false\n---\n' }
  const frontmatter = { 'Alpha.md': { title: 'Alpha', done: true }, 'Beta.md': { title: 'Beta', done: false } }

  it('keeps the cell selected after Escape out of a clicked editor, so the arrows move on', async () => {
    const { container } = mount(place, CHECKS, notes, frontmatter)
    await ready(container)
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    const title = cellOf(container, 'Alpha.md', 'note.title')
    fireEvent.click(title)
    const input = await waitFor(() => title.querySelector('input')!)
    act(() => { input.focus() })
    key(input, { key: 'Escape' })
    await waitFor(() => expect(title.querySelector('input')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(title))
    key(title, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(cellOf(container, 'Beta.md', 'note.title'))
  })

  it('hands focus back a frame later when the editor lets go of it only after closing', async () => {
    const { container } = mount(place, CHECKS, notes, frontmatter)
    await ready(container)
    const focused = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    const title = cellOf(container, 'Alpha.md', 'note.title')
    fireEvent.click(title)
    const input = await waitFor(() => title.querySelector('input')!)
    key(input, { key: 'Escape' })
    await waitFor(() => expect(title.querySelector('input')).toBeNull())
    focused.mockReturnValue(true)
    act(() => { (document.activeElement as HTMLElement | null)?.blur() })
    await waitFor(() => expect(document.activeElement).toBe(title))
  })

  it('moves from a clicked checkbox with the arrow keys without toggling it', async () => {
    const { container, mock } = mount(place, CHECKS, notes, frontmatter)
    await ready(container)
    const box = cellOf(container, 'Alpha.md', 'note.done').querySelector<HTMLInputElement>('input[type="checkbox"]')!
    act(() => { box.focus() })
    key(box, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(cellOf(container, 'Beta.md', 'note.done'))
    key(document.activeElement!, { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(cellOf(container, 'Beta.md', 'note.title'))
    act(() => { box.focus() })
    key(box, { key: 'Enter' })
    expect(await mock.api.realm.readFile('Alpha.md')).toContain('done: true')
  })
})

describe.each(PLACES)('links to notes that share a name (%s)', (place) => {
  const SOURCE = ['views:', '  - type: table', '    name: Items', '    order: [file.name, owner]', ''].join('\n')
  const notes = {
    'a/Item B.md': '---\nowner: x\n---\n',
    'b/Item B.md': '---\nowner: y\n---\n',
    'b/Item A.md': '---\nowner: "[[Item B]]"\n---\n',
    'a/Item C.md': '---\nowner: "[[b/Item B]]"\n---\n',
  }
  const frontmatter = { 'a/Item B.md': { owner: 'x' }, 'b/Item B.md': { owner: 'y' }, 'b/Item A.md': { owner: '[[Item B]]' }, 'a/Item C.md': { owner: '[[b/Item B]]' } }

  it('opens the note in the linking note\'s own folder, and the named folder for a folder-qualified link', async () => {
    const { container } = mount(place, SOURCE, notes, frontmatter)
    await ready(container)
    await waitFor(() => expect(cellOf(container, 'b/Item A.md', 'note.owner').querySelector('[data-base-link]')).toBeTruthy())
    expect(cellOf(container, 'b/Item A.md', 'note.owner').querySelector<HTMLElement>('[data-base-link]')!.dataset.baseLink).toBe('b/Item B.md')
    expect(cellOf(container, 'a/Item C.md', 'note.owner').querySelector<HTMLElement>('[data-base-link]')!.dataset.baseLink).toBe('b/Item B.md')
  })
})

describe.each(PLACES)('keyboard in a view drawn in another frame\'s document (%s)', (place) => {
  // The plugin code runs in one window and draws the view into a separate frame, as the host does.
  const key = (target: Element, init: KeyboardEventInit): void => { act(() => { fireEvent.keyDown(target, init) }) }
  let frame: HTMLIFrameElement | null = null
  afterEach(() => { frame?.remove(); frame = null })
  function frameMount() {
    frame = document.body.appendChild(document.createElement('iframe'))
    const owner = frame.contentDocument!
    const container = owner.body.appendChild(owner.createElement('div'))
    vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    vi.spyOn(owner, 'hasFocus').mockReturnValue(true)
    vi.spyOn((owner.defaultView as unknown as typeof globalThis).HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    return { owner, ...mount(place, TABLE, NOTES, FRONTMATTER, container) }
  }

  it('moves left and right, tabs on and keeps the cell after Escape', async () => {
    const { owner, container } = frameMount()
    await ready(container)
    const title = cellOf(container, 'Alpha.md', 'note.title')
    expect(title instanceof HTMLElement).toBe(false)
    act(() => { title.focus() })
    expect(owner.activeElement).toBe(title)
    key(title, { key: 'ArrowRight' })
    expect(owner.activeElement).toBe(cellOf(container, 'Alpha.md', 'note.when'))
    key(owner.activeElement!, { key: 'ArrowLeft' })
    expect(owner.activeElement).toBe(title)
    key(title, { key: 'Tab' })
    expect(owner.activeElement).toBe(cellOf(container, 'Alpha.md', 'note.when'))
    key(owner.activeElement!, { key: 'ArrowDown' })
    expect(owner.activeElement).toBe(cellOf(container, 'Beta.md', 'note.when'))
    act(() => { title.focus() })
    key(title, { key: 'Enter' })
    const input = await waitFor(() => title.querySelector('input')!)
    act(() => { input.focus() })
    key(input, { key: 'Escape' })
    await waitFor(() => expect(title.querySelector('input')).toBeNull())
    await waitFor(() => expect(owner.activeElement).toBe(title))
    key(title, { key: 'ArrowRight' })
    expect(owner.activeElement).toBe(cellOf(container, 'Alpha.md', 'note.when'))
  })

  it('returns focus to a cell after a mouse edit ends with Escape', async () => {
    const { owner, container } = frameMount()
    await ready(container)
    const title = cellOf(container, 'Beta.md', 'note.title')
    const View = owner.defaultView as unknown as typeof globalThis
    act(() => { title.dispatchEvent(new View.MouseEvent('click', { bubbles: true, cancelable: true })) })
    const input = await waitFor(() => title.querySelector('input')!)
    act(() => { input.focus() })
    key(input, { key: 'Escape' })
    await waitFor(() => expect(title.querySelector('input')).toBeNull())
    await waitFor(() => expect(owner.activeElement).toBe(title))
  })

  it('measures column widths with the fonts of the frame it is drawn in', async () => {
    frame = document.body.appendChild(document.createElement('iframe'))
    const owner = frame.contentDocument!
    const View = owner.defaultView as unknown as typeof globalThis
    const stub = (perCharacter: number) => (() => ({ font: '', measureText: (value: string) => ({ width: value.length * perCharacter }) })) as unknown as typeof HTMLCanvasElement.prototype.getContext
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(stub(1))
    vi.spyOn(View.HTMLCanvasElement.prototype, 'getContext').mockImplementation(stub(20))
    const container = owner.body.appendChild(owner.createElement('div'))
    mount(place, TABLE, NOTES, FRONTMATTER, container)
    await ready(container)
    const widths = (): number[] => [...(container.querySelector('.base-thead') as HTMLElement).style.gridTemplateColumns.matchAll(/(\d+(?:\.\d+)?)px/g)].map((match) => Number(match[1]))
    await waitFor(() => expect(widths()[0]).toBeGreaterThanOrEqual(16 + 'Alpha'.length * 20))
  })
})

describe.each(PLACES)('column widths (%s)', (place) => {
  it('fits the widest of names that have the same length', async () => {
    const widthOf = (value: string): number => [...value].reduce((sum, character) => sum + (character === 'C' ? 30 : 10), 0)
    const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({ font: '', measureText: (value: string) => ({ width: widthOf(value) }) })) as unknown as typeof HTMLCanvasElement.prototype.getContext)
    try {
      const source = ['views:', '  - type: table', '    name: Plots', '    order: [file.name]', ''].join('\n')
      const { container } = mount(place, source, { 'Plot Alder.md': '# Plot Alder\n', 'Plot Cedar.md': '# Plot Cedar\n' }, { 'Plot Alder.md': { area: 'North' }, 'Plot Cedar.md': { area: 'North' } })
      await waitFor(() => expect(container.querySelectorAll('[data-row-path]').length).toBe(2))
      const widths = (): number[] => [...(container.querySelector('.base-thead') as HTMLElement).style.gridTemplateColumns.matchAll(/(\d+(?:\.\d+)?)px/g)].map((match) => Number(match[1]))
      await waitFor(() => expect(widths()[0]).toBeGreaterThanOrEqual(16 + widthOf('Plot Cedar')))
    } finally { spy.mockRestore() }
  })
})
