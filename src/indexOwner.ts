import { createIndexObserver } from '@valley/plugin-sdk'
import type { IndexEntry } from '@valley/plugin-sdk/types'
import type { BaseSession } from './runtime'

type ObservedEntry = ReturnType<ReturnType<typeof createIndexObserver>['getSnapshot']>['entries'][number]
const lookups = new WeakMap<readonly ObservedEntry[], Map<string, ObservedEntry[]>>()
/** Entries by every lowercased name a link may use (path, title, file name, alias, each with and without its extension), in index order. */
function lookup(entries: readonly ObservedEntry[]): Map<string, ObservedEntry[]> {
  let names = lookups.get(entries)
  if (names) return names
  names = new Map()
  for (const entry of entries) {
    const keys = new Set<string>()
    for (const value of [entry.relPath, entry.title ?? '', entry.relPath.split('/').at(-1)!, ...(entry.aliases ?? [])]) keys.add(value.toLowerCase()).add(value.replace(/\.[^./]+$/, '').toLowerCase())
    for (const key of keys) { const list = names.get(key); if (list) list.push(entry); else names.set(key, [entry]) }
  }
  lookups.set(entries, names)
  return names
}

const NOTE_EXTENSION = /\.(?:md|markdown)$/i
const resolutions = new WeakMap<readonly ObservedEntry[], Map<string, string | null>>()
export interface LinkSuggestion { name: string; folder: string; path: string; link: string }

export function createBaseIndex(session: BaseSession) {
  // Link occurrences came with insertMarkdown (SDK 8.15); an older host refuses a scope that names them.
  const occurrences = typeof (session.api.workspace as { insertMarkdown?: unknown } | undefined)?.insertMarkdown === 'function'
  const index = createIndexObserver(session.api, { fields: ['title', 'aliases', 'frontmatter', 'excluded', 'tags', 'links', 'linkPaths', 'embedPaths', ...(occurrences ? ['linkOccurrences', 'embedOccurrences'] as const : []), 'size', 'ctimeMs', 'mtimeMs'] })
  let source = index.getSnapshot().entries
  let entries: IndexEntry[] = []
  let disposal: Promise<void> | undefined
  let waiting: { promise: Promise<void>; resolve(): void; reject(error: Error): void } | undefined
  const offIndex = index.subscribe(() => {
    const snapshot = index.getSnapshot()
    if (snapshot.status === 'ready') { waiting?.resolve(); waiting = undefined }
    if (snapshot.status === 'error') { waiting?.reject(new Error(snapshot.error ?? 'The base index is unavailable.')); waiting = undefined }
  })
  let offSession = (): void => {}
  const owner = {
    getSnapshot: index.getSnapshot,
    /** The file a link names: an exact path, then a path ending in a folder-qualified name, then among files of that name the one in `from`'s folder, then the shortest path; notes before other files. */
    resolve(reference: string, from = ''): string | null {
      if (!session.isActive() || disposal) return null
      const wanted = reference.trim().replace(/^\.?\//, '').toLowerCase()
      if (!wanted) return null
      const entries = index.getSnapshot().entries
      const folder = from.includes('/') ? from.slice(0, from.lastIndexOf('/')).toLowerCase() : ''
      let cache = resolutions.get(entries)
      if (!cache) resolutions.set(entries, cache = new Map())
      const key = `${folder}\0${wanted}`
      if (cache.has(key)) return cache.get(key)!
      let matches = lookup(entries).get(wanted) ?? []
      const exact = matches.find(entry => { const path = entry.relPath.toLowerCase(); return path === wanted || NOTE_EXTENSION.test(path) && path.replace(NOTE_EXTENSION, '') === wanted })
      if (!exact && wanted.includes('/')) {
        const suffixed = entries.filter(entry => { const path = entry.relPath.toLowerCase(); return path.endsWith(`/${wanted}`) || NOTE_EXTENSION.test(path) && path.replace(NOTE_EXTENSION, '').endsWith(`/${wanted}`) })
        if (suffixed.length) matches = suffixed
      }
      const rank = (entry: ObservedEntry): number => (NOTE_EXTENSION.test(entry.relPath) ? 0 : 2) + (entry.relPath.toLowerCase().slice(0, Math.max(0, entry.relPath.lastIndexOf('/'))) === folder ? 0 : 1)
      const target = exact ?? [...matches].sort((a, b) => rank(a) - rank(b) || a.relPath.length - b.relPath.length || (a.relPath < b.relPath ? -1 : 1))[0]
      cache.set(key, target?.relPath ?? null)
      return target?.relPath ?? null
    },
    /** Up to `limit` realm files for a `[[` link: exact names first, then names starting with the query, then names, titles and paths containing it; shortest names first. */
    suggest(query: string, limit = 8): LinkSuggestion[] {
      if (!session.isActive() || disposal) return []
      const wanted = query.trim().toLowerCase()
      const entries = index.getSnapshot().entries
      const best: Array<{ score: number; length: number; entry: ObservedEntry; name: string }> = []
      for (const entry of entries) {
        const file = entry.relPath.slice(entry.relPath.lastIndexOf('/') + 1)
        const name = file.replace(NOTE_EXTENSION, '')
        const at = wanted ? name.toLowerCase().indexOf(wanted) : 0
        const score = wanted && file.replace(/\.[^.]+$/, '').toLowerCase() === wanted ? 0 : at === 0 ? 1 : at > 0 ? 2 : (entry.title ?? '').toLowerCase().includes(wanted) || entry.relPath.toLowerCase().includes(wanted) ? 3 : -1
        if (score < 0) continue
        const candidate = { score, length: name.length, entry, name }
        const position = best.findIndex(other => (score - other.score || candidate.length - other.length || (entry.relPath < other.entry.relPath ? -1 : 1)) < 0)
        if (position >= 0) best.splice(position, 0, candidate); else if (best.length < limit) best.push(candidate)
        if (best.length > limit) best.pop()
      }
      const names = lookup(entries)
      return best.map(({ entry, name }) => {
        const unique = (names.get(name.toLowerCase()) ?? []).every(other => other === entry)
        return { name, folder: entry.relPath.includes('/') ? entry.relPath.slice(0, entry.relPath.lastIndexOf('/')) : '', path: entry.relPath, link: unique ? name : entry.relPath.replace(NOTE_EXTENSION, '') }
      })
    },
    subscribe: index.subscribe,
    entries(): IndexEntry[] {
      const next = index.getSnapshot().entries
      if (source !== next) { source = next; entries = next.map(entry => ({ ...entry, title: entry.title ?? '', kind: 'other', mtimeMs: entry.mtimeMs ?? 0 })) }
      return entries
    },
    ready(): Promise<void> {
      try { session.assertActive(); if (disposal) throw new Error('The base index has closed.') } catch (error) { return Promise.reject(error) }
      const snapshot = index.getSnapshot()
      if (snapshot.status === 'ready') return Promise.resolve()
      if (snapshot.status === 'error') return Promise.reject(new Error(snapshot.error ?? 'The base index is unavailable.'))
      if (!waiting) {
        let resolve!: () => void
        let reject!: (error: Error) => void
        const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no })
        waiting = { promise, resolve, reject }
      }
      return waiting.promise
    },
    dispose(): Promise<void> {
      if (disposal) return disposal
      offIndex(); offSession()
      waiting?.reject(new Error('The base index has closed.')); waiting = undefined
      return disposal = index.dispose()
    }
  }
  offSession = session.onDispose(() => owner.dispose())
  return owner
}

export type BaseIndex = ReturnType<typeof createBaseIndex>
