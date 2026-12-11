import * as React from 'react'
import css from '../src/styles'
import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMockValleyApi } from '@valley/plugin-testkit'
import { parse } from 'yaml'
import BaseEditor from '../src/BaseEditor'
import { register } from '../src/index'
import { evaluateBase } from '../src/engine/document'
import { rowsWithoutIcons } from './menuIcons'

const BOARD = [
  'views:',
  '  - type: kanban',
  '    name: Board',
  '    groupBy:',
  '      property: status',
  '      direction: ASC',
  '    groupOrder:',
  '      - Todo',
  '      - Review',
  '      - Done',
  '    order: [file.name, status, points]',
  '',
].join('\n')

const NOTES: Record<string, { status?: string; points?: number }> = {
  'Alpha.md': { status: 'Todo', points: 3 },
  'Beta.md': { status: 'Done', points: 5 },
  'Gamma.md': { status: 'Todo' },
  'Delta.md': { status: 'Waiting', points: 1 },
}

function noteFile(frontmatter: Record<string, unknown>): string {
  return `---\n${Object.entries(frontmatter).map(([key, value]) => `${key}: ${value}`).join('\n')}\n---\n# Body\n`
}

type Place = 'standalone' | 'embed' | 'code block'
const PLACES: Place[] = ['standalone', 'embed', 'code block']

function mount(place: Place, source = BOARD) {
  const files: Record<string, string> = Object.fromEntries(Object.entries(NOTES).map(([path, frontmatter]) => [path, noteFile(frontmatter)]))
  if (place === 'code block') files['Note.md'] = `# Plan\n\n\`\`\`base\n${source}\`\`\`\n\nAfter äöü\n`
  else files['Board.base'] = source
  if (place === 'embed') files['Note.md'] = '# Plan\n\n![[Board.base#Board]]\n'
  const mock = createMockValleyApi({
    manifest: { id: 'bases' },
    files,
    indexEntries: Object.entries(NOTES).map(([relPath, frontmatter], index) => ({ relPath, title: relPath.replace('.md', ''), kind: 'note' as const, mtimeMs: 1000 + index, frontmatter })),
  })
  vi.spyOn(mock.api.ui, 'registerCatalogs').mockImplementation((catalogs) => {
    vi.spyOn(mock.api.ui, 't').mockImplementation((key, params) => (catalogs.en[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String((params as Record<string, unknown> | undefined)?.[name] ?? '')))
    return () => {}
  })
  register(mock.api)
  const element = place === 'standalone'
    ? <BaseEditor relPath="Board.base" />
    : place === 'embed'
      ? <BaseEditor relPath="Board.base" thisPath="Note.md" viewName="Board" />
      : <BaseEditor editableSource relPath="Note.md" thisPath="Note.md" source={source} />
  const sourcePath = place === 'code block' ? 'Note.md' : 'Board.base'
  const savedBase = async () => {
    const content = await mock.api.realm.readFile(sourcePath)
    return parse(place === 'code block' ? /```base\n([\s\S]*?)```/.exec(content)![1] : content)
  }
  return { mock, savedBase, ...render(element) }
}

function dataTransfer() {
  return { setData: vi.fn(), getData: vi.fn(() => ''), effectAllowed: 'all', dropEffect: 'none', types: ['text/plain'] }
}

function drag(from: HTMLElement, to: HTMLElement): void {
  const transfer = dataTransfer()
  fireEvent.dragStart(from, { dataTransfer: transfer })
  fireEvent.dragOver(to, { dataTransfer: transfer })
  fireEvent.drop(to, { dataTransfer: transfer })
  fireEvent.dragEnd(from, { dataTransfer: transfer })
}

const column = (container: HTMLElement, name: string): HTMLElement => {
  const node = container.querySelector(`.base-kanban-column[data-group="${name}"]`)
  if (!(node instanceof HTMLElement)) throw new Error(`No column ${name}`)
  return node
}
const card = (container: HTMLElement, path: string): HTMLElement => container.querySelector(`.base-card[data-base-row="${path}"]`) as HTMLElement

describe('Kanban evaluation', () => {
  const entries = Object.entries(NOTES).map(([relPath, frontmatter]) => ({ relPath, title: relPath, kind: 'note' as const, mtimeMs: 1, frontmatter }))

  it('orders columns by groupOrder, keeps listed empty columns and appends unlisted values', () => {
    const view = evaluateBase(BOARD, 'Board.base', [...entries, { relPath: 'Loose.md', title: 'Loose', kind: 'note' as const, mtimeMs: 1, frontmatter: {} }]).views[0]
    expect(view.type).toBe('kanban')
    expect(view.groups!.map((group) => group.key)).toEqual(['Todo', 'Review', 'Done', 'Waiting', null])
    expect(view.groups!.map((group) => group.count)).toEqual([2, 0, 1, 1, 1])
  })

  it('keeps the plain group sort for other layouts and for kanban without groupOrder', () => {
    expect(evaluateBase(BOARD.replace('type: kanban', 'type: table'), 'Board.base', entries).views[0].groups!.map((group) => group.key)).toEqual(['Done', 'Todo', 'Waiting'])
    const plain = BOARD.replace(/ {4}groupOrder:\n(?: {6}- \w+\n)+/, '')
    expect(evaluateBase(plain, 'Board.base', entries).views[0].groups!.map((group) => group.key)).toEqual(['Done', 'Todo', 'Waiting'])
  })

  it('treats calendar as a known layout and evaluates its date keys', () => {
    const view = evaluateBase('views:\n  - type: calendar\n    name: Cal\n    startDate: note.start\n    endDate: note.end\n', 'Cal.base', [{ relPath: 'A.md', title: 'A', kind: 'note', mtimeMs: 1, frontmatter: { start: '2026-12-02', end: '2026-12-04' } }]).views[0]
    expect(view.type).toBe('calendar')
    expect(view.rows[0].cells['note.start']).toMatchObject({ __baseValue: 'date', value: expect.stringContaining('2026-12-02') })
    expect(view.rows[0].raw['note.end']).toBe('2026-12-04')
  })
})

describe.each(PLACES)('Kanban view (%s)', (place) => {
  it('renders columns in the saved order with counts, card properties and an empty marker', async () => {
    const { container } = mount(place)
    await waitFor(() => expect(container.querySelectorAll('.base-kanban-column')).toHaveLength(4))
    expect([...container.querySelectorAll('.base-kanban-column')].map((node) => node.getAttribute('data-group'))).toEqual(['Todo', 'Review', 'Done', 'Waiting'])
    expect(within(column(container, 'Todo')).getByText('2')).toBeTruthy()
    expect(within(column(container, 'Review')).getByText('0')).toBeTruthy()
    expect(within(card(container, 'Gamma.md')).getByText('—')).toBeTruthy()
    expect(within(card(container, 'Alpha.md')).getByText('Alpha')).toBeTruthy()
  })

  it('writes the group property when a card moves to another column, including an empty listed column', async () => {
    const { container, mock } = mount(place)
    await waitFor(() => expect(card(container, 'Alpha.md')).toBeTruthy())
    drag(card(container, 'Alpha.md'), column(container, 'Done'))
    await waitFor(async () => expect(await mock.api.realm.readFile('Alpha.md')).toContain('status: Done'))
    expect(await mock.api.realm.readFile('Alpha.md')).toContain('# Body')
    drag(card(container, 'Gamma.md'), column(container, 'Review'))
    await waitFor(async () => expect(await mock.api.realm.readFile('Gamma.md')).toContain('status: Review'))
    await act(async () => { expect(await mock.undoActions.at(-1)!.undo()).toMatchObject({ ok: true }) })
    await waitFor(async () => expect(await mock.api.realm.readFile('Gamma.md')).toContain('status: Todo'))
  })

  it('ignores a card dropped on its own column', async () => {
    const { container, mock } = mount(place)
    await waitFor(() => expect(card(container, 'Alpha.md')).toBeTruthy())
    drag(card(container, 'Alpha.md'), column(container, 'Todo'))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(mock.api.realm.writeTextDocumentGuarded).not.toHaveBeenCalled()
  })

  it('saves a dragged column order as groupOrder in the base source', async () => {
    const { container, savedBase } = mount(place)
    await waitFor(() => expect(column(container, 'Waiting')).toBeTruthy())
    drag(column(container, 'Waiting').querySelector('.base-kanban-column-header') as HTMLElement, column(container, 'Todo'))
    await waitFor(async () => expect((await savedBase()).views[0].groupOrder).toEqual(['Waiting', 'Todo', 'Review', 'Done']))
    expect((await savedBase()).views[0].groupBy).toEqual({ property: 'status', direction: 'ASC' })
  })

  it('creates a new note in a column with that column value and shows it in a popover at the column button', async () => {
    const { container, mock } = mount(place)
    const popover = vi.spyOn(mock.api.ui, 'openPopover')
    await waitFor(() => expect(column(container, 'Review')).toBeTruthy())
    const button = within(column(container, 'Review')).getByRole('button', { name: 'New' })
    fireEvent.click(button)
    await waitFor(async () => expect(await mock.api.realm.readFile('Untitled.md')).toContain('status: Review'))
    await waitFor(() => expect(popover).toHaveBeenCalledWith(expect.any(Function), { anchor: button, align: 'start', gap: 4 }, expect.objectContaining({ width: 520, ariaLabel: 'New note' })))
    expect(mock.api.workspace.openFile).not.toHaveBeenCalled()
  })
})

describe('Kanban column layout', () => {
  it('stretches every column to the tallest one and keeps room after the last column when the board scrolls', () => {
    expect(css).toMatch(/\.base-kanban-board \{[^}]*align-items:stretch/)
    expect(css).toMatch(/\.base-kanban-board::after \{[^}]*flex:0 0 1px/)
  })
})

describe('Kanban view states', () => {
  it('asks for a group property and saves the choice', async () => {
    const { container, savedBase, mock } = mount('standalone', 'views:\n  - type: kanban\n    name: Board\n    order: [file.name]\n')
    const menu = vi.spyOn(mock.api.ui, 'openMenu').mockResolvedValue(undefined as never)
    expect(await screen.findByText('Add columns')).toBeTruthy()
    expect(screen.getByText('Choose a property to group by')).toBeTruthy()
    fireEvent.click(within(container.querySelector('.base-kanban-placeholder') as HTMLElement).getByRole('button', { name: 'Group by' }))
    const items = menu.mock.calls[0][0] as Array<{ label: string; onSelect: () => void }>
    expect(items.map((item) => item.label)).not.toContain('file name')
    expect(rowsWithoutIcons(menu.mock.calls[0][0])).toEqual([])
    act(() => items.find((item) => item.label === 'status')!.onSelect())
    await waitFor(async () => expect((await savedBase()).views[0].groupBy).toEqual({ property: 'status', direction: 'ASC' }))
  })

  it('does not offer card drags when the column property is a formula', async () => {
    const source = 'formulas:\n  size: if(points > 2, "big", "small")\nviews:\n  - type: kanban\n    name: Board\n    groupBy:\n      property: formula.size\n      direction: ASC\n    order: [file.name]\n'
    const { container } = mount('standalone', source)
    await waitFor(() => expect(container.querySelectorAll('.base-kanban-column').length).toBeGreaterThan(0))
    expect(card(container, 'Alpha.md').getAttribute('draggable')).toBe('false')
  })

  it('applies the column width option', async () => {
    const { container } = mount('standalone', BOARD.replace('    order:', '    columnWidth: 320\n    order:'))
    await waitFor(() => expect(container.querySelector('.base-kanban-board')).toBeTruthy())
    expect((container.querySelector('.base-kanban-board') as HTMLElement).style.getPropertyValue('--base-kanban-column-width')).toBe('320px')
  })
})
