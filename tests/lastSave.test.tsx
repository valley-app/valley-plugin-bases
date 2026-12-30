import * as React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import type { MountedPluginView, PluginEditorProvider } from '@valley/plugin-sdk'
import { createMockValleyApi, type MockValleyApi } from './harness'
import BaseEditor from '../src/BaseEditor'
import { register } from '../src/index'
import { initRuntime } from '../src/runtime'
import { baseStore } from '../src/store'
import { createPropertyMutations } from '../src/propertyMutations'

// A tab can be left before the autosave of the last edit fires. Valley takes that save only while the base's editor is
// still registered, so the base saves first and lets go of its editor when the save has answered.

afterEach(() => { cleanup(); vi.restoreAllMocks() })

const base = (name: string): string => `views:\n  - type: table\n    name: ${name}\n    order: [file.name, title]\n`
const note = (title: string): string => `---\ntitle: ${title}\n---\nBody\n`
const view = (mountId: string): MountedPluginView => ({ mountId, generation: 1, area: 'main', paneId: mountId, tabId: mountId, filePath: 'Plants.base', pluginId: 'valley.bases' })
const idle = () => ({ revision: 0, dirty: false, active: true })
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

function watch(mock: MockValleyApi) {
  const order: string[] = []
  const providers = new Map<string, PluginEditorProvider>()
  const { register, save } = mock.api.realm.editors
  mock.api.realm.editors.register = vi.fn((target: MountedPluginView, provider: PluginEditorProvider) => {
    providers.set(target.mountId, provider)
    const off = register(target, provider)
    return () => { order.push(`unregister ${target.mountId}`); off() }
  })
  mock.api.realm.editors.save = vi.fn(async (...args: Parameters<typeof save>) => {
    order.push(`save ${args[0].mountId}`)
    const result = await save(...args)
    order.push(`answered ${args[0].mountId}`)
    return result
  })
  return { order, providers }
}
async function setup() {
  const mock = createMockValleyApi({ manifest: { id: 'valley.bases' }, files: { 'Plants.base': base('Older'), 'Fern.md': note('Older') } })
  const watched = watch(mock)
  const session = initRuntime(mock.api)
  const store = baseStore('Plants.base', undefined, session)
  await store.load()
  return { mock, session, store, ...watched, text: () => mock.api.realm.readFile('Plants.base') }
}

describe('the last save of a base that is left', () => {
  it('saves what was changed last and lets go of the editor only when the save has answered', async () => {
    const { store, order, providers, text } = await setup()
    const state = idle()
    const off = store.attachEditor(view('left'), () => state, () => {})
    store.edit(base('Changed last'), true, view('left'))
    state.active = false; off()
    await vi.waitFor(() => expect(order).toContain('unregister left'))
    expect(order).toEqual(['save left', 'answered left', 'unregister left'])
    expect(await text()).toBe(base('Changed last'))
    expect(await providers.get('left')!.getSnapshot()).toMatchObject({ dirty: false, readiness: 'ready' })
    expect(store.snapshot.error).toBe('')
    await wait(400)
    expect(order).toHaveLength(3)
    expect(() => store.edit(base('Late'), true, view('left'))).toThrow('closed')
    await store.dispose()
  })

  it('waits for a save that is under way, and saves what came after it', async () => {
    const { mock, store, order, text } = await setup()
    let release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    const write = mock.api.realm.writeFileGuarded
    vi.spyOn(mock.api.realm, 'writeFileGuarded').mockImplementationOnce(async (...args) => { await held; return write(...args) })
    const state = idle()
    const off = store.attachEditor(view('left'), () => state, () => {})
    store.edit(base('First'), true, view('left'))
    const first = store.flush()
    await vi.waitFor(() => expect(order).toEqual(['save left']))
    state.active = false; off()
    await wait(50)
    const whileHeld = [...order]
    release(); await first.catch(() => {})
    expect(whileHeld).toEqual(['save left'])
    await vi.waitFor(() => expect(order).toContain('unregister left'))
    expect(order).toEqual(['save left', 'answered left', 'unregister left'])
    expect(await text()).toBe(base('First'))
    await store.dispose()
  })

  it('lets go at once when nothing is left to save', async () => {
    const { store, order } = await setup()
    store.attachEditor(view('left'), idle, () => {})()
    expect(order).toEqual(['unregister left'])
    await store.dispose()
  })

  it('leaves the edits of another open view of the base to that view', async () => {
    const { store, order, text } = await setup()
    const offLeft = store.attachEditor(view('left'), idle, () => {})
    const offRight = store.attachEditor(view('right'), idle, () => {})
    store.edit(base('From the right'), true, view('right'))
    offLeft()
    expect(order).toEqual(['unregister left'])
    await vi.waitFor(async () => expect(await text()).toBe(base('From the right')))
    offRight(); await store.dispose()
  })

  it('keeps the draft without an error when Valley does not take the save any more, and saves it when the base is opened again', async () => {
    const { mock, store } = await setup()
    const unregistered = vi.fn()
    const write = mock.api.realm.writeFileGuarded
    const save = vi.fn(async (_view: MountedPluginView, content: string, expected: Parameters<typeof write>[2]) => write('Plants.base', content, expected))
    save.mockRejectedValueOnce(new Error('This mounted copy is no longer open.'))
    Object.assign(mock.api.realm, { editors: { register: () => unregistered, save } })
    const state = idle()
    const off = store.attachEditor(view('left'), () => state, () => {})
    store.edit(base('Kept'), true, view('left'))
    state.active = false; off()
    await vi.waitFor(() => expect(unregistered).toHaveBeenCalledOnce())
    expect(store.snapshot.error).toBe('')
    expect(await mock.api.realm.readFile('Plants.base')).toBe(base('Older'))
    const offAgain = store.attachEditor(view('again'), idle, () => {})
    await vi.waitFor(async () => expect(await mock.api.realm.readFile('Plants.base')).toBe(base('Kept')))
    expect(store.snapshot.error).toBe('')
    offAgain(); await store.dispose()
  })
})

describe('a base drawn anew in the same tab', () => {
  it('claims the draft of the view it replaced before it saves it', async () => {
    const { mock, store } = await setup()
    const events: string[] = []
    const providers = new Map<string, PluginEditorProvider>()
    const write = mock.api.realm.writeFileGuarded
    const save = vi.fn(async (target: MountedPluginView, content: string, expected: Parameters<typeof write>[2]) => {
      events.push(`save ${target.mountId}`)
      if (target.mountId === 'left') throw new Error('This mounted copy is no longer open.')
      return write('Plants.base', content, expected)
    })
    Object.assign(mock.api.realm, { editors: { register: (target: MountedPluginView, provider: PluginEditorProvider) => {
      providers.set(target.mountId, provider)
      const stop = provider.subscribe(async () => { if ((await provider.getSnapshot()).dirty) events.push(`dirty ${target.mountId}`) }) as () => void
      return () => { stop(); events.push(`unregister ${target.mountId}`) }
    }, save } })
    const state = idle()
    const off = store.attachEditor(view('left'), () => state, () => {})
    store.edit(base('Kept'), true, view('left'))
    events.length = 0
    state.active = false; off()
    const offAgain = store.attachEditor(view('again'), idle, () => {})
    await vi.waitFor(async () => expect(await mock.api.realm.readFile('Plants.base')).toBe(base('Kept')))
    expect(events.indexOf('unregister left')).toBeGreaterThan(events.indexOf('save left'))
    expect(events.slice(events.indexOf('unregister left'), events.indexOf('save again'))).toContain('dirty again')
    expect(store.snapshot.error).toBe('')
    offAgain(); await store.dispose()
  })
})

describe('Discard in the question about a tab that is closed', () => {
  it('drops the draft with its recovery entry, and saves nothing when the view leaves', async () => {
    const { mock, store, order, providers, text } = await setup()
    const state = idle()
    const off = store.attachEditor(view('left'), () => state, () => {})
    store.edit(base('Not wanted'), true, view('left'))
    await vi.waitFor(async () => expect(await mock.api.realm.drafts.read('Plants.base', 'editor')).not.toBeNull())
    await providers.get('left')!.discard!()
    expect(await providers.get('left')!.getSnapshot()).toMatchObject({ dirty: false, readiness: 'ready' })
    expect(store.snapshot.content).toBe(base('Older'))
    state.active = false; off()
    await wait(400)
    expect(order).toEqual(['unregister left'])
    expect(await text()).toBe(base('Older'))
    expect(await mock.api.realm.drafts.read('Plants.base', 'editor')).toBeNull()
    await store.dispose()
  })
})

describe('a property a person has saved when the tab is left', () => {
  it('is written although the base closes while the note is still being read, and a command is not', async () => {
    const { mock, session } = await setup()
    const read = mock.api.realm.readTextDocument
    const hold = () => {
      let release!: () => void
      const held = new Promise<void>(resolve => { release = resolve })
      vi.spyOn(mock.api.realm, 'readTextDocument').mockImplementationOnce(async (...args) => { const result = await read(...args); await held; return result })
      return release
    }
    const person = createPropertyMutations(session, vi.fn())
    let release = hold()
    const saved = person.editProperty('Fern.md', 'title', 'Typed')
    let closed = person.dispose()
    release(); await closed; await saved
    expect(await mock.api.realm.readFile('Fern.md')).toContain('title: Typed')
    const command = createPropertyMutations(session, vi.fn())
    release = hold()
    const revision = (await read('Fern.md'))!.revisionToken
    const refused = command.editProperty('Fern.md', 'title', 'Command', { expectedRevision: revision, beforeEffect: async () => {} }).then(() => 'saved', () => 'closed')
    closed = command.dispose()
    release(); await closed
    expect(await refused).toBe('closed')
    expect(await mock.api.realm.readFile('Fern.md')).toContain('title: Typed')
  })
})

describe('text still open in a cell when its tab is left', () => {
  async function open() {
    const mock = createMockValleyApi({
      manifest: { id: 'valley.bases' },
      files: { 'Plants.base': base('Plants'), 'Fern.md': note('Older') },
      indexEntries: [{ relPath: 'Fern.md', title: 'Fern', kind: 'note' as const, mtimeMs: 1000, frontmatter: { title: 'Older' } }] as never,
    })
    const watched = watch(mock)
    register(mock.api)
    const shown = render(<BaseEditor relPath="Plants.base" mountedView={view('tab')} />)
    const cell = () => shown.container.querySelector<HTMLElement>('[data-row-path="Fern.md"] [data-property="note.title"]')!
    await waitFor(() => expect(cell()).toBeTruthy())
    const type = async (value: string) => {
      act(() => cell().focus())
      fireEvent.keyDown(cell(), { key: 'Enter' })
      await waitFor(() => expect(cell().querySelector('input')).toBeTruthy())
      const input = cell().querySelector('input')!
      act(() => input.focus())
      fireEvent.input(input, { target: { value } })
    }
    return { mock, shown, cell, type, ...watched, title: async () => /title: (.*)/.exec(await mock.api.realm.readFile('Fern.md'))![1] }
  }

  it('writes it to the note and reports nothing unsaved', async () => {
    const opened = await open()
    await opened.type('Typed ä ö ü')
    expect(await opened.providers.get('tab')!.getSnapshot()).toMatchObject({ dirty: true })
    opened.shown.unmount()
    await vi.waitFor(async () => expect(await opened.title()).toBe('Typed ä ö ü'))
    expect(await opened.providers.get('tab')!.getSnapshot()).toMatchObject({ dirty: false, readiness: 'ready' })
  })

  it('writes nothing of it after Discard', async () => {
    const opened = await open()
    await opened.type('Not wanted')
    await act(async () => { await opened.providers.get('tab')!.discard!() })
    opened.shown.unmount()
    await wait(400)
    expect(await opened.title()).toBe('Older')
    expect(opened.order).toEqual(['unregister tab'])
  })

  it('goes on after Discard when the tab stays open', async () => {
    const opened = await open()
    await opened.type('Not wanted')
    await act(async () => { await opened.providers.get('tab')!.discard!() })
    fireEvent.input(opened.cell().querySelector('input')!, { target: { value: 'Wanted' } })
    opened.shown.unmount()
    await vi.waitFor(async () => expect(await opened.title()).toBe('Wanted'))
  })
})
