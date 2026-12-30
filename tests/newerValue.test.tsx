import * as React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { parse } from 'yaml'
import type { UiMenuItem } from '@valley/plugin-sdk'
import { changeOutside, createMockValleyApi } from './harness'
import BaseEditor from '../src/BaseEditor'
import { register } from '../src/index'

vi.mock('maplibre-gl', () => ({
  addProtocol: vi.fn(),
  Map: class {
    constructor(readonly options: { container: HTMLElement }) {}
    on() { return this }
    once() {}
    getContainer() { return this.options.container }
    getCanvas() { return this.options.container }
    getZoom() { return 4 }
    getCenter() { return { toArray: () => [8, 47] } }
    setCenter() {}
    setZoom() {}
    setMinZoom() {}
    setMaxZoom() {}
    fitBounds() {}
    resize() {}
    remove() {}
  },
  LngLatBounds: class { extend() {} getCenter() { return [8, 47] } },
}))

afterEach(() => { cleanup(); vi.restoreAllMocks() })

type Properties = Record<string, unknown>
const note = (properties: Properties): string => `---\n${Object.entries(properties).map(([key, value]) => `${key}: ${JSON.stringify(value)}\n`).join('')}---\nBody\n`
const table = (options = ''): string => `views:\n  - type: table\n    name: Plants\n    order: [file.name, title, height, kinds]\n${options}`

async function open(source = table(), notes: Record<string, Properties> = { 'Fern.md': { title: 'Older', height: 3, kinds: ['moss'] } }) {
  const entries = (all: Record<string, Properties>) => Object.entries(all).map(([relPath, frontmatter], index) => ({ relPath, title: relPath.replace('.md', ''), kind: 'note' as const, mtimeMs: 1000 + index, frontmatter }))
  const mock = createMockValleyApi({
    files: { 'Plants.base': source, ...Object.fromEntries(Object.entries(notes).map(([path, properties]) => [path, note(properties)])) },
    indexEntries: entries(notes),
  })
  vi.spyOn(mock.api.ui, 'registerCatalogs').mockImplementation((catalogs) => {
    vi.spyOn(mock.api.ui, 't').mockImplementation((key, params) => (catalogs.en[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String((params as Record<string, unknown> | undefined)?.[name] ?? '')))
    return () => {}
  })
  vi.spyOn(mock.api.ui, 'openPopover').mockImplementation((content, _target, options) => new Promise((resolve) => {
    const panel = render(<div role="dialog" aria-label={options?.ariaLabel}>{content({ close })}</div>)
    function close() { queueMicrotask(() => panel.unmount()); resolve() }
  }))
  const menu = vi.spyOn(mock.api.ui, 'openMenu').mockResolvedValue(null)
  register(mock.api)
  const { container } = render(<BaseEditor relPath="Plants.base" />)
  await waitFor(() => expect(container.querySelector('.base-toolbar')).toBeTruthy())
  if (source.includes('type: table')) await waitFor(() => expect(container.querySelector('.base-row')).toBeTruthy())
  return {
    mock, menu, container,
    cell: (property: string, row = 'Fern.md') => container.querySelector<HTMLElement>(`[data-row-path="${row}"] [data-property="note.${property}"]`)!,
    /** Another program changes the notes; the index tells the base. */
    async outside(next: Record<string, Properties>) {
      await act(async () => {
        for (const [path, properties] of Object.entries(next)) await changeOutside(mock, path, note(properties))
        mock.emitState({ indexEntries: entries(next) as never })
      })
    },
    async baseOutside(content: string) {
      await act(async () => {
        await changeOutside(mock, 'Plants.base', content)
        mock.emitRealmChanged({ full: false, changes: [{ relPath: 'Plants.base', kind: 'change' }] } as never)
      })
    },
    properties: async (path = 'Fern.md'): Promise<Properties> => parse(/^---\n([\s\S]*?)\n---/.exec(await mock.api.realm.readFile(path))![1]),
    base: async () => parse(await mock.api.realm.readFile('Plants.base')),
    settle: () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 400)) }),
  }
}
type Opened = Awaited<ReturnType<typeof open>>

async function edit(cell: () => HTMLElement): Promise<HTMLInputElement> {
  act(() => cell().focus())
  fireEvent.keyDown(cell(), { key: 'Enter' })
  return waitFor(() => { const input = cell().querySelector('input'); expect(input).toBeTruthy(); return input! })
}

describe('a note changed on disk under an open cell', () => {
  it.each([['title', 'Newer'], ['height', 8]])('keeps the newer %s when the cell was opened and not touched', async (property, newer) => {
    const view = await open()
    const input = await edit(() => view.cell(property))
    await view.outside({ 'Fern.md': { title: 'Older', height: 3, kinds: ['moss'], [property]: newer } })
    fireEvent.blur(input)
    await view.settle()
    expect((await view.properties())[property]).toBe(newer)
    expect(view.mock.undoActions).toHaveLength(0)
  })

  it.each([['title', 'Typed', 'Newer', 'Typed'], ['height', '5', 8, 5], ['height', '', 8, null]])('refuses %s typed as "%s" over a newer value, keeps it in the cell and saves it when the cell is opened again', async (property, typed, newer, saved) => {
    const view = await open()
    const after = { title: 'Older', height: 3, kinds: ['moss'], [property]: newer }
    fireEvent.change(await edit(() => view.cell(property)), { target: { value: typed } })
    await view.outside({ 'Fern.md': after })
    fireEvent.blur(view.cell(property).querySelector('input')!)
    await view.settle()
    expect(await view.properties()).toEqual(after)
    expect(view.mock.undoActions).toHaveLength(0)
    expect(view.cell(property).textContent).toBe(typed)
    expect(view.cell(property).querySelector('[data-invalid]')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain(`Not saved: “${typed}”. ${property} changed in the note`)
    const again = await edit(() => view.cell(property))
    expect(again.value).toBe(typed)
    fireEvent.blur(again)
    await waitFor(async () => expect(await view.properties()).toEqual({ ...after, [property]: saved }))
    await waitFor(() => expect(view.cell(property).textContent).toBe(typed))
    expect(view.cell(property).querySelector('[data-invalid]')).toBeNull()
  })

  it('drops refused text with Escape and shows the newer value', async () => {
    const view = await open()
    fireEvent.change(await edit(() => view.cell('title')), { target: { value: 'Typed' } })
    await view.outside({ 'Fern.md': { title: 'Newer', height: 3, kinds: ['moss'] } })
    fireEvent.blur(view.cell('title').querySelector('input')!)
    await view.settle()
    fireEvent.keyDown(await edit(() => view.cell('title')), { key: 'Escape' })
    await waitFor(() => expect(view.cell('title').textContent).toBe('Newer'))
    expect((await view.properties()).title).toBe('Newer')
  })

  it('saves a second edit begun before the row shows the first', async () => {
    const view = await open()
    const first = await edit(() => view.cell('title'))
    fireEvent.change(first, { target: { value: 'First' } })
    fireEvent.blur(first)
    fireEvent.change(await edit(() => view.cell('title')), { target: { value: 'Second' } })
    await waitFor(async () => expect((await view.properties()).title).toBe('First'))
    await view.settle()
    fireEvent.blur(view.cell('title').querySelector('input')!)
    await waitFor(async () => expect((await view.properties()).title).toBe('Second'))
    expect(screen.queryByRole('status')?.textContent ?? '').not.toContain('Not saved')
  })

  it('refuses typed text over a newer value on a card too', async () => {
    const view = await open(table().replace('type: table', 'type: cards'))
    const value = () => [...view.container.querySelectorAll<HTMLElement>('.base-card-property')].find((node) => node.querySelector('.base-card-label')?.textContent === 'title')!.querySelector<HTMLElement>('.base-card-value')!
    fireEvent.click(value())
    const input = await waitFor(() => { const found = value().querySelector('input'); expect(found).toBeTruthy(); return found! })
    fireEvent.change(input, { target: { value: 'Typed' } })
    await view.outside({ 'Fern.md': { title: 'Newer', height: 3, kinds: ['moss'] } })
    fireEvent.blur(value().querySelector('input')!)
    await view.settle()
    expect((await view.properties()).title).toBe('Newer')
    expect(value().textContent).toBe('Typed')
    expect(screen.getByRole('status').textContent).toContain('Not saved: “Typed”')
  })

  it('adds a typed list entry to the newer list', async () => {
    const view = await open()
    const input = await edit(() => view.cell('kinds'))
    fireEvent.change(input, { target: { value: 'fern' } })
    await view.outside({ 'Fern.md': { title: 'Older', height: 3, kinds: ['moss', 'oak'] } })
    fireEvent.blur(input)
    await waitFor(async () => expect((await view.properties()).kinds).toEqual(['moss', 'oak', 'fern']))
  })

  it.each([['title', 'Typed', 'Typed'], ['kinds', 'fern', ['moss', 'fern']]])('keeps what was typed into %s when its row leaves the view', async (property, typed, expected) => {
    const view = await open(table('    filters: height < 5\n'), { 'Fern.md': { title: 'Older', height: 3, kinds: ['moss'] }, 'Oak.md': { title: 'Oak', height: 1, kinds: [] } })
    const input = await edit(() => view.cell(property))
    fireEvent.change(input, { target: { value: typed } })
    await view.outside({ 'Fern.md': { title: 'Older', height: 9, kinds: ['moss'] }, 'Oak.md': { title: 'Oak', height: 1, kinds: [] } })
    await waitFor(() => expect(view.cell(property)).toBeNull())
    await view.settle()
    expect(await view.properties()).toEqual({ title: 'Older', height: 9, kinds: ['moss'], [property]: expected })
  })

  it('writes nothing for an untouched or cancelled cell whose row leaves the view', async () => {
    const view = await open(table('    filters: height < 5\n'), { 'Fern.md': { title: 'Older', height: 3 }, 'Oak.md': { title: 'Oak', height: 1 } })
    await edit(() => view.cell('title'))
    await view.outside({ 'Fern.md': { title: 'Newer', height: 9 }, 'Oak.md': { title: 'Oak', height: 1 } })
    await waitFor(() => expect(view.cell('title')).toBeNull())
    await view.settle()
    expect(await view.properties()).toEqual({ title: 'Newer', height: 9 })
  })
})

describe('a base changed on disk under an open menu', () => {
  const button = (view: Opened, name: string) => within(view.container.querySelector<HTMLElement>('.base-toolbar')!).getByRole('button', { name })
  const settings = async (view: Opened): Promise<HTMLElement> => {
    fireEvent.click(button(view, 'Plants'))
    const panel = await screen.findByRole('dialog')
    fireEvent.click(within(panel).getAllByRole('button', { name: 'Configure view' })[0])
    return panel
  }
  const header = async (view: Opened, label: string, item: string): Promise<HTMLElement> => {
    fireEvent.contextMenu([...view.container.querySelectorAll<HTMLElement>('.base-th')].find((node) => node.textContent?.includes(label))!)
    await waitFor(() => expect(view.menu).toHaveBeenCalled())
    act(() => { void (view.menu.mock.calls.at(-1)![0] as UiMenuItem[]).find(({ id }) => id === item)!.onSelect!({ newTab: false }) })
    return screen.findByRole('dialog')
  }
  const list = (separator: string, name = 'Plants'): string => `views:\n  - type: list\n    name: ${name}\n    order: [file.name, title]\n    separator: "${separator}"\n`
  const map = (center: string): string => `views:\n  - type: map\n    name: Plants\n    center: "${center}"\n`
  const formula = (text: string, title: string): string => `formulas:\n  shout: ${text}\nproperties:\n  formula.shout:\n    displayName: ${title}\nviews:\n  - type: table\n    name: Plants\n    order: [file.name, formula.shout]\n`

  const cases: Array<[string, string, string, (view: Opened) => Promise<HTMLElement>, () => HTMLElement, string]> = [
    ['view name', table(), table().replace('name: Plants', 'name: Trees'), settings, () => screen.getByRole('textbox', { name: 'View name' }), 'Shrubs'],
    ['limit', table('    limit: 5\n'), table('    limit: 9\n'), async (view) => { fireEvent.click(button(view, '1 result')); return screen.findByRole('dialog') }, () => screen.getByRole('spinbutton', { name: 'Limit number of results' }), '7'],
    ['separator', list(' / '), list(' - '), settings, () => screen.getByRole('textbox', { name: 'Property separator' }), ' + '],
    ['map center', map('48.8, 2.2'), map('47.4, 8.5'), settings, () => screen.getByRole('textbox', { name: 'Center coordinates' }), '46.9, 7.4'],
    ['display name', formula('title', 'Loud'), formula('title', 'Louder'), (view) => header(view, 'Loud', 'edit-formula'), () => screen.getByRole('textbox', { name: 'Display name' }), 'Loudest'],
    ['formula', formula('title', 'Loud'), formula('title + "!"', 'Loud'), (view) => header(view, 'Loud', 'edit-formula'), () => screen.getByRole('combobox', { name: 'Formula' }), 'title + "?"'],
  ]
  it.each(cases)('keeps the newer %s when the field was only visited, and still saves what is typed', async (_name, older, newer, openMenu, field, typed) => {
    const view = await open(older)
    await openMenu(view)
    const input = field() as HTMLInputElement, before = input.value
    act(() => input.focus())
    await view.baseOutside(newer)
    fireEvent.blur(input)
    await view.settle()
    expect(await view.base()).toEqual(parse(newer))
    await waitFor(() => expect((field() as HTMLInputElement).value).not.toBe(before))
    act(() => field().focus())
    fireEvent.change(field(), { target: { value: typed } })
    fireEvent.blur(field())
    await view.settle()
    expect(JSON.stringify(await view.base())).toContain(JSON.stringify(typed).replace(/^"|"$/g, ''))
  })

  it('changes the newer sort rules, not the ones the menu opened with', async () => {
    const rule = (property: string) => ({ property, direction: 'ASC' })
    const sorted = (...properties: string[]): string => table(`    sort:\n${properties.map((property) => `      - property: ${property}\n        direction: ASC\n`).join('')}`)
    const view = await open(sorted('title', 'height'))
    fireEvent.click(button(view, 'Sort'))
    const panel = await screen.findByRole('dialog')
    await view.baseOutside(sorted('title', 'height', 'kinds'))
    await view.settle()
    fireEvent.click(within(panel).getAllByRole('button', { name: 'Remove' })[0])
    await view.settle()
    expect((await view.base()).views[0].sort).toEqual([rule('height'), rule('kinds')])
  })

  it('saves a cleared limit and a name with an error only once it is right', async () => {
    const view = await open(table('    limit: 5\n'))
    fireEvent.click(button(view, '1 result'))
    const limit = await screen.findByRole('spinbutton', { name: 'Limit number of results' }) as HTMLInputElement
    fireEvent.change(limit, { target: { value: '' } })
    fireEvent.blur(limit)
    await waitFor(async () => expect((await view.base()).views[0]).not.toHaveProperty('limit'))
    fireEvent.click(button(view, '1 result'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await settings(view)
    const name = screen.getByRole('textbox', { name: 'View name' })
    fireEvent.change(name, { target: { value: ' ' } })
    fireEvent.blur(name)
    fireEvent.change(name, { target: { value: 'Trees' } })
    fireEvent.blur(name)
    await waitFor(async () => expect((await view.base()).views.map((entry: { name: string }) => entry.name)).toEqual(['Trees']))
  })
})
