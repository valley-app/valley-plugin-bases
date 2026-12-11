import type { BaseSession } from './runtime'

/** The types a property can be given from a column header; `list` is stored as written and read as a text list. */
export const PROPERTY_TYPES = ['text', 'list', 'number', 'checkbox', 'date', 'datetime'] as const
export type PropertyTypeName = typeof PROPERTY_TYPES[number]
export const PROPERTY_TYPES_FILE = 'property-types.json'

export interface PropertyTypeStore {
  types(): Record<string, PropertyTypeName>
  subscribe(listener: () => void): () => void
  /** Give `property` a type, or `null` to follow its values again. */
  set(property: string, type: PropertyTypeName | null): Promise<void>
}

function parse(text: string | null | undefined): Record<string, PropertyTypeName> {
  if (!text) return {}
  try {
    const value = JSON.parse(text) as { types?: unknown }
    const types = value && typeof value === 'object' && value.types && typeof value.types === 'object' ? value.types as Record<string, unknown> : {}
    return Object.fromEntries(Object.entries(types).filter((entry): entry is [string, PropertyTypeName] => (PROPERTY_TYPES as readonly unknown[]).includes(entry[1])))
  } catch { return {} }
}

/** Property types live in this plugin's own data folder, so assigning one changes no note and no realm settings file. */
export function createPropertyTypeStore(session: BaseSession): PropertyTypeStore {
  const files = session.api.data?.files
  let current: Record<string, PropertyTypeName> = {}
  const listeners = new Set<() => void>()
  const publish = (next: Record<string, PropertyTypeName>): void => {
    if (JSON.stringify(next) === JSON.stringify(current)) return
    current = next
    for (const listener of [...listeners]) listener()
  }
  const load = async (): Promise<void> => {
    if (!files) return
    try { publish(parse(await files.readText(PROPERTY_TYPES_FILE))) } catch { /* an unreadable file leaves the types as they were */ }
  }
  void load()
  try {
    const off = files?.onChanged((relPath) => { if (relPath === PROPERTY_TYPES_FILE && session.isActive()) void load() })
    if (off) session.onDispose(off)
  } catch { /* hosts without change events still read the file on start */ }
  return {
    types: () => current,
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    set: async (property, type) => {
      if (!files) throw new Error('This host cannot store property types.')
      for (let attempt = 0; attempt < 3; attempt++) {
        const read = await files.readTextBaseline(PROPERTY_TYPES_FILE)
        const next = { ...parse(read?.content) }
        if (type) next[property] = type
        else delete next[property]
        const sorted = Object.fromEntries(Object.entries(next).sort(([a], [b]) => a.localeCompare(b)))
        const result = await files.writeTextGuarded(PROPERTY_TYPES_FILE, `${JSON.stringify({ version: 1, types: sorted }, null, 2)}\n`, read?.baseline ?? null)
        if (result.ok) { publish(sorted); return }
        if (result.reason === 'error') throw new Error('The property types could not be saved.')
      }
      throw new Error('The property types changed while saving. Try again.')
    },
  }
}
