import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMockValleyApi, inspectView, runAction } from './harness'
import { declaredCommands } from './commandContracts'
import en from '../locales/en.json'
import type { MountedPluginView, UiMenuTarget, UiPopoverOptions } from '@valley/plugin-sdk'
import { parse } from 'yaml'
import BaseEditor from '../src/BaseEditor'
import { register } from '../src/index'
import { NEW_BASE_BLOCK } from '../src/viewActions'

const TABLE = 'views:\n  - type: table\n    name: Grove\n    order: [file.name, status]\n  - type: cards\n    name: Board\n    order: [file.name]\n'
type Place = 'standalone' | 'embed' | 'code block'
const PLACES: Place[] = ['standalone', 'embed', 'code block']
const target: MountedPluginView = { mountId: 'plan-mount', generation: 1, area: 'main', paneId: 'pane', tabId: 'plan-tab', filePath: 'Plan.base', pluginId: 'valley.bases' }

interface Panel { target: UiMenuTarget; options?: UiPopoverOptions; element: HTMLElement; close(): void }
const cleanups: (() => void)[] = []
afterEach(async () => {
  await act(async () => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); await new Promise((resolve) => setTimeout(resolve, 20)) })
  vi.restoreAllMocks()
})

function setup(activePath: string | null = null, overrides: Record<string, string> = {}, options: Partial<Parameters<typeof createMockValleyApi>[0]> = {}) {
  const mock = createMockValleyApi({
    ...options,
    manifest: { id: 'valley.bases' },
    activePath,
    files: { 'Alpha.md': '---\nstatus: Todo\n---\n# Alpha\n', 'Plan.base': TABLE, 'Note.md': `# Plan\n\n![[Plan.base#Grove]]\n`, 'Block.md': `# Block\n\n\`\`\`base\n${TABLE}\`\`\`\n`, ...overrides },
    indexEntries: options.indexEntries ?? [{ relPath: 'Alpha.md', title: 'Alpha', kind: 'note' as const, mtimeMs: 1000, frontmatter: { status: 'Todo' } }],
  })
  vi.spyOn(mock.api.ui, 'registerCatalogs').mockImplementation((catalogs) => {
    vi.spyOn(mock.api.ui, 't').mockImplementation((key, params) => (catalogs.en[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String((params as Record<string, unknown> | undefined)?.[name] ?? '')))
    return () => {}
  })
  vi.spyOn(mock.api.ui, 'language').mockReturnValue('en')
  vi.spyOn(mock.api.ui, 'createMarkdownEditor').mockImplementation(() => ({ destroy: vi.fn(), focus: vi.fn(), saved: vi.fn() }))
  const panels: Panel[] = []
  vi.spyOn(mock.api.ui, 'openPopover').mockImplementation((content, menuTarget, options) => new Promise((resolve) => {
    const element = document.body.appendChild(document.createElement('div'))
    const root = createRoot(element)
    const close = (): void => { queueMicrotask(() => { root.unmount(); element.remove() }); resolve() }
    panels.push({ target: menuTarget, options, element, close })
    cleanups.push(() => { if (element.isConnected) close() })
    root.render(<div role="dialog" aria-label={options?.ariaLabel}>{content({ close })}</div>)
  }))
  const clipboard = vi.spyOn(mock.api.ui, 'writeClipboardText').mockResolvedValue(undefined)
  cleanups.push(register(mock.api))
  const execute = async (id: string) => {
    let result: Awaited<ReturnType<typeof mock.api.commands.execute>> | undefined
    await act(async () => { result = await mock.api.commands.execute(`valley.bases:${id}`, undefined) })
    return result!
  }
  return { mock, panels, clipboard, execute }
}

function element(place: Place, key?: string) {
  return place === 'standalone'
    ? <BaseEditor key={key} relPath="Plan.base" tab={{ id: target.tabId }} mountedView={target} />
    : place === 'embed'
      ? <BaseEditor key={key} relPath="Plan.base" thisPath="Note.md" viewName="Grove" />
      : <BaseEditor key={key} editableSource relPath="Block.md" thisPath="Block.md" source={TABLE} />
}

async function surface(place: Place, activePath: string | null = null) {
  const harness = setup(activePath)
  const mounted = render(element(place))
  cleanups.push(mounted.unmount)
  const root = await waitFor(() => { const value = mounted.container.querySelector<HTMLElement>('.base-surface .base-toolbar'); expect(value).not.toBeNull(); return value!.closest<HTMLElement>('.base-surface')! })
  await waitFor(() => expect(screen.getByRole('button', { name: 'New' })).not.toBeDisabled())
  fireEvent.pointerDown(root)
  return { ...harness, root, mounted }
}

describe('palette commands without a base', () => {
  it('declares its palette commands with translated labels', () => {
    const commands = declaredCommands.filter((command) => command.paletteSafe)
    expect(commands.map((command) => [command.label, command.labelKey])).toEqual([
      ['Bases: Copy table to clipboard', 'bases.command.copyTable'],
      ['Bases: Change view', 'bases.command.changeView'],
      ['Bases: Add view', 'bases.command.addView'],
      ['Bases: Insert new base', 'bases.command.insert'],
      ['Bases: Add item', 'bases.command.addItem'],
    ])
    for (const { label, labelKey } of commands) expect((en as Record<string, string>)[labelKey!]).toBe(label)
  })

  it.each(['copy-table', 'change-view', 'add-view', 'add-item'])('%s explains that no base is active', async (id) => {
    const { execute, clipboard } = setup()
    const result = await execute(id)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.message).toBe('No base is active. Click into a base, then run the command again.')
    expect(clipboard).not.toHaveBeenCalled()
  })

  it('ignores a base that was focused and then closed', async () => {
    const harness = setup()
    const mounted = render(element('embed'))
    const root = await waitFor(() => { const value = mounted.container.querySelector<HTMLElement>('.base-surface .base-toolbar'); expect(value).not.toBeNull(); return value!.closest<HTMLElement>('.base-surface')! })
    fireEvent.pointerDown(root)
    mounted.unmount()
    const result = await harness.execute('copy-table')
    expect(result.ok).toBe(false)
  })
})

describe.each(PLACES)('palette commands (%s)', (place) => {
  it('copies the table in the Results menu format', async () => {
    const { execute, clipboard, panels } = await surface(place)
    const result = await execute('copy-table')
    expect(result).toMatchObject({ ok: true, value: { rows: 1 } })
    fireEvent.click(screen.getByRole('button', { name: '1 result' }))
    const menu = await waitFor(() => { const value = panels.at(-1)?.element; expect(value).toBeTruthy(); return value! })
    // Deliberately changed with F-58/X-02: Copy to clipboard now copies tab-separated values; the command keeps the Markdown table, which moved to Copy as Markdown.
    fireEvent.click(await waitFor(() => { const button = [...menu.querySelectorAll('button')].find((item) => item.textContent?.includes('Copy as Markdown')); expect(button).toBeTruthy(); return button! }))
    await waitFor(() => expect(clipboard).toHaveBeenCalledTimes(2))
    expect(clipboard.mock.calls[0][0]).toBe(clipboard.mock.calls[1][0])
    expect(clipboard.mock.calls[0][0]).toContain('| Alpha | Todo |')
  })

  it('opens the views menu at the toolbar', async () => {
    const { execute, panels, root, mounted } = await surface(place)
    const result = await execute('change-view')
    expect(result).toMatchObject({ ok: true, value: { view: 'Grove', menu: true } })
    const views = root.querySelector('button.base-toolbar-views')
    await waitFor(() => expect(panels.some((panel) => 'anchor' in panel.target && panel.target.anchor === views)).toBe(true))
    await act(async () => { mounted.unmount() })
  })

  it('adds a view and switches to it', async () => {
    const { execute, mock } = await surface(place)
    const result = await execute('add-view')
    // Named like the views menu's Add view since the view naming row: View, then View 2.
    expect(result).toMatchObject({ ok: true, value: { view: 'View' } })
    await waitFor(() => expect(screen.getByRole('button', { name: 'View' })).toBeInTheDocument())
    const file = place === 'code block' ? 'Block.md' : 'Plan.base'
    await waitFor(async () => {
      const content = await mock.api.realm.readFile(file)
      const yaml = place === 'code block' ? /```base\n([\s\S]*?)```/.exec(content)![1] : content
      expect((parse(yaml) as { views: { name: string }[] }).views.map((view) => view.name)).toEqual(['Grove', 'Board', 'View'])
    })
  })

  it('adds an item through the New popover anchored at the New button', async () => {
    const { execute, panels, root, mock } = await surface(place)
    const result = await execute('add-item')
    expect(result.ok).toBe(true)
    const button = root.querySelector('button.base-toolbar-new')
    const note = await waitFor(() => { const panel = panels.find((item) => item.options?.ariaLabel === 'New note'); expect(panel).toBeTruthy(); return panel! })
    const { anchor, ...placement } = note.target as { anchor: Element; align: string; gap: number }
    expect(anchor).toBe(button)
    expect(placement).toEqual({ align: 'end', gap: 4 })
    expect(mock.api.workspace.openFile).not.toHaveBeenCalled()
  })
})

describe('palette commands choose the active base', () => {
  it('prefers the active standalone tab over a more recently clicked embed', async () => {
    const harness = setup('Plan.base')
    const mounted = render(<>{element('standalone', 'tab')}{element('embed', 'embed')}</>)
    cleanups.push(mounted.unmount)
    await waitFor(() => expect(mounted.container.querySelectorAll('.base-toolbar')).toHaveLength(2))
    const [tab, embed] = [...mounted.container.querySelectorAll<HTMLElement>('.base-surface')]
    fireEvent.pointerDown(embed)
    await harness.execute('change-view')
    expect((harness.panels.at(-1)!.target as { anchor?: Element }).anchor).toBe(tab.querySelector('button.base-toolbar-views'))
    await act(async () => { mounted.unmount() })
  })

  it('uses the most recently focused surface when no base tab is active', async () => {
    const harness = setup('Note.md')
    const mounted = render(<>{element('embed', 'embed')}{element('code block', 'block')}</>)
    cleanups.push(mounted.unmount)
    await waitFor(() => expect(mounted.container.querySelectorAll('.base-toolbar')).toHaveLength(2))
    const [embed, block] = [...mounted.container.querySelectorAll<HTMLElement>('.base-surface')]
    fireEvent.pointerDown(block)
    fireEvent.pointerDown(embed)
    await harness.execute('change-view')
    expect((harness.panels.at(-1)!.target as { anchor?: Element }).anchor).toBe(embed.querySelector('button.base-toolbar-views'))
    fireEvent.focusIn(block.querySelector('button.base-toolbar-views')!)
    await harness.execute('change-view')
    expect((harness.panels.at(-1)!.target as { anchor?: Element }).anchor).toBe(block.querySelector('button.base-toolbar-views'))
  })

  it('writes nothing into a base tab that only had the keyboard while a note is in front', async () => {
    const { execute, mock } = setup('Note.md')
    const keyboard = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    const mounted = render(element('standalone'))
    cleanups.push(mounted.unmount)
    await waitFor(() => expect(screen.getByRole('button', { name: 'New' })).not.toBeDisabled())
    keyboard.mockRestore()
    fireEvent.focus(window)
    for (const id of ['add-view', 'add-item', 'change-view', 'copy-table']) expect(await execute(id), id).toMatchObject({ ok: false, error: { message: en['bases.command.noActiveBase'] } })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 400)) })
    expect(await mock.api.realm.readFile('Plan.base')).toBe(TABLE)
  })

  it('stays with the code block pressed last when a base tab had the keyboard after it', async () => {
    const { execute, mock } = setup('Block.md')
    const mounted = render(<>{element('standalone', 'tab')}{element('code block', 'block')}</>)
    cleanups.push(mounted.unmount)
    await waitFor(() => { const buttons = screen.getAllByRole('button', { name: 'New' }); expect(buttons).toHaveLength(2); for (const button of buttons) expect(button).not.toBeDisabled() })
    fireEvent.pointerDown(mounted.container.querySelectorAll('.base-surface')[1])
    fireEvent.focus(window)
    expect(await execute('add-view')).toMatchObject({ ok: true, value: { view: 'View' } })
    await waitFor(async () => expect(await mock.api.realm.readFile('Block.md')).toContain('name: View'))
    expect(await mock.api.realm.readFile('Plan.base')).toBe(TABLE)
  })

  it('cycles to the next view when the base shows its source instead of a toolbar', async () => {
    const harness = setup('Plan.base')
    const mounted = render(element('standalone'))
    cleanups.push(mounted.unmount)
    await waitFor(() => expect(mounted.container.querySelector('.base-toolbar')).not.toBeNull())
    await waitFor(() => expect(inspectView(target).actions.some((item) => item.id === 'view-mode')).toBe(true))
    await act(async () => { await runAction(target, 'view-mode', 'source') })
    await waitFor(() => expect(mounted.container.querySelector('.base-toolbar')).toBeNull())
    expect(await harness.execute('change-view')).toMatchObject({ ok: true, value: { view: 'Board', menu: false } })
    expect(await harness.execute('change-view')).toMatchObject({ ok: true, value: { view: 'Grove', menu: false } })
    expect(harness.panels).toHaveLength(0)
  })

  it('refuses to add to a read-only base', async () => {
    const harness = setup()
    const mounted = render(<BaseEditor relPath="Note.md" thisPath="Note.md" source={TABLE} />)
    cleanups.push(mounted.unmount)
    const root = await waitFor(() => { const value = mounted.container.querySelector<HTMLElement>('.base-surface .base-toolbar'); expect(value).not.toBeNull(); return value!.closest<HTMLElement>('.base-surface')! })
    fireEvent.pointerDown(root)
    for (const id of ['add-view', 'add-item']) {
      const result = await harness.execute(id)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.error.message).toBe('This base is read-only.')
    }
  })
})

describe.each(PLACES)('empty view state (%s)', (place) => {
  const EMPTY = 'views:\n  - type: table\n    name: Grove\n    filters: status == "Done"\n    order: [file.name, status]\n'
  function mountEmpty(source = EMPTY) {
    const harness = setup(null, { 'Plan.base': source, 'Block.md': `# Block\n\n\`\`\`base\n${source}\`\`\`\n` })
    const mounted = render(place === 'standalone'
      ? <BaseEditor relPath="Plan.base" tab={{ id: target.tabId }} mountedView={target} />
      : place === 'embed'
        ? <BaseEditor relPath="Plan.base" thisPath="Note.md" viewName="Grove" />
        : <BaseEditor editableSource relPath="Block.md" thisPath="Block.md" source={source} />)
    cleanups.push(mounted.unmount)
    return { ...harness, mounted }
  }

  it('offers New when the view has no rows and opens the New popover from it', async () => {
    const { panels, mock } = mountEmpty()
    expect(await screen.findByText('No notes in this view')).toBeInTheDocument()
    const button = await screen.findByRole('button', { name: 'New note' })
    fireEvent.click(button)
    const note = await waitFor(() => { const panel = panels.find((item) => item.options?.ariaLabel === 'New note'); expect(panel).toBeTruthy(); return panel! })
    expect((note.target as { anchor: Element }).anchor).toBe(button)
    await waitFor(async () => expect(await mock.api.realm.readFile('Untitled.md')).toContain('status: Done'))
    expect(mock.api.workspace.openFile).not.toHaveBeenCalled()
  })

  it('names the search when it hides every row', async () => {
    const { mounted } = mountEmpty(TABLE)
    await waitFor(() => expect(mounted.container.querySelector('.base-toolbar')).not.toBeNull())
    expect(screen.queryByText('No notes in this view')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Search' }))
    fireEvent.change(await screen.findByPlaceholderText('Search…'), { target: { value: 'nothing like this' } })
    expect(await screen.findByText('No notes match the search')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New note' })).toBeInTheDocument()
  })
})

describe('empty view state without editing', () => {
  it('shows no New action in a read-only base', async () => {
    setup()
    const mounted = render(<BaseEditor relPath="Note.md" thisPath="Note.md" source={'views:\n  - type: list\n    name: Grove\n    filters: status == "Done"\n'} />)
    cleanups.push(mounted.unmount)
    expect(await screen.findByText('No notes in this view')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New note' })).toBeNull()
  })

  it('leaves calendar and board views to their own layout', async () => {
    setup()
    const mounted = render(<BaseEditor editableSource relPath="Block.md" thisPath="Block.md" source={'views:\n  - type: kanban\n    name: Board\n    filters: status == "Done"\n'} />)
    cleanups.push(mounted.unmount)
    await waitFor(() => expect(mounted.container.querySelector('.base-toolbar')).not.toBeNull())
    expect(screen.queryByText('No notes in this view')).toBeNull()
  })
})

describe('Insert new base', () => {
  const NOTE = '# Trip\n\nPacking list\n'
  it('inserts a code block with one table view at the caret, replacing the selection', async () => {
    const at = NOTE.indexOf('Packing')
    const { execute, mock } = setup('Trip.md', { 'Trip.md': NOTE }, { markdownEditor: { path: 'Trip.md', text: NOTE, selection: { from: at, to: at + 'Packing list'.length } } })
    const result = await execute('insert-base')
    expect(result).toMatchObject({ ok: true, value: { path: 'Trip.md' } })
    expect(mock.markdownInsertions).toEqual([{ path: 'Trip.md', text: NEW_BASE_BLOCK }])
    expect(mock.markdownEditor?.text).toBe('# Trip\n\n\n```base\nviews:\n  - type: table\n    name: View\n```\n\n')
  })

  it.each(PLACES)('renders the inserted base as a table named View (%s)', async (place) => {
    const source = /```base\n([\s\S]*?)```/.exec(NEW_BASE_BLOCK)![1]
    setup(null, { 'Plan.base': source, 'Note.md': '# Plan\n\n![[Plan.base]]\n', 'Block.md': `# Block\n${NEW_BASE_BLOCK}` })
    const mounted = render(place === 'standalone'
      ? <BaseEditor relPath="Plan.base" tab={{ id: target.tabId }} mountedView={target} />
      : place === 'embed'
        ? <BaseEditor relPath="Plan.base" thisPath="Note.md" />
        : <BaseEditor editableSource relPath="Block.md" thisPath="Block.md" source={source} />)
    cleanups.push(mounted.unmount)
    await waitFor(() => expect(mounted.container.querySelector('button.base-toolbar-views')?.textContent).toContain('View'))
    expect(mounted.container.querySelector('.base-table')).not.toBeNull()
    expect(screen.queryAllByRole('alert')).toEqual([])
  })

  it('refuses without an active Markdown editor and writes nothing', async () => {
    const { execute, mock } = setup('Plan.base')
    const result = await execute('insert-base')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.message).toBeTruthy()
    expect(mock.markdownInsertions).toEqual([])
  })

  it('refuses a read-only note', async () => {
    const { execute, mock } = setup('Trip.md', { 'Trip.md': NOTE }, { markdownEditor: { path: 'Trip.md', text: NOTE, readOnly: true } })
    const result = await execute('insert-base')
    expect(result.ok).toBe(false)
    expect(mock.markdownInsertions).toEqual([])
    expect(mock.markdownEditor?.text).toBe(NOTE)
  })

})

const RICH = 'views:\n  - type: table\n    name: Grove\n    order: [file.name, done, when, tags, related, note.title]\n'
const RICH_NOTE = { done: false, when: '2026-12-01T09:30', tags: ['x', 'y'], related: '[[Item B]]', title: 'Tab\there' }

describe.each(PLACES)('results menu copies (%s)', (place) => {
  async function richSurface() {
    const harness = setup(null, { 'Plan.base': RICH, 'Block.md': `# Block\n\n\`\`\`base\n${RICH}\`\`\`\n`, 'Alpha.md': '---\ndone: false\nwhen: 2026-12-01T09:30\ntags: [x, y]\nrelated: "[[Item B]]"\ntitle: "Tab\\there"\n---\n# Alpha\n' },
      { indexEntries: [{ relPath: 'Alpha.md', title: 'Alpha', kind: 'note' as const, mtimeMs: 1000, frontmatter: RICH_NOTE }] })
    const mounted = render(place === 'code block' ? <BaseEditor editableSource relPath="Block.md" thisPath="Block.md" source={RICH} /> : element(place))
    cleanups.push(mounted.unmount)
    await waitFor(() => expect(screen.getByRole('button', { name: '1 result' })).toBeTruthy())
    const copy = async (label: string): Promise<string> => {
      fireEvent.click(screen.getByRole('button', { name: '1 result' }))
      const menu = await waitFor(() => { const value = harness.panels.at(-1)?.element; expect(value?.isConnected).toBe(true); return value! })
      const calls = harness.clipboard.mock.calls.length
      fireEvent.click(await waitFor(() => { const button = [...menu.querySelectorAll('button')].find((item) => item.textContent === label); expect(button).toBeTruthy(); return button! }))
      await waitFor(() => expect(harness.clipboard.mock.calls.length).toBe(calls + 1))
      return harness.clipboard.mock.calls.at(-1)![0]
    }
    return Object.assign(copy, { harness })
  }

  it('exports a CSV of the stored values and says where it was saved, with Copy path', async () => {
    const copy = await richSurface()
    const download = vi.spyOn(copy.harness.mock.api.files, 'downloadFile').mockResolvedValue('/Downloads/Plan.csv')
    fireEvent.click(screen.getByRole('button', { name: '1 result' }))
    const menu = await waitFor(() => { const value = copy.harness.panels.at(-1)?.element; expect(value?.isConnected).toBe(true); return value! })
    fireEvent.click([...menu.querySelectorAll('button')].find((item) => item.textContent === 'Export CSV…')!)
    await waitFor(() => expect(download).toHaveBeenCalled())
    const lines = String(download.mock.calls[0][1]).split('\n')
    expect(lines[1]).toBe(['Alpha', 'false', '2026-12-01T09:30:00', '"#x, #y"', '[[Item B]]', 'Tab\there'].join(','))
    const notice = await screen.findByRole('status')
    expect(notice.textContent).toContain('Saved to /Downloads/Plan.csv')
    fireEvent.click(within(notice).getByRole('button', { name: 'Copy path' }))
    await waitFor(() => expect(copy.harness.clipboard).toHaveBeenLastCalledWith('/Downloads/Plan.csv'))
    fireEvent.click(within(notice).getByRole('button', { name: 'Dismiss' }))
    await waitFor(() => expect(screen.queryByText('Saved to /Downloads/Plan.csv')).toBeNull())
  })

  it('copies tab-separated stored values that paste into a spreadsheet as columns', async () => {
    const copy = await richSurface()
    const lines = (await copy('Copy to clipboard')).split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[0].split('\t')).toHaveLength(6)
    expect(lines[0]).not.toContain('|')
    expect(lines[1]).toBe(['Alpha', 'false', '2026-12-01T09:30:00', '#x, #y', '[[Item B]]', '"Tab\there"'].join('\t'))
  })

  it('copies a Markdown table of the shown values from Copy as Markdown', async () => {
    const copy = await richSurface()
    const lines = (await copy('Copy as Markdown')).split('\n')
    expect(lines[1]).toBe('| --- | --- | --- | --- | --- | --- |')
    expect(lines[2]).toContain('| Alpha | [ ] |')
    expect(lines[2]).toContain('x, y')
  })
})
