import * as React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMockValleyApi } from '@valley/plugin-testkit'
import { parse } from 'yaml'
import BaseEditor from '../src/BaseEditor'
import { register } from '../src/index'
import { cellText, evaluateBase } from '../src/engine/document'
import { changeBase } from '../src/files'
import css from '../src/styles'

type Place = 'standalone' | 'embed' | 'code block'
const PLACES: Place[] = ['standalone', 'embed', 'code block']

const TABLE = [
  'views:',
  '  - type: table',
  '    name: Plants',
  '    order: [file.name, habitat, abundance]',
  '',
].join('\n')

const NOTES: Record<string, Record<string, unknown>> = {
  'Asphodel.md': { habitat: 'bog', abundance: 3 },
  'Heather.md': { habitat: 'heath', abundance: 12 },
}

function noteFile(frontmatter: Record<string, unknown>): string {
  return `---\n${Object.entries(frontmatter).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join('\n')}\n---\n# Body\n`
}

function mount(place: Place, source = TABLE, notes = NOTES, extra: Record<string, Record<string, unknown>> = {}, { olderHost = false, propertyTypes }: { olderHost?: boolean; propertyTypes?: Record<string, string> } = {}) {
  const files: Record<string, string> = Object.fromEntries(Object.entries(notes).map(([path, frontmatter]) => [path, noteFile(frontmatter)]))
  if (place === 'code block') files['Note.md'] = `# Plan\n\n\`\`\`base\n${source}\`\`\`\n\nAfter äöü\n`
  else files['Plants.base'] = source
  if (place === 'embed') files['Note.md'] = '# Plan\n\n![[Plants.base]]\n'
  const mock = createMockValleyApi({
    manifest: { id: 'bases' },
    files,
    indexEntries: Object.entries(notes).map(([relPath, frontmatter], index) => ({ relPath, title: relPath.replace(/\.md$/, ''), kind: 'note' as const, mtimeMs: 1000 + index, frontmatter, ...extra[relPath] })),
  })
  vi.spyOn(mock.api.ui, 'registerCatalogs').mockImplementation((catalogs) => {
    vi.spyOn(mock.api.ui, 't').mockImplementation((key, params) => (catalogs.en[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String((params as Record<string, unknown> | undefined)?.[name] ?? '')))
    return () => {}
  })
  vi.spyOn(mock.api.ui, 'openPopover').mockImplementation((content, _target, options) => new Promise((resolve) => {
    const panel = render(<div role="dialog" aria-label={options?.ariaLabel}>{content({ close })}</div>)
    function close() { queueMicrotask(() => panel.unmount()); resolve() }
  }))
  const menu = vi.spyOn(mock.api.ui, 'openMenu').mockResolvedValue(null as never)
  if (olderHost) Reflect.deleteProperty(mock.api.workspace, 'insertMarkdown')
  if (propertyTypes) void mock.api.data.files.writeTextGuarded('property-types.json', JSON.stringify({ version: 1, types: propertyTypes }), null)
  register(mock.api)
  const element = place === 'standalone'
    ? <BaseEditor relPath="Plants.base" />
    : place === 'embed'
      ? <BaseEditor relPath="Plants.base" thisPath="Note.md" embedded />
      : <BaseEditor editableSource relPath="Note.md" thisPath="Note.md" source={source} />
  const sourcePath = place === 'code block' ? 'Note.md' : 'Plants.base'
  const savedBase = async () => {
    const content = await mock.api.realm.readFile(sourcePath)
    return parse(place === 'code block' ? /```base\n([\s\S]*?)```/.exec(content)![1] : content)
  }
  const pick = (label: string) => {
    const items = menu.mock.calls.at(-1)![0] as Array<{ label: string; onSelect: () => void }>
    const item = items.find((entry) => entry.label === label)
    if (!item) throw new Error(`No menu item ${label} in ${items.map((entry) => entry.label).join(", ")}`)
    act(() => { item.onSelect() })
  }
  return { mock, menu, savedBase, pick, ...render(element) }
}

const toolbar = (container: HTMLElement): HTMLElement => container.querySelector('.base-toolbar') as HTMLElement
const toolbarButton = (container: HTMLElement, name: string): HTMLElement => within(toolbar(container)).getByRole('button', { name })
const dialog = (name: string): HTMLElement => screen.getAllByRole('dialog').find((node) => node.getAttribute('aria-label') === name)!

describe.each(PLACES)('Group toolbar button (%s)', (place) => {
  const grouped = TABLE.replace('    order:', '    groupBy:\n      property: habitat\n      direction: ASC\n    order:')

  it('sits between Sort and Filter and only Group is highlighted when only grouping is set', async () => {
    const { container } = mount(place, grouped)
    await waitFor(() => expect(toolbar(container)).toBeTruthy())
    const labels = [...toolbar(container).querySelectorAll('button')].map((button) => button.getAttribute('aria-label'))
    expect(labels.slice(2)).toEqual(['Sort', 'Group', 'Filter', 'Properties', 'Search', 'New'])
    expect(toolbarButton(container, 'Group').classList.contains('is-active')).toBe(true)
    expect(toolbarButton(container, 'Sort').classList.contains('is-active')).toBe(false)
    expect(toolbarButton(container, 'Filter').classList.contains('is-active')).toBe(false)
  })

  it('highlights Sort only when sort rules exist and Filter only when filtered', async () => {
    const { container } = mount(place, TABLE.replace('    order:', '    sort:\n      - property: abundance\n        direction: DESC\n    filters: abundance > 1\n    order:'))
    await waitFor(() => expect(toolbar(container)).toBeTruthy())
    expect(toolbarButton(container, 'Sort').classList.contains('is-active')).toBe(true)
    expect(toolbarButton(container, 'Filter').classList.contains('is-active')).toBe(true)
    expect(toolbarButton(container, 'Group').classList.contains('is-active')).toBe(false)
  })

  it('opens its own Group popover and leaves grouping out of the Sort menu', async () => {
    const { container } = mount(place, grouped)
    await waitFor(() => expect(toolbar(container)).toBeTruthy())
    fireEvent.click(toolbarButton(container, 'Sort'))
    const sort = await waitFor(() => dialog('Sort'))
    expect(within(sort).queryByText('Group by')).toBeNull()
    expect(within(sort).getByText('Sort by')).toBeTruthy()
    fireEvent.click(toolbarButton(container, 'Group'))
    const group = await waitFor(() => dialog('Group'))
    expect(group.querySelector('.base-group-menu')).toBeTruthy()
    expect(within(group).getByText('Group by')).toBeTruthy()
    expect(within(group).getByRole('button', { name: 'Group by' }).textContent).toContain('habitat')
    expect(within(group).getByRole('button', { name: 'Direction' }).textContent).toContain('A → Z')
  })

  it('picks a property from the empty state, changes direction and removes grouping with the same YAML keys', async () => {
    const { container, savedBase, pick } = mount(place)
    await waitFor(() => expect(toolbar(container)).toBeTruthy())
    fireEvent.click(toolbarButton(container, 'Group'))
    const group = await waitFor(() => dialog('Group'))
    expect(within(group).getByRole('button', { name: 'Group by' }).textContent).toContain('Property')
    expect((within(group).getByRole('button', { name: 'Remove grouping' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(within(group).getByRole('button', { name: 'Group by' }))
    pick('habitat')
    await waitFor(async () => expect((await savedBase()).views[0].groupBy).toEqual({ property: 'habitat', direction: 'ASC' }))
    await waitFor(() => expect(toolbarButton(container, 'Group').classList.contains('is-active')).toBe(true))
    fireEvent.click(within(dialog('Group')).getByRole('button', { name: 'Direction' }))
    pick('Z → A')
    await waitFor(async () => expect((await savedBase()).views[0].groupBy).toEqual({ property: 'habitat', direction: 'DESC' }))
    fireEvent.click(within(dialog('Group')).getByRole('button', { name: 'Remove grouping' }))
    await waitFor(async () => expect((await savedBase()).views[0].groupBy).toBeUndefined())
    await waitFor(() => expect(toolbarButton(container, 'Group').classList.contains('is-active')).toBe(false))
  })
})

describe('Filter errors in the evaluation', () => {
  const entries = [{ relPath: 'A.md', title: 'A', kind: 'note' as const, mtimeMs: 1, frontmatter: { price: 3 } }]
  const evaluate = (filters: string, root = '') => evaluateBase(`${root}views:\n  - type: table\n    name: T\n    filters: ${JSON.stringify(filters)}\n`, 'T.base', entries).views[0]

  it('carries the first failing expression and its message, and the failing rows do not match', () => {
    expect(evaluate('nope(1)')).toMatchObject({ rows: [], filterError: { expression: 'nope(1)', message: 'Cannot find function "nope"' } })
    expect(evaluate('price >')).toMatchObject({ rows: [], filterError: { expression: 'price >', message: 'Unexpected end of expression' } })
    expect(evaluate('price.round("x") > 1').filterError?.message).toContain('Type error in "round"')
  })

  it('reports nothing for a filter that evaluates, and reports a failing base filter on every view', () => {
    expect(evaluate('price > 1')).toMatchObject({ filterError: undefined })
    expect(evaluate('price > 1').rows).toHaveLength(1)
    expect(evaluate('price > 1', 'filters: "nope()"\n')).toMatchObject({ rows: [], filterError: { expression: 'nope()' } })
  })
})

describe.each(PLACES)('Filter error state (%s)', (place) => {
  it('turns the Filter button into an error state that names the error', async () => {
    const { container } = mount(place, TABLE.replace('    order:', '    filters: abundance >\n    order:'))
    await waitFor(() => expect(toolbar(container)).toBeTruthy())
    const filter = toolbarButton(container, 'Filter')
    expect(filter.classList.contains('is-danger')).toBe(true)
    expect(filter.getAttribute('title')).toBe('The filter abundance > cannot be evaluated: Unexpected end of expression')
    expect(within(toolbar(container)).getByText('0 results')).toBeTruthy()
  })

  it('keeps the plain state for a working filter', async () => {
    const { container } = mount(place, TABLE.replace('    order:', '    filters: abundance > 5\n    order:'))
    await waitFor(() => expect(toolbar(container)).toBeTruthy())
    const filter = toolbarButton(container, 'Filter')
    expect(filter.classList.contains('is-danger')).toBe(false)
    expect(filter.getAttribute('title')).toBeNull()
    expect(within(toolbar(container)).getByText('1 result')).toBeTruthy()
  })
})

describe.each(PLACES)('Timestamps in text columns (%s)', (place) => {
  const notes = {
    'Yarrow.md': { common: 'Common Yarrow', recorded: '2026-05-14T08:30:00' },
    'Bergamot.md': { common: 'Wild Bergamot', recorded: '2026-06-02 17:05' },
    'Sorrel.md': { common: 'mail@example.com', recorded: 'seen 2026-06-03' },
  }
  const source = 'views:\n  - type: table\n    name: All\n    order: [file.name, common, recorded]\n'

  it('renders an ISO date and time in a text property as plain text', async () => {
    const { container } = mount(place, source, notes)
    await waitFor(() => expect(container.querySelectorAll('tbody tr, .base-row').length).toBeGreaterThan(0))
    const cell = await waitFor(() => screen.getByText('2026-05-14T08:30:00'))
    expect(cell.closest('.base-link, [role="link"]')).toBeNull()
    expect(screen.getByText('2026-06-02 17:05').closest('.base-link, [role="link"]')).toBeNull()
    expect(screen.getByText('seen 2026-06-03').querySelector('[role="link"]')).toBeNull()
    expect(screen.getByText('mail@example.com').getAttribute('role')).toBe('link')
  })
})

describe('Column types with mixed values', () => {
  const entries = (values: unknown[]) => values.map((value, index) => ({ relPath: `N${index}.md`, title: `N${index}`, kind: 'note' as const, mtimeMs: 1, frontmatter: { value } }))
  const column = (values: unknown[]) => evaluateBase('views:\n  - type: table\n    name: T\n    order: [file.name, value]\n', 'T.base', entries(values)).views[0].columns[1]

  it('types a column that mixes numbers and text as text', () => {
    expect(column([12, '12', 'twelve'])).toMatchObject({ widget: 'text', icon: 'text' })
    expect(column([42, 'forty-two', [4, 2], 4.2])).toMatchObject({ widget: 'text', icon: 'text' })
  })

  it('keeps number for numbers only and the first type for other mixes', () => {
    expect(column([12, 3.75, null, ''])).toMatchObject({ widget: 'number', icon: 'binary' })
    expect(column(['2026-04-01', 'April 2026', 20260401])).toMatchObject({ widget: 'date' })
    expect(column([true, 'yes', 1])).toMatchObject({ widget: 'checkbox' })
  })
})

describe.each(PLACES)('Mixed column header (%s)', (place) => {
  it('shows the text type icon, renders an empty cell as text and keeps each value in its own form', async () => {
    const notes = { 'A.md': { measure: 12 }, 'B.md': { measure: 'twelve' }, 'C.md': { other: 1 } }
    const { container } = mount(place, 'views:\n  - type: table\n    name: T\n    order: [file.name, measure]\n', notes)
    const header = await waitFor(() => {
      const node = [...container.querySelectorAll('.base-th')].find((th) => th.textContent?.includes('measure'))
      if (!node) throw new Error('no header')
      return node
    })
    expect(header.querySelector('.base-table-header-icon')!.getAttribute('data-property-type')).toBe('text')
    const typeIn = (path: string) => container.querySelector(`.base-row[data-row-path="${path}"] .base-table-cell[data-property-type]`)!.getAttribute('data-property-type')
    expect(typeIn('C.md')).toBe('text')
    expect(typeIn('B.md')).toBe('text')
    expect(typeIn('A.md')).toBe('number')
  })
})

describe.each(PLACES)('Values that do not fit the property type (%s)', (place) => {
  const notes = { 'A.md': { label: 'forty-two' }, 'B.md': { label: [4, 2] }, 'C.md': { label: 42 }, 'D.md': { label: { nested: true } } }
  const view = (type: string) => `views:\n  - type: ${type}\n    name: T\n    order: [file.name, label]\n`

  it('marks a list or object in a text column with the warning style in tables', async () => {
    const { container } = mount(place, view('table'), notes)
    const cell = (path: string) => container.querySelector(`.base-row[data-row-path="${path}"] .base-td[data-property="note.label"] .base-table-cell`)!
    await waitFor(() => expect(cell('B.md')).toBeTruthy())
    expect(cell('B.md').classList.contains('base-type-mismatch')).toBe(true)
    expect(cell('B.md').getAttribute('title')).toBe('This value does not match the property type')
    expect(cell('D.md').classList.contains('base-type-mismatch')).toBe(true)
    expect(cell('A.md').classList.contains('base-type-mismatch')).toBe(false)
    expect(cell('C.md').classList.contains('base-type-mismatch')).toBe(false)
    expect(cell('C.md').getAttribute('title')).toBeNull()
  })

  it('marks the same values in cards and lists', async () => {
    const cards = mount(place, view('cards'), notes)
    await waitFor(() => expect(cards.container.querySelectorAll('.base-card-value.base-type-mismatch')).toHaveLength(2))
    cards.unmount()
    const list = mount(place, view('list'), notes)
    await waitFor(() => expect(list.container.querySelectorAll('.base-type-mismatch')).toHaveLength(2))
  })
})

describe('Warning colour for mismatched values', () => {
  it('uses the shared warning token, never a fixed colour', async () => {
    const { default: css } = await import('../src/styles')
    const rule = css.split('\n').find((line) => line.startsWith('.base-type-mismatch'))!
    expect(rule).toContain('var(--warning-color')
    expect(rule).not.toMatch(/#[0-9a-f]{3,6}|rgb\(/i)
  })
})

describe.each(PLACES)('Unknown view type (%s)', (place) => {
  it('shows the banner and still counts the results', async () => {
    const { container } = mount(place, 'views:\n  - type: gallery\n    name: Shelf\n    order: [file.name]\n')
    await waitFor(() => expect(toolbar(container)).toBeTruthy())
    expect(within(toolbar(container)).getByText('2 results')).toBeTruthy()
    expect(within(container).getByRole('alert').textContent).toContain('gallery')
  })
})

describe('Implicit default view', () => {
  it('is a table named View for a base without views or an empty file', () => {
    expect(evaluateBase('', 'Empty.base', []).views.map((view) => [view.type, view.name])).toEqual([['table', 'View']])
    expect(evaluateBase('filters: price > 1\n', 'Plain.base', []).views.map((view) => view.name)).toEqual(['View'])
  })

  it('writes the view as View the first time it changes, keeping the rest of the file', () => {
    const sort = { sort: [{ property: 'file.name', direction: 'DESC' }] }
    expect(parse(changeBase('', 0, sort))).toEqual({ views: [{ type: 'table', name: 'View', ...sort }] })
    expect(changeBase('# keep\nfilters: price > 1\n', 0, sort)).toMatch(/^# keep\nfilters: price > 1\nviews:\n {2}- type: table\n {4}name: View\n/)
    expect(parse(changeBase('null\n', 0, sort))).toEqual({ views: [{ type: 'table', name: 'View', ...sort }] })
    expect(parse(changeBase('views: []\n', 0, sort)).views).toEqual([{ type: 'table', name: 'View', ...sort }])
    expect(parse(changeBase('', null, { filters: 'price > 1' }))).toEqual({ filters: 'price > 1' })
  })
})

describe.each(PLACES)('Base without views (%s)', (place) => {
  it('shows View in the toolbar and saves a header sort into a view named View', async () => {
    const { container, savedBase } = mount(place, 'filters: abundance > 0\n')
    await waitFor(() => expect(toolbar(container)).toBeTruthy())
    expect(toolbarButton(container, 'View')).toBeTruthy()
    const header = [...container.querySelectorAll('.base-th')].find((th) => th.textContent?.includes('name')) as HTMLElement
    fireEvent.click(header)
    await waitFor(async () => expect((await savedBase()).views).toEqual([{ type: 'table', name: 'View', sort: [{ property: 'file.name', direction: 'ASC' }] }]))
    expect((await savedBase()).filters).toBe('abundance > 0')
  })
})

describe.each(PLACES)('Automatic column width (%s)', (place) => {
  const widths = (container: HTMLElement): number[] => [...(container.querySelector('.base-thead') as HTMLElement).style.gridTemplateColumns.matchAll(/(\d+(?:\.\d+)?)px/g)].map((match) => Number(match[1]))
  const labelEnd = (label: string) => 8 + 14 + 4 + label.length * 7

  it('leaves room for the sort arrow so a sorted header is not cut off', async () => {
    const sorted = TABLE.replace('    order:', '    sort:\n      - property: abundance\n        direction: DESC\n    order:')
    const plain = mount(place)
    await waitFor(() => expect(plain.container.querySelector('.base-thead')).toBeTruthy())
    const before = widths(plain.container)
    plain.unmount()
    const { container } = mount(place, sorted)
    await waitFor(() => expect(container.querySelector('.base-th[data-sort="DESC"]')).toBeTruthy())
    const after = widths(container)
    expect(after[2] - 24).toBeGreaterThanOrEqual(labelEnd('abundance'))
    expect(after[2] - before[2]).toBe(24)
    expect(after.slice(0, 2)).toEqual(before.slice(0, 2))
  })
})

describe.each(PLACES)('Column width after the interface font loads (%s)', (place) => {
  const widths = (container: HTMLElement): number[] => [...(container.querySelector('.base-thead') as HTMLElement).style.gridTemplateColumns.matchAll(/(\d+(?:\.\d+)?)px/g)].map((match) => Number(match[1]))

  it('measures the columns again once the frame has loaded its fonts, so a wider font does not cut the values', async () => {
    let perCharacter = 6
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({ font: '', measureText: (value: string) => ({ width: value.length * perCharacter }) })) as unknown as typeof HTMLCanvasElement.prototype.getContext)
    const fonts = Object.assign(new EventTarget(), { ready: new Promise<void>(() => {}) })
    Object.defineProperty(document, 'fonts', { configurable: true, value: fonts })
    try {
      const { container } = mount(place)
      await waitFor(() => expect(container.querySelector('.base-row')).toBeTruthy())
      const before = widths(container)
      perCharacter = 8
      act(() => { fonts.dispatchEvent(new Event('loadingdone')) })
      await waitFor(() => expect(widths(container)[0]).toBeGreaterThan(before[0]))
      expect(widths(container).every((width, index) => width >= before[index])).toBe(true)
    } finally {
      Reflect.deleteProperty(document, 'fonts')
    }
  })
})

describe.each(PLACES)('Properties menu lists the base\'s own properties (%s)', (place) => {
  const SCOPED = ['filters:', '  and:', '    - habitat != null', 'views:', '  - type: table', '    name: Plants', '    order: [file.name, habitat]', ''].join('\n')
  const notes = { 'Asphodel.md': { habitat: 'bog', abundance: 3 }, 'Heather.md': { habitat: 'heath', bloom: 'august' }, 'Invoice.md': { amount: 40, due: '2026-12-20' } }
  const rows = (): string[] => [...document.querySelectorAll('.base-property-row')].map((row) => row.querySelector('.base-property-name, .base-menu-label')?.textContent ?? row.textContent ?? '')

  it('leaves out note properties no note of the base sets, and finds them by search', async () => {
    mount(place, SCOPED, notes)
    await waitFor(() => expect(document.querySelectorAll('.base-row')).toHaveLength(2))
    fireEvent.click(await screen.findByRole('button', { name: 'Properties' }))
    await waitFor(() => expect(document.querySelector('.base-properties-list')).toBeTruthy())
    const listed = rows().join('|')
    for (const name of ['habitat', 'abundance', 'bloom', 'tags']) expect(listed).toContain(name)
    expect(listed).not.toContain('amount')
    expect(listed).not.toContain('due')
    fireEvent.change(screen.getByRole('textbox', { name: /Find or create/i }), { target: { value: 'amo' } })
    await waitFor(() => expect(rows().join('|')).toContain('amount'))
  })
})

describe.each(PLACES)('Empty values on cards (%s)', (place) => {
  const source = (type: string) => ['views:', `  - type: ${type}`, '    name: Plants', ...(type === 'kanban' ? ['    groupBy:', '      property: habitat', '      direction: ASC'] : []), '    order: [file.name, habitat, notes, tags, abundance]', ''].join('\n')
  const notes = { 'Asphodel.md': { habitat: 'bog', notes: '', tags: [], abundance: 3 }, 'Heather.md': { habitat: 'heath', notes: 'dry', tags: ['moor'] } }

  it.each(['cards', 'kanban'])('shows a muted dash for an empty text, an empty list and a missing value in %s', async (type) => {
    const { container } = mount(place, source(type), notes)
    await waitFor(() => expect(container.querySelectorAll('.base-card')).toHaveLength(2))
    const cards = [...container.querySelectorAll<HTMLElement>('.base-card')]
    const asphodel = cards.find((card) => card.textContent?.includes('Asphodel'))!
    const heather = cards.find((card) => card.textContent?.includes('Heather'))!
    const empties = (card: HTMLElement) => [...card.querySelectorAll('.base-card-value')].map((node) => Boolean(node.querySelector('.base-card-empty')))
    expect(empties(asphodel).filter(Boolean).length).toBe(2)
    expect(empties(heather).filter(Boolean).length).toBe(1)
    expect(asphodel.querySelector('.base-card-empty')?.textContent).toBe('—')
  })
})

describe.each(PLACES)('File times without seconds (%s)', (place) => {
  it('shows created and modified time as day and hours:minutes, like every other date and time cell', async () => {
    const source = ['views:', '  - type: table', '    name: Plants', '    order: [file.name, file.ctime, file.mtime]', ''].join('\n')
    const ctime = new Date(2026, 11, 1, 9, 30, 41).getTime()
    const mtime = new Date(2026, 11, 2, 14, 5, 7).getTime()
    const { container } = mount(place, source, { 'Asphodel.md': { habitat: 'bog' } }, { 'Asphodel.md': { ctimeMs: ctime, mtimeMs: mtime } })
    await waitFor(() => expect(container.querySelectorAll('.base-value-date')).toHaveLength(2))
    expect([...container.querySelectorAll('.base-value-date')].map((node) => node.textContent)).toEqual(['01-12-2026 09:30', '02-12-2026 14:05'])
  })
})

describe.each(PLACES)('Property type from the column header (%s)', (place) => {
  const source = 'views:\n  - type: table\n    name: T\n    order: [file.name, measure]\n'
  const notes = { 'A.md': { measure: '12' }, 'B.md': { measure: 'twelve' }, 'C.md': { other: 1 } }
  const headerOf = (container: HTMLElement) => [...container.querySelectorAll<HTMLElement>('.base-th')].find((th) => th.textContent?.includes('measure'))!
  type Item = { id?: string; checked?: boolean; submenu?: Item[]; onSelect?: (context: { newTab: boolean }) => unknown }

  it('stores the chosen type in the plugin data folder and types the column, its empty cells and its icon by it', async () => {
    const { container, mock, menu } = mount(place, source, notes)
    await waitFor(() => expect(headerOf(container).querySelector('.base-table-header-icon')!.getAttribute('data-property-type')).toBe('text'))
    fireEvent.contextMenu(headerOf(container), { clientX: 40, clientY: 20 })
    const typeMenu = (menu.mock.calls.at(-1)![0] as Item[]).find((item) => item.id === 'property-type')!
    expect(typeMenu.submenu!.find((item) => item.id === 'type-auto')!.checked).toBe(true)
    await act(async () => { await typeMenu.submenu!.find((item) => item.id === 'type-number')!.onSelect!({ newTab: false }) })
    await waitFor(async () => expect(JSON.parse((await mock.api.data.files.readText('property-types.json'))!)).toEqual({ version: 1, types: { measure: 'number' } }))
    await waitFor(() => expect(headerOf(container).querySelector('.base-table-header-icon')!.getAttribute('data-property-type')).toBe('number'))
    const typeIn = (path: string) => container.querySelector(`.base-row[data-row-path="${path}"] .base-table-cell[data-property-type]`)!.getAttribute('data-property-type')
    expect(typeIn('C.md')).toBe('number')
    expect(typeIn('B.md')).toBe('text')
    fireEvent.contextMenu(headerOf(container), { clientX: 40, clientY: 20 })
    const again = (menu.mock.calls.at(-1)![0] as Item[]).find((item) => item.id === 'property-type')!
    expect(again.submenu!.find((item) => item.id === 'type-number')!.checked).toBe(true)
    await act(async () => { await again.submenu!.find((item) => item.id === 'type-auto')!.onSelect!({ newTab: false }) })
    await waitFor(async () => expect(JSON.parse((await mock.api.data.files.readText('property-types.json'))!)).toEqual({ version: 1, types: {} }))
    await waitFor(() => expect(headerOf(container).querySelector('.base-table-header-icon')!.getAttribute('data-property-type')).toBe('text'))
  })

  it('reads types saved earlier and offers no type menu for file properties', async () => {
    const { container, menu } = mount(place, 'views:\n  - type: table\n    name: T\n    order: [file.name, measure]\n', notes, {}, { propertyTypes: { Measure: 'date' } })
    await waitFor(() => expect(headerOf(container).querySelector('.base-table-header-icon')!.getAttribute('data-property-type')).toBe('date'))
    fireEvent.contextMenu(headerOf(container), { clientX: 40, clientY: 20 })
    expect((menu.mock.calls.at(-1)![0] as Item[]).find((item) => item.id === 'property-type')!.submenu!.find((item) => item.id === 'type-date')!.checked).toBe(true)
    const name = container.querySelector<HTMLElement>('.base-th')!
    expect(name).not.toBe(headerOf(container))
    fireEvent.contextMenu(name, { clientX: 10, clientY: 20 })
    expect((menu.mock.calls.at(-1)![0] as Item[]).some((item) => item.id === 'property-type')).toBe(false)
  })
})

describe.each(PLACES)('Missing values sort last (%s)', (place) => {
  const source = (direction: string) => ['views:', '  - type: table', '    name: Plants', '    order: [file.name, measure]', '    sort:', '      - property: measure', `        direction: ${direction}`, ''].join('\n')
  const notes = { 'A.md': { measure: 12 }, 'B.md': { measure: '12' }, 'C.md': { measure: [12, 14] }, 'D.md': { measure: true }, 'E.md': { measure: 'twelve' }, 'F.md': { measure: null }, 'G.md': { other: 1 } }

  it.each(['ASC', 'DESC'])('puts notes without a value after every value, also checkboxes, in %s order', async (direction) => {
    const { container } = mount(place, source(direction), notes)
    await waitFor(() => expect(container.querySelectorAll('.base-row')).toHaveLength(7))
    const names = [...container.querySelectorAll('.base-row')].map((row) => row.querySelector('.base-td')?.textContent?.trim())
    expect(names.slice(5).sort()).toEqual(['F', 'G'])
    expect(names.indexOf('D')).toBeLessThan(5)
  })

  it.each(['ASC', 'DESC'])('puts a note without the property after a checked checkbox in %s order', async (direction) => {
    const { container } = mount(place, source(direction), { 'D.md': { measure: true }, 'G.md': { other: 1 } })
    await waitFor(() => expect(container.querySelectorAll('.base-row')).toHaveLength(2))
    expect([...container.querySelectorAll('.base-row')].map((row) => row.querySelector('.base-td')?.textContent?.trim())).toEqual(['D', 'G'])
  })
})

describe.each(PLACES)('Context menus open at the pointer (%s)', (place) => {
  it('passes the pointer position of a right-click on a header and on a cell to the host menu', async () => {
    const { container, menu } = mount(place)
    await waitFor(() => expect(container.querySelector('.base-row')).toBeTruthy())
    fireEvent.contextMenu(container.querySelector('.base-th') as HTMLElement, { clientX: 131, clientY: 38 })
    await waitFor(() => expect(menu).toHaveBeenCalled())
    expect(menu.mock.calls.at(-1)![1]).toEqual({ x: 131, y: 38 })
    fireEvent.contextMenu(container.querySelector('.base-row .base-td') as HTMLElement, { clientX: 60, clientY: 72 })
    await waitFor(() => expect(menu.mock.calls.at(-1)![1]).toEqual({ x: 60, y: 72 }))
  })
})

describe('Every link occurrence in file.links', () => {
  const entry = (relPath: string, frontmatter: Record<string, unknown>, linkPaths: string[] = [], embedPaths: string[] = []) => ({
    relPath, title: relPath.replace(/\.md$/, ''), kind: 'note' as const, mtimeMs: 1, ctimeMs: 1, size: 1, frontmatter, tags: [], links: linkPaths.map((path) => path.toLowerCase()), linkPaths, embedPaths,
  })
  const SOURCE = 'formulas:\n  all: file.links\n  count: file.links.length\n  shown: file.embeds.length\n  back: file.backlinks.length\nviews:\n  - type: table\n    name: Links\n    order: [file.name, formula.all, formula.count, formula.shown, formula.back]\n'
  const entries = [
    entry('Probe.md', { link: '[[Target]]', links: ['[[Target]]', '[[Other]]'] }, ['Target', 'Target', 'Other', 'Target', 'Picture.png'], ['Picture.png']),
    entry('Target.md', {}),
    entry('Other.md', {}),
  ]
  const rows = () => Object.fromEntries(evaluateBase(SOURCE, 'Links.base', entries).views[0].rows.map((row) => [row.id.replace(/\.md$/, ''), row.cells]))

  it('keeps a body link to a target the frontmatter also links, in document order', () => {
    const probe = rows().Probe
    expect(probe['formula.count']).toBe(5)
    expect(cellText(probe['formula.all'])).toBe('Target, Target, Other, Target, Picture.png')
  })

  it('leaves embeds out of the links and counts each linking file once as a backlink', () => {
    const all = rows()
    expect(all.Probe['formula.shown']).toBe(1)
    expect(all.Target['formula.back']).toBe(1)
    expect(all.Other['formula.back']).toBe(1)
  })
})

describe('Link occurrences sent by the host', () => {
  const SOURCE = 'formulas:\n  all: file.links\n  count: file.links.length\n  shown: file.embeds.length\n  back: file.backlinks.length\nviews:\n  - type: table\n    name: Links\n    order: [file.name, formula.all, formula.count, formula.shown, formula.back]\n'
  const entry = (relPath: string, frontmatter: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    relPath, title: relPath.replace(/\.md$/, ''), kind: 'note' as const, mtimeMs: 1, ctimeMs: 1, size: 1, frontmatter, tags: [], links: [], linkPaths: [], embedPaths: [], ...extra,
  })
  const rows = (entries: ReturnType<typeof entry>[]) => Object.fromEntries(evaluateBase(SOURCE, 'Links.base', entries).views[0].rows.map((row) => [row.id.replace(/\.md$/, ''), row.cells]))

  it('takes the ordered occurrences over the distinct link paths', () => {
    const probe = rows([
      entry('Probe.md', { link: '[[Target]]', links: ['[[Target]]', '[[Other]]'] }, {
        links: ['target', 'other', 'picture.png'], linkPaths: ['Target', 'Other', 'Picture.png'], embedPaths: ['Picture.png'],
        linkOccurrences: ['Target', 'Target', 'Other', 'Target', 'Picture.png'], embedOccurrences: ['Picture.png'],
      }),
      entry('Target.md', {}),
      entry('Other.md', {}),
    ]).Probe
    expect(probe['formula.count']).toBe(5)
    expect(cellText(probe['formula.all'])).toBe('Target, Target, Other, Target, Picture.png')
    expect(probe['formula.shown']).toBe(1)
  })

  it('counts an embed repeated in the body once per occurrence', () => {
    const probe = rows([entry('Probe.md', {}, {
      links: ['picture.png'], linkPaths: ['Picture.png'], embedPaths: ['Picture.png'],
      linkOccurrences: ['Picture.png', 'Target', 'Picture.png'], embedOccurrences: ['Picture.png', 'Picture.png'],
    }), entry('Target.md', {})]).Probe
    expect(probe['formula.shown']).toBe(2)
    expect(cellText(probe['formula.all'])).toBe('Target, Picture.png, Picture.png')
  })

  it('falls back to the distinct link paths on a host without occurrences', () => {
    const probe = rows([entry('Probe.md', {}, { links: ['target'], linkPaths: ['Target'], embedPaths: [] }), entry('Target.md', {})]).Probe
    expect(probe['formula.count']).toBe(1)
  })
})

describe.each(PLACES)('Link occurrences sent by the host (%s)', (place) => {
  it('counts each occurrence of a repeated body link in the table', async () => {
    const source = 'formulas:\n  count: file.links.length\nviews:\n  - type: table\n    name: Links\n    order: [file.name, formula.count]\n'
    const notes = { 'Probe.md': {}, 'Asphodel.md': {} }
    const { container } = mount(place, source, notes, { 'Probe.md': { linkPaths: ['Asphodel', 'Heather'], linkOccurrences: ['Asphodel', 'Heather', 'Asphodel', 'Asphodel'], embedOccurrences: [] } })
    await waitFor(() => expect(container.querySelectorAll('.base-tbody .base-tr, .base-table-row').length).toBeGreaterThan(0))
    const probe = [...container.querySelectorAll('[role="row"], .base-tr')].find((row) => row.textContent?.includes('Probe'))!
    expect([...probe.querySelectorAll('.base-td')].map((cell) => cell.textContent?.trim()).filter(Boolean).at(-1)).toBe('4')
  })

  it('asks an older host only for the distinct link paths', async () => {
    const source = 'formulas:\n  count: file.links.length\nviews:\n  - type: table\n    name: Links\n    order: [file.name, formula.count]\n'
    const notes = { 'Probe.md': {}, 'Asphodel.md': {} }
    const { container } = mount(place, source, notes, { 'Probe.md': { linkPaths: ['Asphodel', 'Heather'], linkOccurrences: ['Asphodel', 'Heather', 'Asphodel', 'Asphodel'], embedOccurrences: [] } }, { olderHost: true })
    await waitFor(() => expect(container.querySelectorAll('.base-tbody .base-tr, .base-table-row').length).toBeGreaterThan(0))
    const probe = [...container.querySelectorAll('[role="row"], .base-tr')].find((row) => row.textContent?.includes('Probe'))!
    expect([...probe.querySelectorAll('.base-td')].map((cell) => cell.textContent?.trim()).filter(Boolean).at(-1)).toBe('2')
  })
})

describe.each(PLACES)('Every link occurrence in file.links (%s)', (place) => {
  it('counts a repeated link in the table', async () => {
    const source = 'formulas:\n  count: file.links.length\nviews:\n  - type: table\n    name: Links\n    order: [file.name, formula.count]\n'
    const notes = { 'Probe.md': { link: '[[Asphodel]]' }, 'Asphodel.md': {} }
    const { container } = mount(place, source, notes, { 'Probe.md': { linkPaths: ['Asphodel', 'Asphodel', 'Heather'], embedPaths: [] } })
    await waitFor(() => expect(container.querySelectorAll('.base-tbody .base-tr, .base-table-row').length).toBeGreaterThan(0))
    const probe = [...container.querySelectorAll('[role="row"], .base-tr')].find((row) => row.textContent?.includes('Probe'))!
    expect([...probe.querySelectorAll('.base-td')].map((cell) => cell.textContent?.trim()).filter(Boolean).at(-1)).toBe('3')
  })
})

describe('Hidden folders', () => {
  const entry = (relPath: string, frontmatter: Record<string, unknown> = {}) => ({ relPath, title: relPath.replace(/^.*\//, '').replace(/\.md$/, ''), kind: 'note' as const, mtimeMs: 1, frontmatter })
  const entries = [entry('Visible.md'), entry('Notes/v1.2/Kept.md'), entry('.archive/Old.md'), entry('Notes/.trash/Deep.md'), entry('Notes/.Dotted.md'), entry('.drafts/Note.md', { least: 2 })]
  const ids = (source: string, thisPath?: string) => evaluateBase(source, 'Plants.base', entries, thisPath).views[0].rows.map((row) => row.id)

  it('leaves files in folders and files whose name starts with a dot out of a base without filters', () => {
    expect(ids('')).toEqual(['Notes/v1.2/Kept.md', 'Visible.md'])
    expect(ids('views:\n  - type: table\n    name: All\n')).toEqual(['Notes/v1.2/Kept.md', 'Visible.md'])
  })

  it('does not reach hidden files through filters, but keeps the note a base is shown in', () => {
    expect(ids('filters: file.inFolder(".archive")\n')).toEqual([])
    expect(evaluateBase('formulas:\n  least: this.least\nviews:\n  - type: table\n    name: All\n    order: [formula.least]\n', 'Plants.base', entries, '.drafts/Note.md').views[0].rows.map((row) => row.cells['formula.least'])).toEqual([2, 2])
  })
})

describe.each(PLACES)('Hidden folders (%s)', (place) => {
  it('counts only visible files in a base without filters', async () => {
    const { container } = mount(place, 'views:\n  - type: table\n    name: All\n', { ...NOTES, '.archive/Old.md': { habitat: 'fen' }, 'Plants/.trash/Gone.md': { habitat: 'fen' } })
    await waitFor(() => expect(toolbar(container)).toBeTruthy())
    await waitFor(() => expect(within(toolbar(container)).getByText('2 results')).toBeTruthy())
    expect(container.textContent).not.toContain('fen')
  })
})

describe.each(PLACES)('Empty base source (%s)', (place) => {
  it.each([['empty', ''], ['blank lines', '\n\n']])('renders the implicit view for %s source without errors', async (_name, source) => {
    const { container } = mount(place, source, { ...NOTES, '.archive/Old.md': { habitat: 'fen' } })
    await waitFor(() => expect(toolbar(container)).toBeTruthy())
    expect(toolbarButton(container, 'View')).toBeTruthy()
    await waitFor(() => expect(within(toolbar(container)).getByText('2 results')).toBeTruthy())
    expect(container.querySelector('.base-table')).not.toBeNull()
    expect(screen.queryAllByRole('alert')).toEqual([])
    expect(container.textContent).toContain('Asphodel')
    expect(container.textContent).not.toContain('fen')
  })
})

describe('Formula column types', () => {
  const source = [
    'formulas:',
    '  double: abundance * 2',
    '  seen: date("2026-05-14") + (abundance + "d")',
    '  common: abundance > 5',
    '  places: \'[habitat, "meadow"]\'',
    '  label: habitat + "!"',
    '  mixed: if(abundance > 5, "many", abundance)',
    '  blank: missing',
    'views:',
    '  - type: table',
    '    name: Plants',
    '    order: [file.name, formula.double]',
    '',
  ].join('\n')
  const entries = Object.entries(NOTES).map(([relPath, frontmatter]) => ({ relPath, title: relPath.replace(/\.md$/, ''), kind: 'note' as const, mtimeMs: 1, frontmatter }))

  it('infers the value type of each formula from the evaluated rows', () => {
    const view = evaluateBase(source, 'Plants.base', entries).views[0]
    const types = Object.fromEntries(view.available.filter((column) => column.kind === 'formula').map((column) => [column.key, column.valueType]))
    expect(types).toEqual({ 'formula.double': 'number', 'formula.seen': 'date', 'formula.common': 'checkbox', 'formula.places': 'list', 'formula.label': 'text', 'formula.mixed': 'text', 'formula.blank': undefined })
    expect(view.columns[1].valueType).toBe('number')
  })
})

describe.each(PLACES)('Filter operators on formula columns (%s)', (place) => {
  const source = [
    'formulas:',
    '  double: abundance * 2',
    '  seen: date("2026-05-14") + "1d"',
    '  common: abundance > 5',
    '  places: \'[habitat, "meadow"]\'',
    '  label: habitat + "!"',
    'views:',
    '  - type: table',
    '    name: Plants',
    '    filters: formula.double > 10',
    '    order: [file.name, formula.double]',
    '',
  ].join('\n')

  it('offers the operators of the type a formula evaluates to', async () => {
    const { container, menu, pick, savedBase } = mount(place, source)
    await waitFor(() => expect(within(toolbar(container)).getByText('1 result')).toBeTruthy())
    fireEvent.click(toolbarButton(container, 'Filter'))
    const panel = () => dialog('Filter')
    await waitFor(() => expect(within(panel()).getByRole('button', { name: 'Condition' })).toBeTruthy())
    const operators = () => {
      fireEvent.click(within(panel()).getByRole('button', { name: 'Condition' }))
      return (menu.mock.calls.at(-1)![0] as Array<{ label: string }>).map((item) => item.label)
    }
    let shown = operators()
    expect(shown).toEqual(expect.arrayContaining(['=', '>', '≤', 'is empty']))
    expect(shown).not.toContain('contains')
    const choose = async (formula: string) => {
      fireEvent.click(within(panel()).getByRole('button', { name: 'Property' }))
      pick(formula)
      await waitFor(() => expect(within(panel()).getByRole('button', { name: 'Property' }).textContent).toBe(formula))
    }
    await choose('seen')
    expect(operators()).toEqual(expect.arrayContaining(['on', 'after', 'is empty']))
    await choose('label')
    shown = operators()
    expect(shown).toEqual(expect.arrayContaining(['is', 'starts with', 'contains']))
    expect(shown).not.toContain('>')
    await choose('places')
    expect(operators()).toEqual(expect.arrayContaining(['contains', 'is empty']))
    await choose('common')
    expect(operators().slice(0, 2)).toEqual(['is', 'is not'])
    await waitFor(async () => expect(JSON.stringify((await savedBase()).views[0].filters)).toMatch(/"formula\.common == /))
  }, 20_000)
})

describe.each(PLACES)('Incomplete filter rows (%s)', (place) => {
  it('writes a new filter only once its value is committed and keeps the result count meanwhile', async () => {
    const { container, mock, pick, savedBase } = mount(place)
    await waitFor(() => expect(within(toolbar(container)).getByText('2 results')).toBeTruthy())
    const write = vi.spyOn(mock.api.realm, 'writeFile')
    fireEvent.click(toolbarButton(container, 'Filter'))
    await waitFor(() => expect(within(dialog('Filter')).getByRole('button', { name: 'Add filter' })).toBeTruthy())
    fireEvent.click(within(dialog('Filter')).getByRole('button', { name: 'Add filter' }))
    await waitFor(() => expect(within(dialog('Filter')).getByRole('button', { name: 'Property' })).toBeTruthy())
    fireEvent.click(within(dialog('Filter')).getByRole('button', { name: 'Property' }))
    pick('habitat')
    await waitFor(() => expect(within(dialog('Filter')).getByRole('button', { name: 'Property' }).textContent).toBe('habitat'))
    const input = dialog('Filter').querySelector('.base-filter-value') as HTMLInputElement
    fireEvent.change(input, { target: { value: '   ' } })
    fireEvent.blur(input)
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) })
    expect(write).not.toHaveBeenCalled()
    expect((await savedBase()).views[0].filters).toBeUndefined()
    expect(within(toolbar(container)).getByText('2 results')).toBeTruthy()
    expect(toolbarButton(container, 'Filter').classList.contains('is-active')).toBe(false)
    fireEvent.change(input, { target: { value: 'bog' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(async () => expect((await savedBase()).views[0].filters).toEqual({ and: ['habitat == "bog"'] }))
    await waitFor(() => expect(within(toolbar(container)).getByText('1 result')).toBeTruthy())
  }, 20_000)

  it('keeps a saved filter when its value is cleared or a new property has no value yet', async () => {
    const { container, mock, pick, savedBase } = mount(place, TABLE.replace('    order:', '    filters: habitat == "bog"\n    order:'))
    await waitFor(() => expect(within(toolbar(container)).getByText('1 result')).toBeTruthy())
    const write = vi.spyOn(mock.api.realm, 'writeFile')
    fireEvent.click(toolbarButton(container, 'Filter'))
    await waitFor(() => expect(dialog('Filter').querySelector('.base-filter-value')).toBeTruthy())
    const input = dialog('Filter').querySelector('.base-filter-value') as HTMLInputElement
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.click(within(dialog('Filter')).getByRole('button', { name: 'Property' }))
    pick('abundance')
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) })
    expect(write).not.toHaveBeenCalled()
    expect((await savedBase()).views[0].filters).toBe('habitat == "bog"')
    expect(within(toolbar(container)).getByText('1 result')).toBeTruthy()
  }, 20_000)
})

describe.each(PLACES)('Adding and duplicating views (%s)', (place) => {
  const openViews = async (container: HTMLElement, name: string) => {
    if (screen.queryAllByRole('dialog').length) {
      fireEvent.click(toolbarButton(container, name))
      await waitFor(() => expect(screen.queryAllByRole('dialog')).toHaveLength(0))
    }
    fireEvent.click(toolbarButton(container, name))
    await waitFor(() => expect(within(dialog(name)).getByRole('button', { name: 'Add view' })).toBeTruthy())
    return dialog(name)
  }

  it('adds a table named View, then View 2, and opens its configuration', async () => {
    const { container, savedBase } = mount(place)
    await waitFor(() => expect(toolbar(container)).toBeTruthy())
    let panel = await openViews(container, 'Plants')
    fireEvent.click(within(panel).getByRole('button', { name: 'Add view' }))
    await waitFor(async () => expect((await savedBase()).views).toEqual([{ type: 'table', name: 'Plants', order: ['file.name', 'habitat', 'abundance'] }, { type: 'table', name: 'View' }]))
    await waitFor(() => expect((within(panel).getByRole('textbox', { name: 'View name' }) as HTMLInputElement).value).toBe('View'))
    await waitFor(() => expect(toolbarButton(container, 'View')).toBeTruthy())
    panel = await openViews(container, 'View')
    fireEvent.click(within(panel).getByRole('button', { name: 'Add view' }))
    await waitFor(async () => expect((await savedBase()).views.map((view: { name: string }) => view.name)).toEqual(['Plants', 'View', 'View 2']))
    await waitFor(() => expect((within(panel).getByRole('textbox', { name: 'View name' }) as HTMLInputElement).value).toBe('View 2'))
  }, 20_000)

  it('keeps the implicit view of a base without views when adding one', async () => {
    const { container, savedBase } = mount(place, 'filters: abundance > 1\n')
    await waitFor(() => expect(toolbar(container)).toBeTruthy())
    const panel = await openViews(container, 'View')
    fireEvent.click(within(panel).getByRole('button', { name: 'Add view' }))
    await waitFor(async () => expect((await savedBase())).toEqual({ filters: 'abundance > 1', views: [{ type: 'table', name: 'View' }, { type: 'table', name: 'View 2' }] }))
  }, 20_000)

  it('names a duplicate "<name> 2", then 3, and switches to it', async () => {
    const { container, savedBase } = mount(place)
    await waitFor(() => expect(toolbar(container)).toBeTruthy())
    let panel = await openViews(container, 'Plants')
    fireEvent.click(within(panel).getAllByRole('button', { name: 'Configure view' })[0])
    fireEvent.click(await within(panel).findByRole('button', { name: 'Duplicate view' }))
    await waitFor(async () => expect((await savedBase()).views.map((view: { name: string }) => view.name)).toEqual(['Plants', 'Plants 2']))
    await waitFor(() => expect(toolbarButton(container, 'Plants 2')).toBeTruthy())
    panel = await openViews(container, 'Plants 2')
    fireEvent.click(within(panel).getAllByRole('button', { name: 'Configure view' })[1])
    fireEvent.click(await within(panel).findByRole('button', { name: 'Duplicate view' }))
    await waitFor(async () => expect((await savedBase()).views.map((view: { name: string }) => view.name)).toEqual(['Plants', 'Plants 2', 'Plants 3']))
    await waitFor(() => expect(toolbarButton(container, 'Plants 3')).toBeTruthy())
    expect((await savedBase()).views[2].order).toEqual(['file.name', 'habitat', 'abundance'])
  }, 20_000)
})

describe.each(PLACES)('Adding a formula (%s)', (place) => {
  const openProperties = async (container: HTMLElement) => {
    fireEvent.click(toolbarButton(container, 'Properties'))
    await waitFor(() => expect(within(dialog('Properties')).getByRole('button', { name: 'Add formula' })).toBeTruthy())
    return dialog('Properties')
  }
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) })

  it('writes nothing until the page closes and nothing at all for an empty formula', async () => {
    const { container, mock, savedBase } = mount(place)
    await waitFor(() => expect(toolbar(container)).toBeTruthy())
    const write = vi.spyOn(mock.api.realm, 'writeFile')
    let panel = await openProperties(container)
    fireEvent.click(within(panel).getByRole('button', { name: 'Add formula' }))
    const input = await within(panel).findByRole('combobox', { name: 'Formula' })
    fireEvent.blur(input)
    fireEvent.click(within(panel).getByRole('button', { name: 'Properties' }))
    await waitFor(() => expect(within(panel).getByRole('button', { name: 'Add formula' })).toBeTruthy())
    fireEvent.click(within(panel).getByRole('button', { name: 'Add formula' }))
    await within(panel).findByRole('combobox', { name: 'Formula' })
    fireEvent.click(toolbarButton(container, 'Properties'))
    await waitFor(() => expect(screen.queryAllByRole('dialog')).toHaveLength(0))
    await settle()
    expect(write).not.toHaveBeenCalled()
    expect((await savedBase()).formulas).toBeUndefined()
    panel = await openProperties(container)
    expect(within(panel).queryByText('Untitled')).toBeNull()
  }, 20_000)

  it('saves the formula with its name and display name when going back, with a live validity line', async () => {
    const { container, mock, savedBase } = mount(place)
    await waitFor(() => expect(toolbar(container)).toBeTruthy())
    const write = vi.spyOn(mock.api.realm, 'writeFile')
    const panel = await openProperties(container)
    fireEvent.click(within(panel).getByRole('button', { name: 'Add formula' }))
    const input = await within(panel).findByRole('combobox', { name: 'Formula' })
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Formula name' }), { target: { value: 'double' } })
    fireEvent.blur(within(panel).getByRole('textbox', { name: 'Formula name' }))
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Display name' }), { target: { value: 'Twice' } })
    fireEvent.blur(within(panel).getByRole('textbox', { name: 'Display name' }))
    fireEvent.change(input, { target: { value: 'abundance *' } })
    expect(within(panel).getByRole('alert').textContent).toBe('This formula can’t be read. Check brackets, quotes and operators.')
    fireEvent.change(input, { target: { value: 'abundance * 2' } })
    expect(within(panel).getByText('Valid formula')).toBeTruthy()
    fireEvent.blur(input)
    await settle()
    expect(write).not.toHaveBeenCalled()
    fireEvent.click(within(panel).getByRole('button', { name: 'Properties' }))
    await waitFor(async () => expect((await savedBase())).toMatchObject({ formulas: { double: 'abundance * 2' }, properties: { 'formula.double': { displayName: 'Twice' } }, views: [{ order: ['file.name', 'habitat', 'abundance', 'formula.double'] }] }))
    await waitFor(() => expect(within(panel).getByText('Twice')).toBeTruthy())
  }, 20_000)

  it('saves a typed formula when the menu closes', async () => {
    const { container, savedBase } = mount(place, TABLE.replace('views:', 'formulas:\n  Untitled: abundance\nviews:'))
    await waitFor(() => expect(toolbar(container)).toBeTruthy())
    const panel = await openProperties(container)
    fireEvent.click(within(panel).getByRole('button', { name: 'Add formula' }))
    fireEvent.change(await within(panel).findByRole('combobox', { name: 'Formula' }), { target: { value: 'habitat.upper()' } })
    fireEvent.click(toolbarButton(container, 'Properties'))
    await waitFor(async () => expect((await savedBase()).formulas).toEqual({ Untitled: 'abundance', 'Untitled 2': 'habitat.upper()' }))
    expect((await savedBase()).views[0].order).toEqual(['file.name', 'habitat', 'abundance', 'formula.Untitled 2'])
  }, 20_000)
})

describe.each(PLACES)('Draft filter rule (%s)', (place) => {
  it('shows one draft rule in an empty section and writes it only once a value completes it', async () => {
    const { container, mock, savedBase } = mount(place)
    await waitFor(() => expect(within(toolbar(container)).getByText('2 results')).toBeTruthy())
    const write = vi.spyOn(mock.api.realm, 'writeFile')
    fireEvent.click(toolbarButton(container, 'Filter'))
    const rows = (): HTMLElement[] => [...dialog('Filter').querySelectorAll<HTMLElement>('.base-filter-row')]
    await waitFor(() => expect(rows()).toHaveLength(1))
    expect(within(rows()[0]).getByRole('button', { name: 'Property' }).textContent).toBe('file')
    expect(within(rows()[0]).getByRole('button', { name: 'Condition' }).textContent).toBe('links to')
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) })
    expect(write).not.toHaveBeenCalled()
    expect(toolbarButton(container, 'Filter').classList.contains('is-active')).toBe(false)
    const input = rows()[0].querySelector('.base-filter-value') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'Fern' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(async () => expect((await savedBase()).views[0].filters).toEqual({ and: ['file.hasLink("Fern")'] }))
    fireEvent.click(within(rows()[0]).getByRole('button', { name: 'Remove filter' }))
    await waitFor(async () => expect((await savedBase()).views[0].filters).toBeUndefined())
    await waitFor(() => expect(rows()).toHaveLength(1))
    expect(within(rows()[0]).getByRole('button', { name: 'Condition' }).textContent).toBe('links to')
  }, 20_000)

  it('replaces the draft with one blank rule on Add filter', async () => {
    const { container } = mount(place)
    await waitFor(() => expect(within(toolbar(container)).getByText('2 results')).toBeTruthy())
    fireEvent.click(toolbarButton(container, 'Filter'))
    const rows = (): HTMLElement[] => [...dialog('Filter').querySelectorAll<HTMLElement>('.base-filter-row')]
    await waitFor(() => expect(rows()).toHaveLength(1))
    fireEvent.click(within(dialog('Filter')).getAllByRole('button', { name: 'Add filter' }).at(-1)!)
    await waitFor(() => expect(within(rows()[0]).getByRole('button', { name: 'Property' }).textContent).not.toBe('file'))
    expect(rows()).toHaveLength(1)
  }, 20_000)
})

describe('Configure view fits its popover', () => {
  it('lets long labels, sliders and inputs shrink instead of widening the frame, whose scrollbar strip would swallow clicks on the last row', () => {
    expect(css).toMatch(/\.base-popover \{[^}]*max-width:100%[^}]*overflow-x:clip/)
    expect(css).toMatch(/\.base-option-label \{[^}]*min-width:0[^}]*text-overflow:ellipsis/)
    expect(css).toMatch(/\.base-option-slider \{[^}]*flex:0 1 auto[^}]*min-width:0/)
    expect(css).toMatch(/\.base-option-slider input \{[^}]*flex:0 1 100px[^}]*min-width:56px/)
    expect(css).toMatch(/\.base-option-input \{[^}]*flex:0 1 130px[^}]*min-width:72px/)
  })
})
