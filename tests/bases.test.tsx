import * as React from 'react'
import { createPortal } from 'react-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMockValleyApi, declared } from './harness'
import { parse } from 'yaml'
import { PLUGIN_SURFACE_V1 } from '@valley/plugin-sdk'
import BaseEditor from '../src/BaseEditor'
import { FiltersView, register } from '../src/index'
import { initRuntime } from '../src/runtime'
import { baseStore } from '../src/store'
import { changeBase, createBase, EMPTY_BASE, newNoteDefaults, replaceInlineBase } from '../src/files'
import { evaluateBase } from '../src/engine/document'
import { CellValue, PropertyEditor } from '../src/cells'
import { formatFilter } from '../src/menus'

afterEach(() => vi.useRealTimers())

describe('Base documents', () => {
  it('creates a base beside what is there, and takes it back', async () => {
    const mock = createMockValleyApi({ files: { 'Untitled.base': 'keep' } })
    const dispose = register(mock.api)
    try {
      expect(await mock.api.commands.execute('valley.bases:create', {})).toEqual({ ok: true, value: { relPath: 'Untitled 1.base' } })
      expect(await mock.api.realm.readFile('Untitled 1.base')).toBe(EMPTY_BASE)
      await mock.busUndo.at(-1)!.undo()
      expect(await mock.api.realm.stat('Untitled 1.base')).toBeNull()
      expect(await mock.api.realm.readFile('Untitled.base')).toBe('keep')
    } finally { await dispose() }
  })

  it('allows sandbox hydration before a file opens without exposing an incomplete bookmark', async () => {
    const mock = createMockValleyApi({ manifest: { id: 'valley.bases' } })
    const dispose = register(mock.api)
    const provider = mock.api.interop.extensions.providers(PLUGIN_SURFACE_V1)[0].extension
    expect(provider.getSnapshot()).toEqual({ title: 'Bases', view: {} })
    await dispose()
  })

  it('resumes the view captured before a base loaded without asking the realm about a missing path', async () => {
    const mock = createMockValleyApi({ manifest: { id: 'valley.bases' }, files: { 'Test.base': EMPTY_BASE } })
    const dispose = register(mock.api)
    try {
      const provider = mock.api.interop.extensions.providers(PLUGIN_SURFACE_V1)[0].extension
      const info = vi.spyOn(mock.api.realm, 'fileInfo')
      const open = vi.spyOn(mock.api.workspace, 'openFile')
      for (const state of [provider.getSnapshot().view, { path: null }, { path: 'Note.md' }]) await provider.restore(state, 'Test.base', { background: true })
      expect(info).not.toHaveBeenCalled()
      expect(open).not.toHaveBeenCalled()
      await provider.restore({ v: 1, path: 'Test.base', viewName: 'Table', search: '', source: false }, 'Test.base')
      expect(info).toHaveBeenCalledWith('Test.base')
      expect(open).toHaveBeenCalledWith('Test.base')
      await expect(provider.restore({ v: 1, path: 'Gone.base', viewName: 'Table', search: '', source: false }, 'Gone.base')).rejects.toThrow('Base file is unavailable')
    } finally { await dispose() }
  })

  it('shares scoped file refreshes and ignores unrelated saves', async () => {
    const mock = createMockValleyApi({ manifest: { id: 'valley.bases' }, files: { 'Test.base': EMPTY_BASE } })
    initRuntime(mock.api)
    const store = baseStore('Test.base')
    expect(baseStore('Test.base')).toBe(store)
    await waitFor(() => expect(store.snapshot.loaded).toBe(true))
    const read = vi.spyOn(mock.api.realm, 'readFileBaseline')
    mock.emitRealmChanged({ changes: [{ relPath: 'Other.md', kind: 'change' }] })
    expect(read).not.toHaveBeenCalled()
    mock.emitRealmChanged({ changes: [{ relPath: 'Test.base', kind: 'change' }] })
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1))
    await store.load()
    read.mockClear()
    mock.emitRealmChanged({ full: true })
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1))
    store.dispose()
  })

  it('merges changes during a read and never publishes the older base', async () => {
    const mock = createMockValleyApi({ manifest: { id: 'valley.bases' }, files: { 'Test.base': EMPTY_BASE } })
    initRuntime(mock.api)
    const store = baseStore('Test.base')
    await waitFor(() => expect(store.snapshot.loaded).toBe(true))
    const original = store.snapshot.file!
    let complete!: (file: typeof original) => void
    const read = vi.spyOn(mock.api.realm, 'readFileBaseline')
    read.mockImplementationOnce(() => new Promise((resolve) => { complete = resolve }))
    read.mockResolvedValueOnce({ ...original, content: EMPTY_BASE.replace('Table', 'Newest') })
    const published: string[] = []
    store.subscribe(() => published.push(store.snapshot.content))
    const pending = store.load()
    for (let index = 0; index < 20; index++) mock.emitRealmChanged({ changes: [{ relPath: 'Test.base', kind: 'change' }] })
    expect(read).toHaveBeenCalledTimes(1)
    complete({ ...original, content: EMPTY_BASE.replace('Table', 'Stale') })
    await pending
    expect(read).toHaveBeenCalledTimes(2)
    expect(published).toEqual([EMPTY_BASE.replace('Table', 'Newest')])
    store.dispose()
  })

  it('retains an edit made during a pending file read and stops reading after disposal', async () => {
    const mock = createMockValleyApi({ manifest: { id: 'valley.bases' }, files: { 'Test.base': EMPTY_BASE } })
    initRuntime(mock.api)
    const store = baseStore('Test.base')
    await waitFor(() => expect(store.snapshot.loaded).toBe(true))
    const original = store.snapshot.file!
    let complete!: (file: typeof original) => void
    const read = vi.spyOn(mock.api.realm, 'readFileBaseline')
    read.mockImplementationOnce(() => new Promise((resolve) => { complete = resolve }))
    const pending = store.load()
    store.edit(EMPTY_BASE.replace('Table', 'Draft'))
    complete({ ...original, content: EMPTY_BASE.replace('Table', 'External') })
    await pending
    expect(store.snapshot.content).toContain('Draft')
    expect(store.snapshot.file).toEqual(original)
    store.dispose()
    mock.emitRealmChanged({ full: true })
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('creates a real base without replacing an existing file and has guarded undo', async () => {
    const mock = createMockValleyApi({
      manifest: { id: 'valley.bases' },
      files: { 'Untitled.base': 'original' },
    })
    const result = await createBase(mock.api)
    expect(result.value.relPath).toBe('Untitled 1.base')
    expect(await mock.api.realm.readFile('Untitled.base')).toBe('original')
    expect(parse(await mock.api.realm.readFile(result.value.relPath))).toMatchObject({
      views: [{ type: 'table' }],
    })
    expect(mock.api.workspace.openFile).toHaveBeenCalledWith(result.value.relPath)
    expect(result.revert).toBeTruthy()
  })

  it.each(['../escape', '/absolute', 'folder/../escape'])(
    'rejects invalid creation folder %s',
    async (folder) => {
      const mock = createMockValleyApi({ manifest: { id: 'valley.bases' } })
      await expect(createBase(mock.api, folder)).rejects.toThrow('realm folder')
      expect(mock.api.realm.writeFileGuarded).not.toHaveBeenCalled()
    },
  )

  it('edits an inline Base without changing the rest of its note and supports guarded undo', async () => {
    const fence = String.fromCharCode(96).repeat(3)
    const content = '# Review\n\n' + fence + 'base\n' + EMPTY_BASE + fence + '\n\nKeep the rest.\n'
    const mock = createMockValleyApi({ manifest: { id: 'valley.bases' }, files: { 'Review.md': content } })
    initRuntime(mock.api)
    const store = baseStore('Review.md', EMPTY_BASE)
    await waitFor(() => expect(store.snapshot.file).toBeTruthy())
    store.edit(EMPTY_BASE.replace('Table', 'Inline'))
    await store.flush()
    expect(await mock.api.realm.readFile('Review.md')).toBe(content.replace('Table', 'Inline'))
    expect(await mock.undoActions[0].undo()).toMatchObject({ ok: true })
    expect(await mock.api.realm.readFile('Review.md')).toBe(content)
    expect(() => replaceInlineBase(content + content, EMPTY_BASE, 'new')).toThrow('uniquely')
    expect(() => replaceInlineBase(content, 'changed elsewhere', 'new')).toThrow('changed')
    store.dispose()
  })

  it('keeps YAML comments and unknown fields when resizing or configuring a view', () => {
    const source =
      '# Keep this comment\ncustom: preserve\nviews:\n  - name: Table\n    type: table\n    pluginOption: keep\n'
    const result = changeBase(source, 0, { columnSize: { 'file.name': 220 } })
    expect(result).toContain('# Keep this comment')
    expect(parse(result)).toMatchObject({
      custom: 'preserve',
      views: [{ pluginOption: 'keep', columnSize: { 'file.name': 220 } }],
    })
    expect(() => changeBase('views: [', 0, {})).toThrow('Invalid base YAML')
  })

  it('inherits only deterministic filter values when creating a note', () => {
    expect(
      newNoteDefaults(
        [
          {
            and: [
              'file.inFolder("Plants")',
              'status == "active"',
              'price == 12',
              'file.hasTag("plant/fern")',
              { or: ['owner == "A"', 'owner == "B"'] },
            ],
          },
        ],
        'Review.base',
      ),
    ).toEqual({
      folder: 'Plants',
      properties: { status: 'active', price: 12, tags: ['plant/fern'] },
    })
  })

  it('retains a conflicting draft and never overwrites newer disk content', async () => {
    const mock = createMockValleyApi({
      manifest: { id: 'valley.bases' },
      files: { 'Test.base': EMPTY_BASE },
    })
    initRuntime(mock.api)
    const store = baseStore('Test.base')
    await waitFor(() => expect(store.snapshot.loaded).toBe(true))
    store.edit(EMPTY_BASE.replace('Table', 'Draft'))
    vi.mocked(mock.api.realm.writeFileGuarded).mockResolvedValueOnce({
      ok: false,
      reason: 'conflict',
      current: null,
    })
    await expect(store.flush()).rejects.toThrow('draft is preserved')
    await store.load()
    expect(store.snapshot.content).toContain('Draft')
    expect(await mock.api.realm.readFile('Test.base')).toBe(EMPTY_BASE)
  })

  it('undoes and redoes view edits and rejects undo after a newer change', async () => {
    const mock = createMockValleyApi({
      manifest: { id: 'valley.bases' },
      files: { 'Test.base': EMPTY_BASE },
    })
    initRuntime(mock.api)
    const store = baseStore('Test.base')
    await waitFor(() => expect(store.snapshot.loaded).toBe(true))
    store.edit(EMPTY_BASE.replace('Table', 'Renamed'))
    await store.flush()
    expect(mock.undoActions).toHaveLength(1)
    expect(await mock.undoActions[0].undo()).toEqual({ ok: true })
    expect(await mock.api.realm.readFile('Test.base')).toBe(EMPTY_BASE)
    expect(await mock.undoActions[0].redo!()).toEqual({ ok: true })
    expect(await mock.api.realm.readFile('Test.base')).toContain('Renamed')
    store.edit(EMPTY_BASE.replace('Table', 'Newer'))
    expect(await mock.undoActions[0].undo()).toMatchObject({ ok: false })
    store.dispose()
  })

  it('flushes an edit arriving while the first write is in flight before unload completes', async () => {
    const mock = createMockValleyApi({
      manifest: { id: 'valley.bases' },
      files: { 'Test.base': EMPTY_BASE },
    })
    const dispose = register(mock.api)
    const store = baseStore('Test.base')
    await waitFor(() => expect(store.snapshot.loaded).toBe(true))
    const write = vi.mocked(mock.api.realm.writeFileGuarded).getMockImplementation()!
    let finish!: () => void
    const blocked = new Promise<void>((resolve) => {
      finish = resolve
    })
    vi.mocked(mock.api.realm.writeFileGuarded).mockImplementationOnce(async (...args) => {
      await blocked
      return write(...args)
    })
    store.edit(EMPTY_BASE.replace('Table', 'First'))
    const unload = mock.runBeforeUnload()
    await waitFor(() => expect(mock.api.realm.writeFileGuarded).toHaveBeenCalledTimes(1))
    store.edit(EMPTY_BASE.replace('Table', 'Newest'))
    finish()
    await unload
    expect(await mock.api.realm.readFile('Test.base')).toContain('Newest')
    expect(mock.api.realm.writeFileGuarded).toHaveBeenCalledTimes(2)
    dispose()
  })
})

describe('Base source editor', () => {
  it('switches the tab used last from the footer and preserves raw edits across views', async () => {
    const mock = createMockValleyApi({ activePath: 'Test.base', files: { 'Test.base': EMPTY_BASE } })
    vi.spyOn(mock.api.ui, 'registerCatalogs').mockImplementation((catalogs) => {
      vi.spyOn(mock.api.ui, 't').mockImplementation((key) => catalogs.en[key] ?? key)
      return () => {}
    })
    const dispose = register(mock.api)
    const rendered = render(<><BaseEditor relPath="Test.base" tab={{ id: 'left' }} surfaceId="left" /><BaseEditor relPath="Test.base" tab={{ id: 'right' }} surfaceId="right" /></>)
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Table' })).toHaveLength(2))
    const shown = (surface: string) => (mock.readPublished('details', surface) as { items: { view: { value: string } } }).items.view.value
    const show = (value: string) => act(async () => { expect(await mock.api.commands.execute('valley.bases:view-control', { item: 'view', value })).toMatchObject({ ok: true }) })
    fireEvent.pointerDown(rendered.container.querySelectorAll('.base-surface')[1])
    fireEvent.pointerDown(rendered.container.querySelectorAll('.base-surface')[0])
    await waitFor(() => expect(shown('left')).toBe('preview'))
    await show('source')
    await waitFor(() => expect([shown('left'), shown('right')]).toEqual(['source', 'preview']))
    const editor = screen.getByRole('textbox', { name: 'Base source editor' })
    expect(screen.getAllByRole('button', { name: 'Table' })).toHaveLength(1)
    const content = '# Retain this comment\n' + EMPTY_BASE.replace('Table', 'Plants')
    fireEvent.change(editor, { target: { value: content } })
    await act(async () => { await baseStore('Test.base').flush() })
    expect(await mock.api.realm.readFile('Test.base')).toBe(content)
    await show('preview')
    expect(screen.getAllByRole('button', { name: 'Plants' })).toHaveLength(2)
    await show('source')
    fireEvent.change(screen.getByRole('textbox', { name: 'Base source editor' }), { target: { value: 'views: [' } })
    await show('preview')
    expect(screen.getAllByRole('alert').length).toBeGreaterThan(0)
    await show('source')
    expect(screen.getByRole('textbox', { name: 'Base source editor' })).toHaveValue('views: [')
    fireEvent.change(screen.getByRole('textbox', { name: 'Base source editor' }), { target: { value: content } })
    await act(async () => { await baseStore('Test.base').flush() })
    rendered.unmount()
    expect(await mock.api.commands.execute('valley.bases:view-control', { item: 'view', value: 'preview' })).toMatchObject({ ok: false, error: { message: expect.stringContaining('Open the base') } })
    await dispose()
  })

  it('switches the copy whose tab was chosen last, or that opened with the keyboard, without a press on its base', async () => {
    const mock = createMockValleyApi({ activePath: 'Test.base', files: { 'Test.base': EMPTY_BASE.replace('type: table', 'type: list') } })
    const dispose = register(mock.api)
    const frames = ['left', 'right'].map(() => document.body.appendChild(document.createElement('iframe')))
    const windows = frames.map((frame) => frame.contentWindow as Window & typeof globalThis), roots = windows.map((win) => win.document.body.appendChild(win.document.createElement('div')))
    const copy = (id: string, index: number) => createPortal(<BaseEditor relPath="Test.base" tab={{ id }} surfaceId={id} />, roots[index], id)
    const shown = () => ['left', 'right'].map((id) => (mock.readPublished('details', id) as { items: { view: { value: string } } } | undefined)?.items.view.value)
    const show = (value: string) => act(async () => { expect(await mock.api.commands.execute('valley.bases:view-control', { item: 'view', value })).toMatchObject({ ok: true }) })
    const focus = (index: number) => windows[index].dispatchEvent(new windows[index].FocusEvent('focus'))
    // The left copy opens before its file is read, the right one after it.
    const rendered = render(copy('left', 0))
    try {
      await waitFor(() => expect(shown()[0]).toBe('preview'))
      await waitFor(() => expect(roots[0].querySelector('.base-toolbar')).not.toBeNull())
      focus(0)
      // A copy opened beside it has the keyboard before its base is drawn: its window tells of no focus any more.
      const opened = vi.spyOn(windows[1].document, 'hasFocus').mockReturnValue(true)
      rendered.rerender(<>{copy('left', 0)}{copy('right', 1)}</>)
      await waitFor(() => expect(roots[1].querySelector('.base-toolbar')).not.toBeNull())
      opened.mockRestore()
      await show('source')
      await waitFor(() => expect(shown()).toEqual(['preview', 'source']))
      await show('preview')
      await waitFor(() => expect(shown()).toEqual(['preview', 'preview']))
      // A chosen tab gives the focus to the window of its base, to nothing inside it.
      for (const chosen of [0, 1, 0]) {
        fireEvent.pointerDown(roots[1 - chosen].querySelector('.base-surface')!)
        focus(chosen)
        await show('source')
        await waitFor(() => expect(shown()).toEqual(chosen ? ['preview', 'source'] : ['source', 'preview']))
        await show('preview')
        await waitFor(() => expect(shown()).toEqual(['preview', 'preview']))
      }
    } finally { rendered.unmount(); for (const frame of frames) frame.remove(); await dispose() }
  })

  it('changes exactly the view Valley names, never the one used last, and refuses one that is gone', async () => {
    const two = `${EMPTY_BASE.trimEnd()}\n  - type: list\n    name: Second\n`
    const mock = createMockValleyApi({ activePath: 'Test.base', files: { 'Test.base': two, 'Other.base': two } })
    const dispose = register(mock.api), command = declared('view-control')
    const copy = (id: string, path = 'Test.base') => <BaseEditor key={id} relPath={path} tab={{ id: `${id}-tab` }} surfaceId={id} />
    const rendered = render(<>{copy('left')}{copy('right')}{copy('other', 'Other.base')}</>)
    const ids = ['left', 'right', 'other']
    const shown = (item: string) => ids.map((id) => (mock.readPublished('details', id) as { items: Record<string, { value: string }> } | undefined)?.items[item]?.value)
    const change = (item: string, value: string, surfaceId: string) => act(async () => { await command.run(command.parse({ item, value }), { surfaceId }) })
    await waitFor(() => expect(shown('base-view')).toEqual(['0', '0', '0']))
    fireEvent.pointerDown(rendered.container.querySelectorAll('.base-surface')[0])
    const expected = { 'base-view': ['0', '0', '0'], view: ['preview', 'preview', 'preview'] }
    for (const [index, id] of ids.entries()) for (const [item, value] of [['base-view', '1'], ['view', 'source']] as const) {
      const others = ids.filter((other) => other !== id), before = await Promise.all(others.map((surfaceId) => command.revision({ item, value }, { surfaceId })))
      const own = await command.revision({ item, value }, { surfaceId: id })
      await change(item, value, id)
      expected[item][index] = value
      await waitFor(() => expect(shown(item)).toEqual(expected[item]))
      expect(await command.revision({ item, value }, { surfaceId: id })).not.toBe(own)
      expect(await Promise.all(others.map((surfaceId) => command.revision({ item, value }, { surfaceId })))).toEqual(before)
    }
    rendered.rerender(<>{copy('left')}{copy('other', 'Other.base')}</>)
    expect(await command.revision({ item: 'view', value: 'preview' }, { surfaceId: 'right' })).toBeNull()
    await expect(command.run({ item: 'view', value: 'preview' }, { surfaceId: 'right' })).rejects.toMatchObject({ code: 'TARGET_REPLACED', outcome: 'not-applied' })
    expect(shown('view')[0]).toBe('source')
    rendered.unmount()
    await dispose()
  })
})

describe('Base details in the footer, Info and the Filters tab', () => {
  const PLANTS = [
    'filters: price > 0',
    'views:',
    '  - type: table',
    '    name: Cheap',
    '    filters:',
    '      and:',
    '        - price < 20',
    '        - or:',
    '            - done == true',
    '            - not:',
    '                - price > 15',
    '    groupBy:',
    '      property: done',
    '      direction: DESC',
    '    sort:',
    '      - property: price',
    '        direction: ASC',
    '    order: [file.name, price]',
    '  - type: list',
    '    name: Everything',
    '    order: [file.name]',
    '',
  ].join('\n')
  const NOTES = { 'Fern.md': { price: 12, done: false }, 'Oak.md': { price: 30, done: true }, 'Moss.md': { price: 18, done: false } }

  function mount() {
    const mock = createMockValleyApi({
      activePath: 'Plants.base',
      files: { 'Plants.base': PLANTS, ...Object.fromEntries(Object.keys(NOTES).map(path => [path, `# ${path}\n`])) },
      indexEntries: Object.entries(NOTES).map(([relPath, frontmatter], index) => ({ relPath, title: relPath.replace(/\.md$/, ''), kind: 'note' as const, mtimeMs: 1000 + index, frontmatter })),
    })
    vi.spyOn(mock.api.ui, 'registerCatalogs').mockImplementation((catalogs) => {
      vi.spyOn(mock.api.ui, 't').mockImplementation((key, params) => (catalogs.en[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String((params as Record<string, unknown> | undefined)?.[name] ?? '')))
      return () => {}
    })
    const menu = vi.spyOn(mock.api.ui, 'openMenu').mockResolvedValue(null as never)
    const dispose = register(mock.api)
    const editor = render(<BaseEditor relPath="Plants.base" tab={{ id: 'tab-1' }} surfaceId="plants" />)
    const surface = mock.api.interop.extensions.providers(PLUGIN_SURFACE_V1)[0].extension
    const published = (key: string) => mock.readPublished(key, 'plants') as any
    const pick = (label: string) => {
      const items = menu.mock.calls.at(-1)![0] as Array<{ label: string; onSelect: () => void }>
      const item = items.find(entry => entry.label === label)
      if (!item) throw new Error(`No menu item ${label}`)
      act(() => { item.onSelect() })
    }
    return { mock, dispose, editor, surface, published, pick }
  }

  it('describes the open view, its results, filters, grouping and sort and switches views from the footer', async () => {
    const { mock, dispose, editor, surface, published } = mount()
    expect(surface.getSnapshot('Plants.base').filePath).toBe('Plants.base')
    expect(surface.getSnapshot('Other.base').filePath).toBeUndefined()
    const items = () => published('details').items
    const control = (item: string, value: string) => act(async () => mock.api.commands.execute('valley.bases:view-control', { item, value }))
    await waitFor(() => expect(items().results).toMatchObject({ value: 1, text: '1 result' }))
    expect(surface.getSnapshot('Plants.base')).toMatchObject({ title: 'Plants.base', filePath: 'Plants.base', view: { viewName: 'Cheap' } })
    expect(published('view')).toEqual({ title: 'Plants.base', v: 1, path: 'Plants.base', viewName: 'Cheap', search: '', source: false })
    expect(items()['base-view']).toEqual({ value: '0', text: 'Cheap', options: [{ value: '0', label: 'Cheap' }, { value: '1', label: 'Everything' }] })
    expect(items().filters).toMatchObject({ value: 4, text: '4 filters', visual: { kind: 'icon' } })
    expect(items().group.text).toMatch(/done ↓$/)
    expect(items().sort.text).toMatch(/price ↑$/)
    expect(items().view.value).toBe('preview')
    expect(await control('base-view', '1')).toEqual({ ok: true, value: null })
    await waitFor(() => expect(items().results).toMatchObject({ value: 3, text: '3 results' }))
    expect(items()['base-view']).toMatchObject({ value: '1', text: 'Everything' })
    expect(items().filters).toMatchObject({ value: 1, text: '1 filter' })
    expect(items().group).toEqual({ available: false })
    expect(items().sort).toEqual({ available: false })
    expect(published('view').viewName).toBe('Everything')
    expect(screen.getByRole('button', { name: 'Everything' })).toBeTruthy()
    for (const [item, value] of [['base-view', '7'], ['base-view', 'Cheap'], ['view', 'board']]) expect(await control(item, value)).toMatchObject({ ok: false })
    expect(items()['base-view'].value).toBe('1')
    editor.unmount()
    await dispose()
  })

  it('shows every filter of the active view in the Filters tab, switches views there and edits the file', async () => {
    const { mock, dispose, editor, published, pick } = mount()
    await screen.findByText('1 result')
    await waitFor(() => expect(published('filters')).toEqual([
      expect.objectContaining({ id: 'view', value: '0', readOnly: true }),
      expect.objectContaining({ id: 'results', value: 1 }),
      expect.objectContaining({ id: 'all-views', value: 'price > 0' }),
      expect.objectContaining({ id: 'this-view', value: 'price < 20 and (done == true or not (price > 15))' }),
    ]))
    const other = render(<FiltersView subject={{ relPath: 'Other.base', kind: 'base' }} />)
    expect(other.container).toHaveTextContent('Open this base in a tab to see its filters.')
    other.unmount()
    const panel = render(<FiltersView subject={{ relPath: 'Plants.base', kind: 'base', mountedView: { mountId: 'unknown', tabId: 'tab-1' } as never }} />)
    const root = panel.container.querySelector('.base-filter-panel') as HTMLElement
    const all = within(root).getByRole('region', { name: 'All views' })
    const view = within(root).getByRole('region', { name: 'This view' })
    expect(within(all).getAllByRole('button', { name: 'Remove filter' })).toHaveLength(1)
    expect(view.querySelectorAll('.base-filter-row')).toHaveLength(3)
    expect(view.querySelector('.base-badge')).toHaveTextContent('3')
    expect(view.querySelectorAll('.base-filter-group').length).toBeGreaterThan(1)
    expect(within(root).getByRole('status')).toHaveTextContent('1 result')
    fireEvent.click(within(root).getByRole('button', { name: 'Views' }))
    pick('Everything')
    await waitFor(() => expect(within(root).getByRole('status')).toHaveTextContent('3 results'))
    expect(screen.getAllByRole('button', { name: 'Everything' }).length).toBeGreaterThan(0)
    expect(within(root).getByRole('region', { name: 'This view' }).querySelector('.base-badge')).toHaveTextContent('0')
    fireEvent.click(within(within(root).getByRole('region', { name: 'All views' })).getByRole('button', { name: 'Remove filter' }))
    await waitFor(async () => expect(parse(await mock.api.realm.readFile('Plants.base')).filters).toBeUndefined())
    expect(parse(await mock.api.realm.readFile('Plants.base')).views[0].filters).toBeTruthy()
    editor.unmount()
    await waitFor(() => expect(within(panel.container).getByRole('status')).toHaveTextContent('Open this base in a tab to see its filters.'))
    panel.unmount()
    await dispose()
  }, 20_000)

  it('writes filter trees as one readable line', () => {
    expect(formatFilter(undefined)).toBe('')
    expect(formatFilter('a > 1')).toBe('a > 1')
    expect(formatFilter({ and: ['a', 'b'] })).toBe('a and b')
    expect(formatFilter({ or: ['a', { and: ['b', 'c'] }] })).toBe('a or (b and c)')
    expect(formatFilter({ not: ['a'] })).toBe('not (a)')
    expect(formatFilter({ not: ['a', 'b'] })).toBe('not (a or b)')
    expect(formatFilter({ not: [{ and: ['a', 'b'] }] })).toBe('not (a and b)')
    expect(formatFilter({ and: [{ or: [] }, 'x'] })).toBe('x')
  })
})

describe('Base editor', () => {
  function presentPopovers(mock: ReturnType<typeof createMockValleyApi>) {
    vi.spyOn(mock.api.ui, 'openPopover').mockImplementation((content, _target, options) => new Promise((resolve) => {
      const panel = render(<div role="dialog" aria-label={options?.ariaLabel}>{content({ close })}</div>)
      function close() { queueMicrotask(() => panel.unmount()); resolve() }
    }))
  }

  function mount(
    source = 'views:\n  - type: table\n    name: Table\n    order: [file.name, price, done]\n',
    props: { viewName?: string; thisPath?: string } = {},
  ) {
    const mock = createMockValleyApi({
      manifest: { id: 'valley.bases' },
      files: {
        'Test.base': source,
        'Fern.md': '---\nprice: 12\ndone: false\n---\n# Fern\n',
      },
      indexEntries: [
        {
          relPath: 'Fern.md',
          title: 'Fern',
          kind: 'note',
          mtimeMs: 1000,
          frontmatter: { price: 12, done: false },
        },
      ],
    })
    vi.spyOn(mock.api.ui, 'registerCatalogs').mockImplementation((catalogs) => {
      vi.spyOn(mock.api.ui, 't').mockImplementation((key) => catalogs.en[key] ?? key)
      return () => {}
    })
    register(mock.api)
    presentPopovers(mock)
    return { mock, ...render(<BaseEditor relPath="Test.base" {...props} />) }
  }

  const popover = (container: HTMLElement): HTMLElement => {
    const node = container.ownerDocument.querySelector('.base-popover')
    if (!(node instanceof HTMLElement)) throw new Error('No open menu')
    return node
  }
  const priceCell = async (): Promise<HTMLElement> => (await screen.findByText('12')).closest('.base-td') as HTMLElement

  it('renders the same model in a file and a note context', async () => {
    const { mock } = mount(
      'formulas:\n  context: this.file.name\nviews:\n  - type: table\n    name: Table\n    order: [file.name, formula.context]\n',
    )
    expect(await screen.findByText('Test.base')).toBeTruthy()
    const inline = render(
      <BaseEditor
        relPath="Test.base"
        thisPath="Review.md"
        source={'formulas:\n  context: this.file.name\nviews:\n  - type: list\n    name: List\n    order: [formula.context]'}
      />,
    )
    expect(await inline.findAllByText(/Review/)).not.toHaveLength(0)
    expect(mock.api.realm.writeFileGuarded).not.toHaveBeenCalled()
  })

  it('highlights the displayed view in the view menu', async () => {
    const { container } = mount(
      'views:\n  - type: table\n    name: Context\n    order: [file.name]\n  - type: table\n    name: Same date\n    order: [file.name]\n  - type: table\n    name: Backlinks\n    order: [file.name]\n',
      { viewName: 'Backlinks' },
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Backlinks' }))
    const menu = await waitFor(() => popover(container))
    const selected = within(menu).getByRole('button', { name: 'Backlinks' })
    expect(selected).toHaveAttribute('aria-current', 'true')
    expect(selected.closest('.base-view-row')).toHaveClass('is-active')
    expect(within(menu).getByRole('button', { name: 'Context' })).not.toHaveAttribute('aria-current')
  })

  it('clears a view search and keeps focus in the popup', async () => {
    const { container } = mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Table' }))
    const menu = await waitFor(() => popover(container))
    const search = within(menu).getByRole('textbox', { name: 'Search' })
    fireEvent.change(search, { target: { value: 'missing' } })
    expect(within(menu).getByRole('status')).toHaveTextContent('No results')
    fireEvent.click(within(menu).getByRole('button', { name: 'Clear' }))
    expect(search).toHaveValue('')
    expect(search).toHaveFocus()
    expect(within(menu).getByRole('button', { name: 'Table' })).toBeTruthy()
  })

  it('reopens a popup after the host dismisses it and closes it on unmount', async () => {
    const { mock, unmount } = mount()
    let dismiss!: () => void
    vi.mocked(mock.api.ui.openPopover).mockImplementation((_render, _target, _options) => new Promise((resolve) => { dismiss = resolve }))
    const anchor = await screen.findByRole('button', { name: 'Table' })
    fireEvent.click(anchor)
    expect(mock.api.ui.openPopover).toHaveBeenCalledWith(expect.any(Function), { anchor, align: 'start', gap: 4 }, expect.objectContaining({ width: 260, ariaLabel: 'Table' }))
    await act(async () => dismiss())
    const close = vi.fn()
    vi.mocked(mock.api.ui.openPopover).mockImplementation((content) => { content({ close }); return new Promise(() => {}) })
    fireEvent.click(anchor)
    expect(mock.api.ui.openPopover).toHaveBeenCalledTimes(2)
    unmount()
    expect(close).toHaveBeenCalledOnce()
  })

  it('keeps a manual view during index refreshes and follows a requested view moved within the same view count', async () => {
    const mock = createMockValleyApi({ manifest: { id: 'valley.bases' } })
    presentPopovers(mock)
    initRuntime(mock.api)
    const source = (names: string[]): string => `views:\n${names.map((name) => `  - type: table\n    name: ${name}\n    order: [file.name]\n`).join('')}`
    const editor = render(<BaseEditor relPath="Test.base" source={source(['First', 'Second', 'Third'])} viewName="Second" />)
    fireEvent.click(await within(editor.container).findByRole('button', { name: 'Second' }))
    fireEvent.click(within(await waitFor(() => popover(editor.container))).getByRole('button', { name: 'Third' }))
    expect(within(editor.container).getByRole('button', { name: 'Third' })).toBeTruthy()
    act(() => mock.emitState({ indexEntries: [] }))
    expect(within(editor.container).getByRole('button', { name: 'Third' })).toBeTruthy()
    editor.rerender(<BaseEditor relPath="Test.base" source={source(['Second', 'First', 'Third'])} viewName="Second" />)
    expect(await within(editor.container).findByRole('button', { name: 'Second' })).toBeTruthy()
  })

  it('writes numeric and checkbox cells into frontmatter while preserving body text', async () => {
    const { mock } = mount()
    fireEvent.click(await priceCell())
    const input = screen.getByRole('textbox', { name: 'price' })
    fireEvent.change(input, { target: { value: '18.5' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(async () => expect(await mock.api.realm.readFile('Fern.md')).toContain('price: 18.5'))
    fireEvent.click(screen.getByRole('checkbox', { name: 'done' }))
    await waitFor(async () => expect(await mock.api.realm.readFile('Fern.md')).toContain('done: true'))
    expect(await mock.api.realm.readFile('Fern.md')).toContain('# Fern')
  })

  it('edits a date cell in the shared date picker and writes the picked day', async () => {
    const mock = createMockValleyApi({
      manifest: { id: 'valley.bases' },
      files: {
        'Test.base': 'views:\n  - type: table\n    name: Table\n    order: [file.name, due]\n',
        'Fern.md': '---\ndue: 2026-11-12\n---\n# Fern\n',
      },
      indexEntries: [{ relPath: 'Fern.md', title: 'Fern', kind: 'note', mtimeMs: 1000, frontmatter: { due: '2026-11-12' } }],
    })
    register(mock.api)
    presentPopovers(mock)
    render(<BaseEditor relPath="Test.base" />)
    const cell = (await screen.findByText((_, node) => node?.classList.contains('base-cell-text') === true && /2026|12/.test(node.textContent ?? ''))).closest('.base-td') as HTMLElement
    fireEvent.click(cell)
    await waitFor(() => expect(mock.pickers).toHaveLength(1))
    expect(mock.pickers[0]).toMatchObject({ kind: 'datetime', options: { mode: 'date', value: '2026-11-12', signal: expect.any(AbortSignal) } })
    await act(async () => mock.pickers[0].resolve('2026-11-20'))
    await waitFor(async () => expect(await mock.api.realm.readFile('Fern.md')).toContain('due: 2026-11-20'))
    expect(await mock.api.realm.readFile('Fern.md')).toContain('# Fern')
  })

  it('rejects invalid numeric input without corrupting frontmatter', async () => {
    const { mock } = mount()
    fireEvent.click(await priceCell())
    const input = screen.getByRole('textbox', { name: 'price' })
    fireEvent.change(input, { target: { value: 'not a number' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(await screen.findByRole('alert')).toHaveTextContent('valid number')
    fireEvent.blur(input)
    expect(mock.api.realm.writeFileGuarded).not.toHaveBeenCalled()
    expect(await mock.api.realm.readFile('Fern.md')).toContain('price: 12')
  })

  it('undoes a property edit without overwriting a later note change', async () => {
    const { mock } = mount()
    fireEvent.click(await priceCell())
    const input = screen.getByRole('textbox', { name: 'price' })
    fireEvent.change(input, { target: { value: '18' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(mock.undoActions).toHaveLength(1))
    await act(async () => {
      expect(await mock.undoActions[0].undo()).toMatchObject({ ok: true })
    })
    expect(await mock.api.realm.readFile('Fern.md')).toContain('price: 12')
    await act(async () => {
      expect(await mock.undoActions[0].redo!()).toMatchObject({ ok: true })
    })
    const current = await mock.api.realm.readFileBaseline('Fern.md')
    await mock.api.realm.writeFileGuarded('Fern.md', current!.content + 'Later change', current!.baseline)
    expect(await mock.undoActions[0].undo()).toMatchObject({ ok: false })
  })

  it('renders sanitized HTML and shows NaN for an undefined division', async () => {
    const { container } = mount(
      `formulas:\n  rich: 'html("<b>Bold</b><img src=x onerror=alert(1)><script>alert(1)</script>")'\n  invalid: 0 / 0\nviews:\n  - type: table\n    name: Table\n    order: [formula.rich, formula.invalid]\n`,
    )
    await waitFor(() => expect(container.querySelector('b')?.textContent).toBe('Bold'))
    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('.base-value-html img')?.hasAttribute('onerror')).toBe(false)
    expect(screen.getAllByText('NaN')).not.toHaveLength(0)
  })

  it('shows non-finite numbers and a shortened list from the host marker', () => {
    const mock = createMockValleyApi({ manifest: { id: 'valley.bases' } })
    vi.spyOn(mock.api.ui, 'registerCatalogs').mockImplementation((catalogs) => {
      vi.spyOn(mock.api.ui, 't').mockImplementation((key, params) => (catalogs.en[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String(params?.[name] ?? '')))
      return () => {}
    })
    register(mock.api)
    const entry = {
      relPath: 'Fern.md', title: 'Fern', kind: 'note', mtimeMs: 1, ctimeMs: 1, size: 1, aliases: [], links: [], linkPaths: [], embedPaths: [], tags: [],
      frontmatter: { yinf: 'Infinity', yninf: '-Infinity', biglist: [3, 1, 2], words: ['a', 'b'] },
      frontmatterCodec: { numbers: [{ path: ['yinf'], value: 'Infinity' }, { path: ['yninf'], value: '-Infinity' }], truncated: [{ path: ['biglist'], length: 10000 }, { path: ['words'], length: 40 }] },
    }
    const row = evaluateBase('formulas:\n  plus: yinf + 1\nviews:\n  - type: table\n    name: Table\n    order: [yinf, yninf, biglist, words, formula.plus]\n', 'Test.base', [entry as never]).views[0].rows[0]
    const actions = { resolveLink: () => null, openFile: () => {} }
    const editor = (key: string) => <PropertyEditor widget={row.widgets[key]} value={row.raw[key]} label={key} readonly={false} actions={actions} onSave={async () => {}} editing={false} onEditingChange={() => {}} />
    const { container } = render(<div>{editor('note.yinf')}{editor('note.yninf')}{editor('note.biglist')}{editor('note.words')}<CellValue cell={row.cells['formula.plus']} actions={actions} /><CellValue cell={row.cells['note.biglist']} actions={actions} /></div>)
    expect(screen.getAllByText('∞')).toHaveLength(2)
    expect(screen.getByText('-∞')).toBeTruthy()
    expect(container.textContent).not.toMatch(/Infinity/)
    expect(screen.getAllByText('… list truncated at 3 of 10000')).toHaveLength(2)
    expect(screen.getByText('… list truncated at 2 of 40')).toBeTruthy()
    expect(container.querySelectorAll('.base-pill')).toHaveLength(2)
    expect(container.querySelectorAll('.base-pill-remove')).toHaveLength(0)
  })

  it('saves a completed pointer resize and discards a cancelled one', async () => {
    const { mock } = mount()
    const resize = await screen.findByRole('separator', { name: 'Resize column name' })
    const start = Number(resize.getAttribute('aria-valuenow'))
    fireEvent.pointerDown(resize, { button: 0, pointerId: 1, clientX: 100 })
    fireEvent.pointerMove(resize, { pointerId: 1, clientX: 140 })
    fireEvent.pointerUp(resize, { pointerId: 1, clientX: 140 })
    await act(async () => {
      await baseStore('Test.base').flush()
    })
    expect(parse(await mock.api.realm.readFile('Test.base')).views[0].columnSize['file.name']).toBe(start + 40)
    const saved = await screen.findByRole('separator', { name: 'Resize column name' })
    fireEvent.pointerDown(saved, { button: 0, pointerId: 2, clientX: 100 })
    fireEvent.pointerMove(saved, { pointerId: 2, clientX: 180 })
    fireEvent.pointerCancel(saved, { pointerId: 2 })
    await waitFor(() => expect(saved.getAttribute('aria-valuenow')).toBe(String(start + 40)))
    expect(mock.undoActions).toHaveLength(1)
  })

  it('cancels a cell edit without saving and keeps arrow keys in the input', async () => {
    const { mock } = mount()
    fireEvent.click(await priceCell())
    const input = screen.getByRole('textbox', { name: 'price' })
    fireEvent.change(input, { target: { value: '99' } })
    fireEvent.keyDown(input, { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(input)
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(mock.api.realm.writeFileGuarded).not.toHaveBeenCalled()
  })

  it('persists keyboard column resizing and survives a remount', async () => {
    const { mock, unmount } = mount()
    const resize = await screen.findByRole('separator', { name: 'Resize column name' })
    const start = Number(resize.getAttribute('aria-valuenow'))
    fireEvent.keyDown(resize, { key: 'ArrowRight' })
    await act(async () => {
      await baseStore('Test.base').flush()
    })
    expect(parse(await mock.api.realm.readFile('Test.base')).views[0].columnSize['file.name']).toBe(start + 10)
    unmount()
    render(<BaseEditor relPath="Test.base" />)
    expect((await screen.findByRole('separator', { name: 'Resize column name' })).getAttribute('aria-valuenow')).toBe(String(start + 10))
  })

  it('renders summaries and filters visible rows with search', async () => {
    const { container } = mount(
      'views:\n  - type: table\n    name: Table\n    order: [file.name, price]\n    summaries:\n      price: Sum\n',
    )
    await waitFor(() => expect(container.querySelector('.base-table-footer .base-summary-content')?.textContent).toBe('Sum12'))
    fireEvent.click(screen.getByRole('button', { name: 'Search' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Search' }), {
      target: { value: 'unknown' },
    })
    await waitFor(() => expect(screen.queryByText('Fern')).toBeNull())
    expect(screen.getByText(/^Showing/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(await screen.findByText('Fern')).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Search' })).toHaveFocus()
  })
})
