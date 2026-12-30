import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { changeOutside, createMockValleyApi } from './harness'
import type { MarkdownEditorOptions, UiMenuTarget, UiPopoverOptions } from '@valley/plugin-sdk'
import BaseEditor from '../src/BaseEditor'
import { register } from '../src/index'
import { useBaseController } from '../src/controller'
import { NOTE_SAVE_DELAY } from '../src/NotePopover'
import { forgetCalendarState } from '../src/views/CalendarView'

const TABLE = 'views:\n  - type: table\n    name: Grove\n    order: [file.name, status]\n'
const CALENDAR = 'views:\n  - type: calendar\n    name: Schedule\n    startDate: note.start\n    order: [file.name, start]\n'

type Place = 'standalone' | 'embed' | 'code block'
const PLACES: Place[] = ['standalone', 'embed', 'code block']

interface Editor { options: MarkdownEditorOptions; parent: HTMLElement; destroy: ReturnType<typeof vi.fn> }
interface Panel { target: UiMenuTarget; options?: UiPopoverOptions; open: boolean; close(): void; dismiss(): Promise<void> }

const cleanups: (() => void)[] = []
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); vi.restoreAllMocks() })

function mount(place: Place, source = TABLE, view = 'Grove') {
  const files: Record<string, string> = { 'Alpha.md': '---\nstatus: Todo\n---\n# Alpha\n' }
  if (place === 'code block') files['Note.md'] = `# Plan\n\n\`\`\`base\n${source}\`\`\`\n\nAfter äöü\n`
  else files['Plan.base'] = source
  if (place === 'embed') files['Note.md'] = `# Plan\n\n![[Plan.base#${view}]]\n`
  const mock = createMockValleyApi({
    manifest: { id: 'valley.bases' },
    files,
    indexEntries: [{ relPath: 'Alpha.md', title: 'Alpha', kind: 'note' as const, mtimeMs: 1000, frontmatter: { status: 'Todo' } }],
  })
  vi.spyOn(mock.api.ui, 'registerCatalogs').mockImplementation((catalogs) => {
    vi.spyOn(mock.api.ui, 't').mockImplementation((key, params) => (catalogs.en[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String((params as Record<string, unknown> | undefined)?.[name] ?? '')))
    return () => {}
  })
  vi.spyOn(mock.api.ui, 'language').mockReturnValue('en')
  const editors: Editor[] = []
  vi.spyOn(mock.api.ui, 'createMarkdownEditor').mockImplementation((parent, options) => {
    const editor = { options, parent, destroy: vi.fn(), focus: vi.fn(), saved: vi.fn() }
    editors.push(editor)
    return editor
  })
  const panels: Panel[] = []
  vi.spyOn(mock.api.ui, 'openPopover').mockImplementation((content, target, options) => new Promise((resolve) => {
    const element = document.body.appendChild(document.createElement('div'))
    const root = createRoot(element)
    const panel: Panel = {
      target, options, open: true,
      close: () => {
        if (!panel.open) return
        panel.open = false
        queueMicrotask(() => { act(() => { root.unmount() }); element.remove() })
        resolve()
      },
      dismiss: async () => { if (await (options?.beforeDismiss?.() ?? true)) panel.close() },
    }
    panels.push(panel)
    cleanups.push(() => panel.close())
    act(() => { root.render(<div role="dialog" aria-label={options?.ariaLabel}>{content({ close: panel.close })}</div>) })
  }))
  cleanups.push(register(mock.api))
  const element = place === 'standalone'
    ? <BaseEditor relPath="Plan.base" />
    : place === 'embed'
      ? <BaseEditor relPath="Plan.base" thisPath="Note.md" viewName={view} />
      : <BaseEditor editableSource relPath="Note.md" thisPath="Note.md" source={source} />
  const mounted = render(element)
  cleanups.push(mounted.unmount)
  return { mock, editors, panels, ...mounted }
}

async function openNew(place: Place = 'standalone') {
  const harness = mount(place)
  const button = await screen.findByRole('button', { name: 'New' })
  await waitFor(() => expect(button).not.toBeDisabled())
  fireEvent.click(button)
  await waitFor(() => expect(harness.editors).toHaveLength(1))
  const created = await harness.mock.api.realm.readFile('Untitled.md')
  return { ...harness, button, created, editor: harness.editors[0], panel: harness.panels[0] }
}

const title = (): HTMLInputElement => screen.getByRole('textbox', { name: 'Note title' })
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe.each(PLACES)('new note popover (%s)', (place) => {
  it('opens the created note in a popover at the New button instead of replacing the base', async () => {
    const { mock, button, panel, editor, created, container } = await openNew(place)
    expect(panel.target).toEqual({ anchor: button, align: 'end', gap: 4 })
    expect(panel.options).toMatchObject({ width: 520, ariaLabel: 'New note' })
    expect(screen.getByRole('dialog', { name: 'New note' })).toBeInTheDocument()
    expect(title().value).toBe('Untitled')
    expect(created).toContain('status:')
    expect(editor.options).toMatchObject({ initialValue: '', autoFocus: true })
    expect(mock.api.workspace.openFile).not.toHaveBeenCalled()
    expect(container.querySelector('.base-surface')).toBeInTheDocument()
  })

  it('writes the body after the untouched frontmatter bytes', async () => {
    const { mock, editor, created } = await openNew(place)
    act(() => { editor.options.onChange('Ferns grow in the shade.\n') })
    await waitFor(async () => expect(await mock.api.realm.readFile('Untitled.md')).toBe(`${created}Ferns grow in the shade.\n`))
    expect(mock.api.realm.writeFileGuarded).toHaveBeenLastCalledWith('Untitled.md', `${created}Ferns grow in the shade.\n`, expect.objectContaining({ hash: expect.any(String) }))
  })
})

describe('new note popover title', () => {
  it('renames the note on Enter through the guarded text document rename', async () => {
    const { mock, editor, created } = await openNew()
    act(() => { editor.options.onChange('Body') })
    fireEvent.change(title(), { target: { value: 'Fern walk' } })
    fireEvent.keyDown(title(), { key: 'Enter' })
    await waitFor(async () => expect(await mock.api.realm.readFile('Fern walk.md')).toBe(`${created}Body`))
    expect(mock.api.realm.renameTextDocumentGuarded).toHaveBeenCalledWith('Untitled.md', 'Fern walk.md', expect.any(String))
    expect(await mock.api.realm.stat('Untitled.md')).toBeNull()
    expect(title().value).toBe('Fern walk')
    act(() => { editor.options.onChange('Body, renamed') })
    await waitFor(async () => expect(await mock.api.realm.readFile('Fern walk.md')).toBe(`${created}Body, renamed`))
  })

  it('renames on blur and accepts a typed .md extension', async () => {
    const { mock } = await openNew()
    fireEvent.change(title(), { target: { value: 'Moss.md' } })
    fireEvent.blur(title())
    await waitFor(async () => expect(await mock.api.realm.stat('Moss.md')).not.toBeNull())
    expect(title().value).toBe('Moss')
  })

  it('refuses a name that collides and shows the error inline', async () => {
    const { mock } = await openNew()
    fireEvent.change(title(), { target: { value: 'Alpha' } })
    fireEvent.keyDown(title(), { key: 'Enter' })
    expect(await screen.findByRole('alert')).toHaveTextContent('A note named “Alpha” already exists here.')
    expect(title()).toHaveAttribute('aria-invalid', 'true')
    expect(await mock.api.realm.readFile('Alpha.md')).toBe('---\nstatus: Todo\n---\n# Alpha\n')
    expect(await mock.api.realm.stat('Untitled.md')).not.toBeNull()
  })

  it('refuses a name with a slash without touching the file', async () => {
    const { mock } = await openNew()
    fireEvent.change(title(), { target: { value: 'Grove/Fern' } })
    fireEvent.keyDown(title(), { key: 'Enter' })
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a name without slashes')
    expect(mock.api.realm.renameTextDocumentGuarded).not.toHaveBeenCalled()
  })

  it('keeps the popover open while a pending title cannot be committed', async () => {
    const { panel } = await openNew()
    fireEvent.change(title(), { target: { value: 'Alpha' } })
    await act(async () => { await panel.dismiss() })
    expect(panel.open).toBe(true)
    expect(screen.getByRole('alert')).toHaveTextContent('already exists')
  })
})

describe('new note popover writes', () => {
  it('stops writing after an external edit and says so inline', async () => {
    const { mock, editor } = await openNew()
    await changeOutside(mock, 'Untitled.md', 'Edited elsewhere\n')
    act(() => { editor.options.onChange('Mine') })
    expect(await screen.findByRole('alert')).toHaveTextContent('This note changed elsewhere.')
    const writes = vi.mocked(mock.api.realm.writeFileGuarded).mock.calls.length
    act(() => { editor.options.onChange('Mine, more') })
    await wait(NOTE_SAVE_DELAY + 100)
    expect(vi.mocked(mock.api.realm.writeFileGuarded).mock.calls.length).toBe(writes)
    expect(await mock.api.realm.readFile('Untitled.md')).toBe('Edited elsewhere\n')
  })

  it('flushes a pending write before the popover dismisses', async () => {
    const { mock, editor, panel, created } = await openNew()
    act(() => { editor.options.onChange('Quick note') })
    expect(await mock.api.realm.readFile('Untitled.md')).toBe(created)
    await act(async () => { await panel.dismiss() })
    expect(panel.open).toBe(false)
    expect(await mock.api.realm.readFile('Untitled.md')).toBe(`${created}Quick note`)
    await waitFor(() => expect(editor.destroy).toHaveBeenCalledTimes(1))
  })

  it('flushes on unmount when the popover closes without dismissal', async () => {
    const { mock, editor, panel, created } = await openNew()
    act(() => { editor.options.onChange('Closed directly') })
    act(() => { panel.close() })
    await waitFor(() => expect(editor.destroy).toHaveBeenCalledTimes(1))
    await waitFor(async () => expect(await mock.api.realm.readFile('Untitled.md')).toBe(`${created}Closed directly`))
  })

  it('flushes and closes on Escape in the editor', async () => {
    const { mock, editor, panel, created } = await openNew()
    act(() => { editor.options.onChange('Escaped') })
    await act(async () => { editor.options.onCancel(); await wait(0) })
    await waitFor(() => expect(panel.open).toBe(false))
    expect(await mock.api.realm.readFile('Untitled.md')).toBe(`${created}Escaped`)
  })

  it('flushes and closes the popover when the base unmounts', async () => {
    const { mock, editor, panel, created, unmount } = await openNew()
    act(() => { editor.options.onChange('Before unmount') })
    unmount()
    await waitFor(() => expect(panel.open).toBe(false))
    expect(await mock.api.realm.readFile('Untitled.md')).toBe(`${created}Before unmount`)
  })
})

describe('new note popover Open in tab', () => {
  it('closes the popover first and then opens the note in the current tab', async () => {
    const { mock, editor, panel, created } = await openNew()
    const order: string[] = []
    vi.mocked(mock.api.workspace.openFile).mockImplementation(async () => { order.push(panel.open ? 'open while shown' : 'open after close') })
    act(() => { editor.options.onChange('To the tab') })
    fireEvent.click(screen.getByRole('button', { name: 'Open in tab' }))
    await waitFor(() => expect(mock.api.workspace.openFile).toHaveBeenCalledWith('Untitled.md', undefined, { newTab: false }))
    expect(order).toEqual(['open after close'])
    expect(await mock.api.realm.readFile('Untitled.md')).toBe(`${created}To the tab`)
  })

  it('opens the renamed path', async () => {
    const { mock } = await openNew()
    fireEvent.change(title(), { target: { value: 'Lichen' } })
    fireEvent.click(screen.getByRole('button', { name: 'Open in tab' }))
    await waitFor(() => expect(mock.api.workspace.openFile).toHaveBeenCalledWith('Lichen.md', undefined, { newTab: false }))
  })
})

describe('new note without an anchor', () => {
  it('opens the file as before for a programmatic or detached path', async () => {
    const harness = mount('standalone')
    const hook = renderHook(() => useBaseController({ relPath: 'Plan.base' }))
    cleanups.push(hook.unmount)
    await waitFor(() => expect(hook.result.current.view).toBeTruthy())
    await act(async () => { await hook.result.current.newNote() })
    expect(harness.mock.api.workspace.openFile).toHaveBeenCalledWith('Untitled.md', undefined, { newTab: false })
    await act(async () => { await hook.result.current.newNote(false, undefined, undefined, undefined, { anchor: document.createElement('button') }) })
    expect(harness.mock.api.workspace.openFile).toHaveBeenCalledWith('Untitled 1.md', undefined, { newTab: false })
    expect(harness.mock.api.ui.openPopover).not.toHaveBeenCalled()
  })
})

describe('new note popover from views', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 10, 11, 0))
    forgetCalendarState()
  })
  afterEach(() => { vi.useRealTimers() })

  it('anchors at the clicked Calendar day and at the click point in a time column', async () => {
    const { container, panels, mock } = mount('standalone', CALENDAR, 'Schedule')
    await screen.findByText('December 2026')
    const day = container.querySelector<HTMLElement>('.base-calendar-month .base-calendar-day[data-day="2026-12-22"]')!
    fireEvent.click(day)
    await waitFor(() => expect(panels).toHaveLength(1))
    expect(panels[0].target).toEqual({ anchor: day, align: 'start', gap: 4 })
    act(() => { panels[0].close() })
    fireEvent.click(screen.getByRole('radio', { name: 'Week' }))
    const slot = container.querySelector<HTMLElement>('.base-calendar-column[data-day="2026-12-10"]')!
    fireEvent.click(slot, { clientX: 40, clientY: 300 })
    await waitFor(() => expect(panels).toHaveLength(2))
    expect(panels[1].target).toEqual({ x: 40, y: 300 })
    expect(mock.api.workspace.openFile).not.toHaveBeenCalled()
  })
})

describe('new note popover after a save conflict', () => {
  async function conflicted() {
    const harness = await openNew()
    await changeOutside(harness.mock, 'Untitled.md', '---\nstatus: Done\n---\nEdited elsewhere\n')
    act(() => { harness.editor.options.onChange('Mine') })
    expect(await screen.findByRole('alert')).toHaveTextContent('This note changed elsewhere.')
    act(() => { harness.editor.options.onChange('Mine, more') })
    return harness
  }

  it('refuses an outside click or host Escape while typed text is unsaved', async () => {
    const { mock, panel } = await conflicted()
    await act(async () => { expect(await panel.options!.beforeDismiss!()).toBe(false) })
    await act(async () => { await panel.dismiss() })
    expect(panel.open).toBe(true)
    expect(screen.getByRole('alert')).toHaveTextContent('Your edits here are not saved yet')
    expect(screen.getByRole('button', { name: 'Overwrite' })).toHaveFocus()
    expect(await mock.api.realm.readFile('Untitled.md')).toBe('---\nstatus: Done\n---\nEdited elsewhere\n')
  })

  it('refuses Escape in the editor while typed text is unsaved', async () => {
    const { editor, panel } = await conflicted()
    await act(async () => { editor.options.onCancel(); await wait(10) })
    expect(panel.open).toBe(true)
    expect(editor.destroy).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('This note changed elsewhere.')
  })

  it('refuses Open in tab while typed text is unsaved', async () => {
    const { mock, panel } = await conflicted()
    fireEvent.click(screen.getByRole('button', { name: 'Open in tab' }))
    await act(async () => { await wait(10) })
    expect(panel.open).toBe(true)
    expect(mock.api.workspace.openFile).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Discard my changes' })).toBeInTheDocument()
  })

  it('keeps the popover open when the base unmounts with unsaved text', async () => {
    const { panel, unmount } = await conflicted()
    unmount()
    await act(async () => { await wait(10) })
    expect(panel.open).toBe(true)
  })

  it('overwrites the file against its fresh baseline and then saves normally', async () => {
    const { mock, editor, panel, created } = await conflicted()
    fireEvent.click(screen.getByRole('button', { name: 'Overwrite' }))
    await waitFor(async () => expect(await mock.api.realm.readFile('Untitled.md')).toBe(`${created}Mine, more`))
    expect(screen.queryByRole('alert')).toBeNull()
    act(() => { editor.options.onChange('Mine, saved again') })
    await waitFor(async () => expect(await mock.api.realm.readFile('Untitled.md')).toBe(`${created}Mine, saved again`))
    await act(async () => { await panel.dismiss() })
    expect(panel.open).toBe(false)
  })

  it('keeps the choice when the file changes again before Overwrite', async () => {
    const { mock, panel } = await conflicted()
    vi.mocked(mock.api.realm.writeFileGuarded).mockResolvedValueOnce({ ok: false, reason: 'conflict', current: null })
    fireEvent.click(screen.getByRole('button', { name: 'Overwrite' }))
    await act(async () => { await wait(10) })
    expect(screen.getByRole('alert')).toHaveTextContent('This note changed elsewhere.')
    await act(async () => { await panel.dismiss() })
    expect(panel.open).toBe(true)
  })

  it('discards the typed text by loading the current body, then allows closing', async () => {
    const { mock, editors, panel } = await conflicted()
    fireEvent.click(screen.getByRole('button', { name: 'Discard my changes' }))
    await waitFor(() => expect(editors).toHaveLength(2))
    expect(editors[0].destroy).toHaveBeenCalledTimes(1)
    expect(editors[1].options.initialValue).toBe('Edited elsewhere\n')
    expect(screen.queryByRole('alert')).toBeNull()
    act(() => { editors[1].options.onChange('Edited elsewhere\nAnd here\n') })
    await act(async () => { await panel.dismiss() })
    expect(panel.open).toBe(false)
    expect(await mock.api.realm.readFile('Untitled.md')).toBe('---\nstatus: Done\n---\nEdited elsewhere\nAnd here\n')
  })

  it('keeps a title that cannot be applied during a conflict from closing silently', async () => {
    const { mock, panel } = await openNew()
    await changeOutside(mock, 'Untitled.md', 'Edited elsewhere\n')
    fireEvent.change(title(), { target: { value: 'Bracken' } })
    fireEvent.keyDown(title(), { key: 'Enter' })
    expect(await screen.findByRole('alert')).toHaveTextContent('This note changed elsewhere.')
    await act(async () => { await panel.dismiss() })
    expect(panel.open).toBe(true)
    expect(await mock.api.realm.stat('Bracken.md')).toBeNull()
  })
})

describe.each(PLACES)('new note popover filter notice (%s)', (place) => {
  const notice = "This note doesn't match the filters of this view, so it won't appear here."
  async function openWith(source: string) {
    const harness = mount(place, source)
    const button = await screen.findByRole('button', { name: 'New' })
    await waitFor(() => expect(button).not.toBeDisabled())
    fireEvent.click(button)
    await waitFor(() => expect(harness.editors).toHaveLength(1))
    return { ...harness, editor: harness.editors[0] }
  }

  it('says nothing when the new note matches the view', async () => {
    await openWith('filters: status == "Todo"\nviews:\n  - type: table\n    name: Grove\n    order: [file.name, status]\n')
    expect(screen.queryByText(notice)).toBeNull()
  })

  it('warns when the base filters leave the new note out', async () => {
    await openWith('filters: file.name.startsWith("Fern")\nviews:\n  - type: table\n    name: Grove\n    order: [file.name]\n')
    expect(screen.getByRole('status')).toHaveTextContent(notice)
  })

  it('warns when the view filters leave the new note out', async () => {
    await openWith('views:\n  - type: table\n    name: Grove\n    filters: points > 3\n    order: [file.name, points]\n')
    expect(screen.getByText(notice)).toBeInTheDocument()
  })

  it('updates the notice live when a rename changes whether the note matches', async () => {
    await openWith('views:\n  - type: table\n    name: Grove\n    filters: file.name.startsWith("Fern")\n    order: [file.name]\n')
    expect(screen.getByText(notice)).toBeInTheDocument()
    fireEvent.change(title(), { target: { value: 'Fern walk' } })
    fireEvent.keyDown(title(), { key: 'Enter' })
    await waitFor(() => expect(screen.queryByText(notice)).toBeNull())
    fireEvent.change(title(), { target: { value: 'Moss' } })
    fireEvent.keyDown(title(), { key: 'Enter' })
    await waitFor(() => expect(screen.getByText(notice)).toBeInTheDocument())
  })
})
