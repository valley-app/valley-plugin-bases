import { React, currentSession } from './runtime'
import type { PropertyTypeName } from './propertyTypes'
import { baseStore } from './store'
import { changeBase } from './files'
import { parseBaseConfiguration, serializeBaseViews, viewSourceIndex, type BaseEditableView } from './configuration'
import { evaluateBase, evaluationSteps, cellText, displayPropertyId } from './engine/document'
import type { BaseEvaluatedView, BaseEvaluation, BaseRow } from './engine/types'
import { createPropertyMutations } from './propertyMutations'
import type { MountedPluginView, UiMenuTarget } from '@valley/plugin-sdk'
import { openNotePopover, type CreatedNote, type NoteFilterCheck } from './NotePopover'
import type { IndexEntry } from '@valley/plugin-sdk/types'
import { parse, stringify } from 'yaml'
import { uiText } from './localization'

export interface BaseEditorProps {
  relPath: string
  tab?: { id: string }
  thisPath?: string
  viewName?: string
  source?: string
  editableSource?: boolean
  mountedView?: MountedPluginView
  /** The mount Valley publishes for; absent where nothing outside the base is shown for it. */
  surfaceId?: string
  embedded?: boolean
  /** Pipe-separated embed tokens from the note (`![[Plan.base|400]]` → `['400']`). */
  embedOptions?: readonly string[]
}

const NO_ENTRIES: readonly IndexEntry[] = []
/** Realms with more index entries than this evaluate a base in slices between tasks instead of in one render. */
export const PROGRESSIVE_ENTRIES = 5000
/** Longest stretch one evaluation slice runs before it hands the frame back. */
export const SLICE_MS = 24

/** Runs `run` as the next task. Timers in the plugin's frames fire at most once a second, so slices yield through a message port. */
export function nextTask(run: () => void): () => void {
  const channel = new MessageChannel()
  channel.port1.onmessage = () => { channel.port1.close(); run() }
  channel.port2.postMessage(null)
  return () => channel.port1.close()
}

interface EvaluationInputs { content: string; relPath: string; entries: readonly IndexEntry[]; thisPath?: string; types: Record<string, string>; active: number }
const sameBase = (a: EvaluationInputs, b: EvaluationInputs): boolean => a.relPath === b.relPath && a.thisPath === b.thisPath
const sameShape = (a: EvaluationInputs, b: EvaluationInputs): boolean => sameBase(a, b) && a.content === b.content && a.types === b.types && a.active === b.active

/**
 * The evaluated base for `inputs`. Small realms evaluate during the render. Large ones evaluate in slices of at most
 * `SLICE_MS`, so the frame keeps answering: until the first result `pending` is set, and while a newer one is worked out
 * the previous result stays (`stale`, read-only when the base source or view changed). A slice run that only follows
 * index changes finishes before it starts again, so frequent index updates cannot starve it.
 */
function useEvaluation(inputs: EvaluationInputs): { doc: BaseEvaluation; pending: boolean; stale: boolean } {
  const { content, relPath, entries, thisPath, types, active } = inputs
  const large = entries.length > PROGRESSIVE_ENTRIES
  const direct = React.useMemo(() => large ? null : evaluateBase(content, relPath, entries, thisPath, { propertyTypes: types, view: active }), [large, content, relPath, entries, thisPath, types, active])
  // While nothing is evaluated yet, the source alone gives the views, their names and settings.
  const outline = React.useMemo(() => large ? evaluateBase(content, relPath, NO_ENTRIES, thisPath, { propertyTypes: types, view: active }) : null, [large, content, relPath, thisPath, types, active])
  const [done, setDone] = React.useState<{ inputs: EvaluationInputs; doc: BaseEvaluation } | null>(null)
  const job = React.useRef<{ inputs: EvaluationInputs; cancel?: () => void; next?: EvaluationInputs } | null>(null)
  const latest = React.useMemo(() => inputs, [content, relPath, entries, thisPath, types, active])
  React.useEffect(() => {
    const running = job.current
    if (!large) { running?.cancel?.(); job.current = null; return }
    if (running) {
      if (sameShape(running.inputs, latest)) { running.next = latest === running.inputs ? undefined : latest; return }
      running.cancel?.()
    }
    const start = (target: EvaluationInputs): void => {
      const steps = evaluationSteps(target.content, target.relPath, target.entries, target.thisPath, { propertyTypes: target.types, view: target.active })
      const current: NonNullable<typeof job.current> = { inputs: target }
      job.current = current
      const slice = (): void => {
        if (job.current !== current) return
        const began = performance.now()
        for (;;) {
          const step = steps.next()
          if (step.done) {
            job.current = null
            setDone({ inputs: target, doc: step.value })
            if (current.next) start(current.next)
            return
          }
          if (performance.now() - began >= SLICE_MS) { current.cancel = nextTask(slice); return }
        }
      }
      slice()
    }
    start(latest)
  }, [large, latest])
  React.useEffect(() => () => { job.current?.cancel?.(); job.current = null }, [])
  if (direct) return { doc: direct, pending: false, stale: false }
  if (done?.inputs === latest) return { doc: done.doc, pending: false, stale: false }
  if (done && sameBase(done.inputs, latest)) return { doc: done.doc, pending: false, stale: !sameShape(done.inputs, latest) }
  return { doc: outline!, pending: true, stale: false }
}

/** Rows whose visible cells contain `search` (case-insensitive). */
export function searchRows(view: BaseEvaluatedView | undefined, search: string): BaseRow[] {
  if (!view) return []
  const query = search.trim().toLowerCase()
  if (!query) return view.rows
  return view.rows.filter((row) => view.columns.some((column) => {
    if (column.kind === 'note') {
      const raw = row.raw[column.key]
      if (raw !== undefined && raw !== null && JSON.stringify(raw).toLowerCase().includes(query)) return true
    }
    return cellText(row.cells[column.key]).toLowerCase().includes(query)
  }))
}

// Only focused text-entry controls hold unsaved input; a focused cell or button does not.
const editableTarget = (target: EventTarget | null): boolean => { const element = target as HTMLElement | null; return !!element && (element.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName)) }

export function useBaseController({ relPath, thisPath, viewName, source, editableSource = false, mountedView }: BaseEditorProps) {
  const session = React.useMemo(currentSession, [])
  const api = session.api
  const store = React.useMemo(() => (source === undefined || editableSource ? baseStore(relPath, source, session) : null), [relPath, source, editableSource, session])
  const snapshot = React.useSyncExternalStore(store?.subscribe ?? (() => () => {}), () => store?.snapshot ?? null)
  const editorRoot = React.useRef<HTMLDivElement>(null)
  const draft = React.useMemo(() => ({ active: true, revision: 0, popover: false, inputs: new Set<EventTarget>(), typedInputs: new Set<EventTarget>(), strictAction: false, discarded: false }), [store, mountedView?.mountId, mountedView?.generation])
  const guardInput = React.useCallback((event: React.SyntheticEvent): void => {
    if (!draft.active || store?.isFrozen()) { event.preventDefault(); event.stopPropagation(); return }
    if (event.type === 'focus' && editableTarget(event.target)) draft.inputs.add(event.target)
    if (event.type === 'blur') { draft.inputs.delete(event.target); draft.typedInputs.delete(event.target) }
    if (['input', 'change'].includes(event.type)) draft.typedInputs.add(event.target)
    if (!['focus', 'blur'].includes(event.type)) draft.discarded = false
    if (!['focus', 'blur', 'input', 'change'].includes(event.type)) return
    draft.revision++
    // React draws between the capture and the bubble step of a real key: a notice at `input` would draw the field with its
    // old text before its own handler has read the new one. React's `change` follows in the same step as that handler.
    if (event.type === 'input' && 'value' in event.target) return
    if (mountedView) store?.notifyEditor()
  }, [store, draft, mountedView?.mountId, mountedView?.generation])
  const setPopoverDraft = React.useCallback((open: boolean): void => {
    if (!draft.active || store?.isFrozen()) return
    let changed = draft.popover !== open
    // A closing popover's frame is removed without blur, so its inputs would otherwise keep the document dirty.
    if (!open) for (const inputs of [draft.inputs, draft.typedInputs]) for (const input of inputs) if ((input as Node).ownerDocument !== (editorRoot.current?.ownerDocument ?? document)) { inputs.delete(input); changed = true }
    if (changed) { draft.popover = open; draft.revision++; if (mountedView) store?.notifyEditor() }
  }, [store, draft, mountedView?.mountId, mountedView?.generation])
  React.useLayoutEffect(() => {
    // Removing a focused input (a closed search row or popover) fires no blur, so drop inputs that left the page.
    let pruned = false
    for (const inputs of [draft.inputs, draft.typedInputs]) for (const input of inputs) if (!(input as Node).isConnected || !(input as Node).ownerDocument?.defaultView) { inputs.delete(input); pruned = true }
    if (pruned) { draft.revision++; if (mountedView) store?.notifyEditor() }
  })
  React.useEffect(() => {
    draft.active = true
    if (!store || !mountedView) return () => { draft.active = false }
    const off = store.attachEditor(mountedView, () => ({ revision: draft.revision, dirty: draft.active && (draft.popover || draft.inputs.size > 0), active: draft.active }), frozen => {
      if (editorRoot.current) editorRoot.current.inert = frozen
      store.notifyEditor()
    }, () => {
      draft.discarded = true
      draft.inputs.clear(); draft.typedInputs.clear(); draft.popover = false
      draft.revision++
    }, () => {
      // An open field saves its text when it loses the focus, which a tab closed from outside the base does not take away.
      for (const input of [...draft.inputs]) input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
      draft.popover = false
      draft.revision++
    })
    return () => { draft.active = false; off() }
  }, [store, draft, mountedView?.mountId, mountedView?.generation])
  const indexOwner = React.useMemo(() => session.index, [session])
  const [entries, setEntries] = React.useState(indexOwner.entries)
  const [indexError, setIndexError] = React.useState('')
  const [notice, setNotice] = React.useState<{ message: string; path?: string } | null>(null)
  const [chosen, setActive] = React.useState<number | null>(null)
  const [search, setSearch] = React.useState('')
  const [searchOpen, setSearchOpen] = React.useState(false)
  const [error, setError] = React.useState('')
  const typeStore = React.useMemo(() => session.propertyTypes, [session])
  const [types, setTypes] = React.useState(typeStore.types)
  const content = snapshot?.loaded && snapshot.file ? snapshot.content : source ?? snapshot?.content ?? ''
  const raw = React.useMemo(() => parseBaseConfiguration(content), [content])
  const active = chosen ?? Math.max(0, viewName ? raw.views.findIndex((item) => item.name === viewName) : 0)
  // Until the base file is read the editor shows its loading state; evaluating the realm against an empty source then is wasted work.
  const waiting = source === undefined && !snapshot?.loaded
  const { doc, pending, stale } = useEvaluation({ content, relPath, entries: waiting ? NO_ENTRIES : entries, thisPath, types, active })
  const requestedView = viewName ? doc.views.findIndex((item) => item.name === viewName) : -1
  /** The embed's `#view` when the base has no view of that name and the first view is shown in its place. */
  const missingView = viewName && chosen === null && requestedView < 0 && doc.views.length ? viewName : null
  const index = Math.min(active, Math.max(0, doc.views.length - 1))
  const view = doc.views[index]
  const config: BaseEditableView = raw.views[index] ?? {}
  const readonly = !store || store.isFrozen() || !snapshot?.file || pending || stale
  const context = React.useMemo(() => ({}), [session, relPath, source])
  const notePopovers = React.useMemo(() => new Set<() => void>(), [])
  const mutations = React.useRef<{ context: object; owner: ReturnType<typeof createPropertyMutations> } | null>(null)
  React.useEffect(() => {
    const owner = createPropertyMutations(session, (path, frontmatter) => {
      setEntries((entries) => entries.map((entry) => (entry.relPath === path ? { ...entry, frontmatter } : entry)))
    })
    mutations.current = { context, owner }
    return () => { mutations.current = null; for (const dismiss of [...notePopovers]) dismiss(); void owner.dispose() }
  }, [session, context, notePopovers])
  React.useEffect(() => {
    let live = true
    const update = (): void => {
      if (!live || !session.isActive()) return
      setEntries(indexOwner.entries())
      const snapshot = indexOwner.getSnapshot()
      setIndexError(snapshot.status === 'error' ? snapshot.error ?? 'The base index is unavailable.' : '')
    }
    const off = indexOwner.subscribe(update)
    update()
    return () => { live = false; off() }
  }, [indexOwner, session])
  React.useEffect(() => {
    setTypes(typeStore.types())
    return typeStore.subscribe(() => setTypes(typeStore.types()))
  }, [typeStore])
  React.useEffect(() => { if (requestedView >= 0) setActive(requestedView) }, [viewName, requestedView])

  /** Merge keys into the active view (or the root with `root`); `undefined` removes a key. */
  const patch = (value: Record<string, unknown>, root = false): void => {
    if (draft.discarded && !draft.strictAction) return
    if (!store || readonly || !session.isActive() || mutations.current?.context !== context) { if (draft.strictAction) throw Object.assign(new Error('The exact Base mutation owner is unavailable.'), { outcome: 'not-applied' }); return }
    if (store.snapshot.revision !== snapshot!.revision) {
      setError(uiText('auto.7a6ec1ff4402'))
      if (draft.strictAction) throw Object.assign(new Error('The observed Base source changed.'), { outcome: 'not-applied' })
      return
    }
    try {
      store.edit(changeBase(store.snapshot.content, root ? null : viewSourceIndex(config, index), value), true, mountedView)
      setError('')
    } catch (reason) { setError(String(reason)); if (draft.strictAction) throw reason }
  }
  /** Apply a view patch and a root patch as one edit. */
  const patchAll = (viewValue: Record<string, unknown> | null, rootValue: Record<string, unknown> | null): void => {
    if (draft.discarded && !draft.strictAction) return
    if (!store || readonly || !session.isActive() || mutations.current?.context !== context) { if (draft.strictAction) throw Object.assign(new Error('The exact Base mutation owner is unavailable.'), { outcome: 'not-applied' }); return }
    if (store.snapshot.revision !== snapshot!.revision) {
      setError(uiText('auto.7a6ec1ff4402'))
      if (draft.strictAction) throw Object.assign(new Error('The observed Base source changed.'), { outcome: 'not-applied' })
      return
    }
    try {
      let next = store.snapshot.content
      if (rootValue) next = changeBase(next, null, rootValue)
      if (viewValue) next = changeBase(next, viewSourceIndex(config, index), viewValue)
      store.edit(next, true, mountedView)
      setError('')
    } catch (reason) { setError(String(reason)); if (draft.strictAction) throw reason }
  }
  const viewsPatch = (views: BaseEditableView[]): void => patch({ views: serializeBaseViews(views, raw.originalViews) }, true)

  const setSortProperty = (property: string, direction: 'ASC' | 'DESC' | 'NONE' | 'TOGGLE'): void => {
    const current = (view?.sort ?? []).slice()
    const at = current.findIndex((rule) => rule.property === property)
    let next = direction
    if (at >= 0) {
      if (next === 'TOGGLE') next = current[at].direction === 'ASC' ? 'DESC' : 'NONE'
      current.splice(at, 1)
    }
    if (next === 'TOGGLE') next = 'ASC'
    if (next === 'ASC' || next === 'DESC') current.unshift({ property, direction: next })
    patch({ sort: current.length ? current.map((rule) => ({ property: displayPropertyId(rule.property), direction: rule.direction })) : undefined })
  }
  const setOrder = (order: string[]): void => patch({ order: order.map(displayPropertyId) })
  const setGroupBy = (groupBy: { property: string; direction: 'ASC' | 'DESC' } | null): void =>
    patch({ groupBy: groupBy ? { property: displayPropertyId(groupBy.property), direction: groupBy.direction } : undefined })
  const setSummary = (property: string, name: string | null): void => {
    const current: Record<string, string> = { ...(config.summaries ?? {}) }
    const key = displayPropertyId(property)
    for (const existing of Object.keys(current)) if (existing === key || existing === property) delete current[existing]
    if (name) current[key] = name
    patch({ summaries: Object.keys(current).length ? current : undefined })
  }
  const setDisplayName = (property: string, displayName: string): void => {
    const properties = { ...(raw.properties ?? {}) } as Record<string, unknown>
    const entry = { ...((properties[property] as Record<string, unknown>) ?? {}) }
    if (displayName.trim()) entry.displayName = displayName.trim()
    else delete entry.displayName
    if (Object.keys(entry).length) properties[property] = entry
    else delete properties[property]
    patch({ properties: Object.keys(properties).length ? properties : undefined }, true)
  }

  const rows = React.useMemo(() => searchRows(view, search), [view, search])
  /** Whether a note with this content would be a row of the active view, judged by the base's and the view's filters. */
  const noteMatches = (path: string, note: string): boolean => {
    const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {})
    let frontmatter: Record<string, unknown> = {}
    try { frontmatter = record(parse(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(note)?.[1] ?? '')) } catch { frontmatter = {} }
    let root: Record<string, unknown> = {}
    try { root = record(parse(content)) } catch { return true }
    const now = Date.now()
    const known = entries.find((entry) => entry.relPath === path)
    const entry: IndexEntry = { ...(known ?? { relPath: path, title: path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, ''), kind: 'note', mtimeMs: now, ctimeMs: now, size: note.length }), frontmatter }
    const probe = stringify({ filters: root.filters ?? null, formulas: root.formulas ?? {}, views: [{ type: 'table', name: 'probe', filters: config.filters ?? null }] })
    const result = evaluateBase(probe, relPath, [...entries.filter((other) => other.relPath !== path), entry], thisPath, { propertyTypes: types, view: 0 })
    return !result.views[0] || result.views[0].rows.some((row) => row.id === path)
  }
  const latestMatches = React.useRef(noteMatches)
  latestMatches.current = noteMatches
  const openFile = async (path: string, event?: { metaKey: boolean; ctrlKey: boolean }): Promise<void> => {
    if (session.isActive() && mutations.current?.context === context) await api.workspace.openFile(path, undefined, { newTab: event ? api.ui.hasModKey(event) : false })
  }
  const newNote = async (strict = false, beforeEffect?: (path: string) => Promise<void>, expectedPath?: string, values?: Record<string, unknown>, target?: UiMenuTarget): Promise<void> => {
    const owner = mutations.current?.context === context ? mutations.current.owner : null
    if (!owner || !view) { if (strict) throw Object.assign(new Error('The exact Base note owner is unavailable.'), { outcome: 'not-applied' }); return }
    const noteColumns = view.columns.filter((column) => column.kind === 'note').map((column) => displayPropertyId(column.key))
    const filter: NoteFilterCheck = {
      matches: (path, note) => latestMatches.current(path, note),
      subscribe: (listener) => { live.listeners.add(listener); return () => { live.listeners.delete(listener) } },
    }
    const show = target ? (note: CreatedNote) => mutations.current?.owner === owner && openNotePopover(session, target, note, (dismiss) => { notePopovers.add(dismiss); return () => { notePopovers.delete(dismiss) } }, filter) : undefined
    try { await owner.newNote([raw.filters, config.filters], relPath, noteColumns, beforeEffect, expectedPath, values, show) }
    catch (reason) { if (mutations.current?.owner === owner && session.isActive()) setError(String(reason)); if (strict) throw reason }
  }
  const editProperty = (path: string, key: string, value: unknown, guard?: { expectedRevision: string; beforeEffect(): Promise<void> }): Promise<void> => editProperties(path, { [key]: value }, guard)
  const editProperties = async (path: string, values: Record<string, unknown>, guard?: { expectedRevision: string; beforeEffect(): Promise<void> }): Promise<void> => {
    if (draft.discarded && !guard) return
    const owner = mutations.current?.context === context ? mutations.current.owner : null
    if (!owner) throw new Error('The base editor has closed.')
    try { await owner.editProperties(path, values, guard) }
    catch (reason) {
      if (mutations.current?.owner === owner && session.isActive()) setError(String(reason))
      throw reason
    }
  }
  const live = React.useMemo(() => ({ controller: null as unknown, listeners: new Set<() => void>() }), [])
  const controller = {
    live,
    invokeViewAction: <T,>(run: () => T): T => { draft.strictAction = true; try { return run() } finally { draft.strictAction = false } },
    mountedView,
    relPath,
    viewDraftRevision: draft.revision,
    assertViewCurrent: (allowError = false) => { session.assertActive(); if (!draft.active || !store || store.isFrozen() || !store.snapshot.loaded || !allowError && store.snapshot.error || store.snapshot.revision !== snapshot?.revision || pending || stale) throw Object.assign(new Error('The exact Base editor changed or is unavailable.'), { outcome: 'not-applied' }) },
    assertAutonomousInput: () => { for (const input of draft.typedInputs) if ((input as Node).nodeType === 1 && !(input as Node).isConnected) draft.typedInputs.delete(input); if (draft.typedInputs.size) throw Object.assign(new Error('Finish or cancel native typing in this Base before using autonomous actions.'), { outcome: 'not-applied' }) },
    api, resolveLink: indexOwner.resolve, suggestLinks: indexOwner.suggest, store, snapshot, doc, pending, raw, index, view, config, readonly, editorRoot, guardInput, setPopoverDraft,
    editSource: (value: string) => { if (!draft.active) throw new Error('The Base editor has closed.'); store?.edit(value, true, mountedView) },
    flushSource: (beforeSave?: () => Promise<void>) => draft.active ? store?.flush(true, mountedView, beforeSave) : Promise.reject(new Error('The Base editor has closed.')),
    search, setSearch, searchOpen, setSearchOpen, error: error || indexError, saveFailed: Boolean(error), setActive,
    patch, patchAll, viewsPatch, setSortProperty, setOrder, setGroupBy, setSummary, setDisplayName,
    notice, setNotice, propertyTypes: types,
    setPropertyType: (property: string, type: PropertyTypeName | null) => { typeStore.set(property, type).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason))) },
    rows, available: view?.available ?? [], baseProperties: view?.baseProperties, missingView, openFile, newNote, noteMatches, editProperty, editProperties,
  }
  React.useLayoutEffect(() => {
    live.controller = controller
    live.listeners.forEach((listener) => listener())
  })
  return controller
}

export type BaseController = ReturnType<typeof useBaseController>
