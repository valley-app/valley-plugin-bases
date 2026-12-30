import * as React from 'react'
import { act, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PLUGIN_SURFACE_V1 } from '@valley/plugin-sdk'
import { matchesInteropSchema, type InteropValueSchema } from '@valley/plugin-sdk/pluginSchema'
import { BASES_ID, createMockValleyApi, declared } from './harness'
import { declaredCommands, written } from './commandContracts'
import * as plugin from '../src/index'
import * as backend from '../src/backend'
import BaseEditor from '../src/BaseEditor'
import { publisher } from '../src/published'
import type { BaseSession } from '../src/runtime'
import { EMPTY_BASE } from '../src/files'
import manifest from '../manifest.json'
import config from '../config.json'
import en from '../locales/en.json'

const exported = plugin as unknown as Record<string, unknown>
const local = (id: string) => id.replace(`${BASES_ID}/`, '')
const cleanups: (() => unknown)[] = []
afterEach(async () => { await act(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() }); vi.restoreAllMocks() })

describe('package host contracts', () => {
  it.each([
    ['Grove', null, 'Grove/'],
    ['Grove/Fern.md', { size: 20, mtimeMs: 1 }, 'Grove/'],
    ['Fern.md', { size: 20, mtimeMs: 1 }, ''],
    ['', null, '']
  ])('makes New base in the target folder for %s', async (path, info, folder) => {
    const mock = createMockValleyApi()
    cleanups.push(plugin.register(mock.api))
    vi.spyOn(mock.api.realm, 'fileInfo').mockResolvedValue(info)
    expect(config.ui.fileTree).toMatchObject([{ command: 'create', directories: true }])
    expect(await declared('create').revision({ path })).toEqual({ folder: folder.slice(0, -1) })
    expect(await declared('create').preview({ path })).toEqual({ folder: folder.slice(0, -1) })
    expect(await mock.api.commands.execute(`${BASES_ID}:create`, { path })).toEqual({ ok: true, value: { relPath: `${folder}Untitled.base` } })
    expect(await mock.api.realm.readFile(`${folder}Untitled.base`)).toBe(EMPTY_BASE)
    expect(mock.api.workspace.openFile).toHaveBeenCalledWith(`${folder}Untitled.base`)
  })

  it('makes New base from the palette beside the active file, or in the folder a caller names', async () => {
    const mock = createMockValleyApi({ activePath: 'Grove/Fern.md', files: { 'Grove/Fern.md': '# Fern\n' } })
    cleanups.push(plugin.register(mock.api))
    expect(await mock.api.commands.execute(`${BASES_ID}:create`, {})).toEqual({ ok: true, value: { relPath: 'Grove/Untitled.base' } })
    expect(await mock.api.commands.execute(`${BASES_ID}:create`, { folder: '' })).toEqual({ ok: true, value: { relPath: 'Untitled.base' } })
    expect(await mock.api.commands.execute(`${BASES_ID}:create`, { folder: '../Grove' })).toMatchObject({ ok: false })
  })

  it('declares its views, commands, routes and segments, registers none of them at run time, and disposes cleanly', async () => {
    expect(manifest).toMatchObject({ apiVersion: 6, id: BASES_ID, replaces: ['bases'] })
    const mock = createMockValleyApi()
    const blocks = vi.spyOn(mock.api.markdown, 'registerCodeBlockRenderer')
    const dispose = plugin.register(mock.api)
    expect(mock.commands).toEqual([])
    expect(blocks).not.toHaveBeenCalled()
    for (const [id, view] of Object.entries(config.ui.views)) expect(typeof exported[view.export], id).toBe('function')
    for (const id of [config.fileViews['.base'].view, ...config.ui.codeBlocks.map(({ view }) => view), ...config.ui.propertiesSegments.map(({ view }) => view), ...Object.values(config.ui.routes).map(({ view }) => view)]) expect(Object.keys(config.ui.views)).toContain(local(id))
    for (const { id, run, revisionMethod, previewMethod } of declaredCommands) {
      expect(typeof (run.kind === 'backend' ? backend as unknown as Record<string, unknown> : exported)[run.handler!], id).toBe('function')
      if (run.kind === 'view') for (const name of [revisionMethod, previewMethod]) if (name) expect(typeof exported[name], `${id}: ${name}`).toBe('function')
    }
    expect(mock.api.interop.extensions.providers(PLUGIN_SURFACE_V1).map(({ extension }) => extension.id)).toEqual(['bases.editor'])
    await dispose()
    expect(mock.api.interop.extensions.providers(PLUGIN_SURFACE_V1)).toEqual([])
  })

  it('has an English text for every declared label key', () => {
    const keys = [...JSON.stringify(config).matchAll(/"(?:label|description)Key":"([^"]+)"/g)].map(([, key]) => key)
    expect(keys.length).toBeGreaterThan(20)
    for (const key of keys) expect(Object.keys(en), key).toContain(key)
  })

  it('describes every command in at most 120 characters, because a question shows no more of it', () => {
    for (const { id, label, description } of declaredCommands) expect((description ?? label).length, id).toBeLessThanOrEqual(120)
  })

  it('keeps the ids a person has bookmarks, footer choices, New Tab order and Properties order under', () => {
    expect(config.ui.bookmarks.map(({ id }) => id)).toEqual(['bases.editor'])
    expect(config.ui.newTab.map(({ id }) => id)).toEqual(['bases:create'])
    expect(config.ui.footerDetails.map(({ id, items, defaultItems }) => [id, items.map((item) => item.id), defaultItems])).toEqual([['bases-editor', ['base-view', 'results', 'filters', 'group', 'sort', 'view'], ['base-view', 'results', 'view']]])
    expect(config.ui.propertiesSegments.map(({ id, extensions }) => [id, extensions])).toEqual([['bases.filters', ['.base']]])
  })
})

describe('what Valley shows of an open base', () => {
  const fits = (key: string, value: unknown) => matchesInteropSchema(written(config.ui.published.find(({ id }) => id === key)!.schema) as unknown as InteropValueSchema, value)

  it('publishes values that fit their schemas and 64 KB, also for a base with very many and very long views', async () => {
    const views = Array.from({ length: 1500 }, (_, index) => `  - type: table\n    name: ${'Canopy '.repeat(60)}${index}\n`).join('')
    const filters = `filters: ${Array.from({ length: 900 }, (_, index) => `price != ${index}`).join(' && ')}\n`
    const mock = createMockValleyApi({ files: { 'Grove.base': `${filters}views:\n${views}` } })
    cleanups.push(plugin.register(mock.api))
    const mounted = render(<BaseEditor relPath="Grove.base" tab={{ id: 'tab' }} surfaceId="grove" />)
    cleanups.push(mounted.unmount)
    await waitFor(() => expect(mock.readPublished('filters', 'grove')).toBeTruthy())
    for (const key of ['view', 'details', 'filters']) {
      const value = mock.readPublished(key, 'grove')
      expect(fits(key, value), key).toBe(true)
      expect(new TextEncoder().encode(JSON.stringify(value)).byteLength, key).toBeLessThan(65536)
    }
    const { options, value } = (mock.readPublished('details', 'grove') as any).items['base-view']
    expect(options).toHaveLength(200)
    expect(options.map((option: { value: string }) => option.value)).toContain(value)
  })

  it('publishes nothing for an embed or a code block', async () => {
    const mock = createMockValleyApi({ files: { 'Grove.base': EMPTY_BASE, 'Note.md': '![[Grove.base]]\n' } })
    const set = vi.spyOn(mock.api.published, 'set')
    cleanups.push(plugin.register(mock.api))
    const mounted = render(<><BaseEditor relPath="Grove.base" thisPath="Note.md" /><plugin.FenceView code={EMPTY_BASE} context={{ path: 'Note.md' }} /></>)
    cleanups.push(mounted.unmount)
    await waitFor(() => expect(mounted.container.querySelectorAll('.base-toolbar')).toHaveLength(2))
    expect(set).not.toHaveBeenCalled()
    expect(await mock.api.commands.execute(`${BASES_ID}:view-control`, { item: 'view', value: 'source' })).toMatchObject({ ok: false })
  })

  it('shows a base that names only its file, as a link or an older bookmark does, without changing it', async () => {
    const mock = createMockValleyApi({ activePath: 'Grove.base', files: { 'Grove.base': `${EMPTY_BASE}  - type: list\n    name: Second\n` } })
    cleanups.push(plugin.register(mock.api))
    const { extension } = mock.api.interop.extensions.providers(PLUGIN_SURFACE_V1)[0]
    const mounted = render(<BaseEditor relPath="Grove.base" tab={{ id: 'tab' }} surfaceId="grove" />)
    cleanups.push(mounted.unmount)
    const view = () => mock.readPublished('view', 'grove') as { viewName?: string; search?: string }
    await waitFor(() => expect(view()?.viewName).toBe('Table'))
    await act(async () => { await extension.restore({ path: 'Grove.base' } as never, 'Grove.base', { route: true } as never) })
    expect(view()).toMatchObject({ viewName: 'Table' })
    await act(async () => { await extension.restore({ v: 1, path: 'Grove.base', viewName: 'Second', search: 'Fern' } as never, 'Grove.base', { route: true } as never) })
    await waitFor(() => expect(view()).toMatchObject({ viewName: 'Second', search: 'Fern' }))
    expect(mock.api.workspace.openFile).not.toHaveBeenCalled()
    expect(mock.api.realm.writeFileGuarded).not.toHaveBeenCalled()
  })

  it('stays quiet when Valley refuses a value because Bases goes away, and names any other refusal', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const set = vi.fn(), send = publisher({ api: { published: { set } } } as unknown as BaseSession, 'view', 'left')
    for (const refusal of [Object.assign(new Error('Closing'), { code: 'PLUGIN_LIFECYCLE_CHANGE' }), new Error('Plugin session is no longer active'), new Error('Plugin UI channel closed')]) {
      set.mockRejectedValueOnce(refusal)
      send({ refusal: refusal.message })
      await act(async () => {})
    }
    expect(warn).not.toHaveBeenCalled()
    set.mockResolvedValueOnce({ ok: false, reason: 'too large' })
    send({ value: 1 })
    await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce())
    set.mockResolvedValue({ ok: true })
    send({ value: 1 }); send({ value: 1 })
    expect(set).toHaveBeenCalledTimes(5)
  })
})
