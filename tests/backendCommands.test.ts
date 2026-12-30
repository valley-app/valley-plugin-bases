import { describe, expect, it, vi } from 'vitest'
import type { PluginBackendApi, PluginBackendOperationContext } from '@valley/plugin-sdk'
import * as backend from '../src/backend'
import { BASE_CONTENT_LIMIT, BASE_TOKEN_LIMIT } from '../src/backend'
import { commandContracts, commandOutput } from './commandContracts'
import config from '../config.json'

type Baseline = { mtimeMs: number; size: number; hash: string }
type Operation = (input: unknown, context: PluginBackendOperationContext) => Promise<any>

/** The backend as Valley runs it: a registered operation gets `{ input }` and answers `{ value, undo }`, an exported handler gets and answers the bare value. */
function start(initial: Record<string, string> = {}) {
  const files = new Map<string, { content: string; baseline: Baseline }>()
  let revision = 0
  const put = (path: string, content: string): Baseline => { const baseline = { mtimeMs: ++revision, size: content.length, hash: String(revision) }; files.set(path, { content, baseline }); return baseline }
  for (const [path, content] of Object.entries(initial)) put(path, content)
  const realm = {
    read: vi.fn(async (path: string) => files.get(path) ?? { content: '', baseline: null }),
    write: vi.fn(async (path: string, content: string, expected: Baseline | null) =>
      (files.get(path)?.baseline.hash ?? null) === (expected?.hash ?? null) ? { ok: true, baseline: put(path, content) } : { ok: false, reason: 'conflict' })
  }
  const operations = new Map<string, Operation>()
  const api = { realm, rpc: { handle: () => () => {}, handleOperation: (method: string, handler: Operation) => { operations.set(method, handler); return () => operations.delete(method) } } } as unknown as PluginBackendApi
  const dispose = backend.register(api), context = { id: 'operation', api, cancellation: new AbortController().signal } as PluginBackendOperationContext
  const run = async (id: string, input: unknown, ctx = context): Promise<any> => {
    const { command } = commandContracts.find((entry) => entry.command.id === id)!, operation = operations.get(command.run.handler!)
    const result = operation ? await operation({ input }, ctx) : await (backend as unknown as Record<string, Operation>)[command.run.handler!](input, ctx)
    commandOutput(id, operation ? result.value : result)
    return result
  }
  return { files, realm, operations, dispose, context, run, undo: (value: unknown) => operations.get('commandBaseUndo')!(value, context), baseline: (path: string) => files.get(path)!.baseline }
}

describe('Base backend command writes', () => {
  it('preserves YAML fields and refuses a stale baseline without replacing content', async () => {
    const h = start({ 'Forest.base': 'description: preserved\nviews:\n  - type: table\n    name: Before\n' }), original = h.baseline('Forest.base')
    expect(await h.run('file.patch', { path: 'Forest.base', view: 0, patch: { name: 'After' }, expected: original })).toMatchObject({ value: { path: 'Forest.base', baseline: h.baseline('Forest.base') } })
    expect(h.files.get('Forest.base')!.content).toContain('description: preserved')
    expect(h.files.get('Forest.base')!.content).toContain('name: After')
    await expect(h.run('file.write', { path: 'Forest.base', content: 'views: []\n', expected: original })).rejects.toMatchObject({ code: 'REVISION_CONFLICT', outcome: 'not-applied' })
    expect(h.files.get('Forest.base')!.content).toContain('name: After')
    await expect(h.run('file.write', { path: '../Forest.base', content: 'views: []', expected: original })).rejects.toThrow('realm-relative')
    expect(h.realm.write).toHaveBeenCalledTimes(2)
    h.dispose()
  })

  it('returns a serializable receipt and applies its inverse with the committed baseline', async () => {
    const h = start({ 'Forest.base': 'views: []\n' })
    const { undo } = await h.run('file.write', { path: 'Forest.base', content: 'description: New\nviews: []\n', expected: h.baseline('Forest.base') })
    expect(undo).toEqual({ snapshot: { path: 'Forest.base', content: 'views: []\n' }, expectedRevision: h.baseline('Forest.base'), affectedEntities: ['Forest.base'] })
    const inverse = { snapshot: undo.snapshot, execution: { expectedRevision: undo.expectedRevision } }
    await h.undo(inverse)
    expect(h.files.get('Forest.base')!.content).toBe('views: []\n')
    await expect(h.undo(inverse)).rejects.toThrow('changed after')
    h.dispose()
  })

  it('answers every file command with its declared result', async () => {
    const h = start(), path = 'Survey.base'
    expect(await h.run('file.create', { path })).toEqual({ path, baseline: h.baseline(path) })
    expect(await h.run('file.read', { path })).toEqual({ path, content: h.files.get(path)!.content, baseline: h.baseline(path) })
    expect(await h.run('file.write', { path, content: 'description: Survey\nviews: []\n', expected: h.baseline(path) })).toMatchObject({ value: { path }, undo: { affectedEntities: [path] } })
    expect(await h.run('file.patch', { path, patch: { description: 'Revised' }, expected: h.baseline(path) })).toMatchObject({ value: { path }, undo: { affectedEntities: [path] } })
    expect(h.files.get(path)!.content).toContain('Revised')
    h.dispose()
  })

  it('ties an approval to the exact file, whatever its size', async () => {
    const content = `description: ${'canopy '.repeat(3000)}\nviews: []\n`, h = start({ 'Forest.base': content })
    const revision = h.operations.get('commandBaseRevision')!
    expect(content.length).toBeGreaterThan(8192)
    expect(await revision({ input: { path: 'Forest.base' } }, h.context)).toEqual(h.baseline('Forest.base'))
    expect(await revision({ input: { path: 'Missing.base' } }, h.context)).toBeNull()
    await expect(revision({ input: { path: '../Forest.base' } }, h.context)).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    h.dispose()
  })

  it('refuses invalid or missing targets before any effect with a definite not-applied outcome', async () => {
    const original = 'views:\n  - type: table\n    name: Table\n'
    const crowded = `views:\n  - type: table\n    name: Dense\n    order: [${Array.from({ length: BASE_TOKEN_LIMIT / 2 }, () => 'a').join(', ')}]\n`
    expect(crowded.length).toBeLessThan(BASE_CONTENT_LIMIT)
    const h = start({ 'Forest.base': original, 'Crowded.base': crowded }), expected = h.baseline('Forest.base')
    const refused = (id: string, input: unknown, code: string, context = h.context) => expect(h.run(id, input, context)).rejects.toMatchObject({ code, outcome: 'not-applied' })
    await refused('file.read', { path: 'Missing.base' }, 'TARGET_NOT_FOUND')
    await refused('file.read', { path: '../Forest.base' }, 'INVALID_INPUT')
    await refused('file.patch', { path: 'Missing.base', patch: { name: 'X' }, expected }, 'TARGET_NOT_FOUND')
    await refused('file.write', { path: 'Missing.base', content: original, expected }, 'TARGET_NOT_FOUND')
    await refused('file.patch', { path: '/Forest.base', patch: { name: 'X' }, expected }, 'INVALID_INPUT')
    await refused('file.patch', { path: 'Forest.base', patch: ['name'], expected }, 'INVALID_INPUT')
    await refused('file.patch', { path: 'Forest.base', view: 4, patch: { name: 'X' }, expected }, 'TARGET_NOT_FOUND')
    await refused('file.patch', { path: 'Forest.base', patch: { name: 'X' } }, 'REVISION_REQUIRED')
    await refused('file.write', { path: 'Forest.base', content: 'views: [', expected }, 'INVALID_INPUT')
    await refused('file.write', { path: 'Forest.base', content: 'x'.repeat(BASE_CONTENT_LIMIT + 1), expected }, 'RESOURCE_LIMIT')
    await refused('file.write', { path: 'Forest.base', content: crowded, expected }, 'RESOURCE_LIMIT')
    await refused('file.patch', { path: 'Forest.base', patch: { order: Array.from({ length: BASE_CONTENT_LIMIT / 4 }, () => 'file.name') }, expected }, 'RESOURCE_LIMIT')
    await refused('file.patch', { path: 'Crowded.base', patch: { name: 'X' }, expected: h.baseline('Crowded.base') }, 'RESOURCE_LIMIT')
    await refused('file.write', { path: 'Forest.base', content: original }, 'REVISION_REQUIRED')
    await refused('file.create', { path: 'New.base', content: '- not a map\n' }, 'INVALID_INPUT')
    await refused('file.write', { path: 'Forest.base', content: original, expected }, 'CANCELLED', { ...h.context, cancellation: AbortSignal.abort() })
    await expect(h.undo({ snapshot: { path: 'Forest.base', content: 7 }, execution: { expectedRevision: expected } })).rejects.toMatchObject({ code: 'INVALID_INPUT', outcome: 'not-applied' })
    expect(h.realm.write).not.toHaveBeenCalled()
    await refused('file.create', { path: 'Forest.base' }, 'REVISION_CONFLICT')
    expect(h.files.get('Forest.base')!.content).toBe(original)
    h.dispose()
  })

  it('refuses a Base in the realm configuration folder before the host write as not applied', async () => {
    const h = start(), expected = { mtimeMs: 1, size: 1, hash: 'one' }
    for (const [id, input] of [
      ['file.create', { path: '.valley/plugins/data/todo/Survey.base' }],
      ['file.create', { path: '.Valley/Survey.base', content: 'views: []\n' }],
      ['file.write', { path: '.valley/Survey.base', content: 'views: []\n', expected }],
      ['file.patch', { path: '.valley/Survey.base', patch: { name: 'X' }, expected }],
      ['file.read', { path: '.valley/Survey.base' }]
    ] as const) await expect(h.run(id, input)).rejects.toMatchObject({ code: 'PATH_REFUSED', outcome: 'not-applied' })
    expect(h.realm.read).not.toHaveBeenCalled()
    expect(h.realm.write).not.toHaveBeenCalled()
    h.dispose()
  })

  it('declares the command content limit the backend can parse inside one guest turn', () => {
    const limits = JSON.stringify(config).match(/"maxLength":\s*(131072|750000)\b/g) ?? []
    expect(limits.length).toBeGreaterThan(0)
    expect(limits.every(limit => limit.endsWith(String(BASE_CONTENT_LIMIT)))).toBe(true)
  })

  it('restores the exact original bytes on undo even when they were not valid Base YAML', async () => {
    const h = start({ 'Forest.base': 'views: [\n\t broken' })
    const { undo } = await h.run('file.write', { path: 'Forest.base', content: 'views: []\n', expected: h.baseline('Forest.base') })
    expect(h.files.get('Forest.base')!.content).toBe('views: []\n')
    await h.undo({ snapshot: undo.snapshot, execution: { expectedRevision: undo.expectedRevision } })
    expect(h.files.get('Forest.base')!.content).toBe('views: [\n\t broken')
    h.dispose()
  })
})
