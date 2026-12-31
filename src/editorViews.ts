import { PLUGIN_SURFACE_V1, type MetadataPanelSegmentContext, type MountedPluginView, type PluginProperty, type PluginSurfaceSnapshot, type PluginViewCommandContext, type WorkspaceDetailValue } from '@valley/plugin-sdk'
import { React, currentSession, text, type BaseSession } from './runtime'
import type { BaseController } from './controller'
import { baseFocus, baseRevision, baseUsed, useBaseViewActions } from './viewActions'
import { publisher } from './published'
import { FilterPanel, countFilters, formatFilter } from './menus'
import { iconDataUri } from './icons'
import { uiText } from './localization'

type EditorView = { path: string; instanceId?: string; surfaceId?: string; source: boolean; setSource(value: boolean): void; controller?: BaseController }
type SavedView = { v?: number; path: string; viewName?: string; search?: string; source?: boolean }
/** Valley takes at most 64 KB of a published value: a base with more views than this lists the ones around the shown one, and long names and filters are cut. */
const MOST_OPTIONS = 200
const LONGEST_NAME = 200
const LONGEST_FILTER = 4096
const cut = (value: string, longest: number): string => value.length > longest ? `${value.slice(0, longest)}…` : value
const sessions = new WeakMap<BaseSession, { views: Set<EditorView>; listeners: Set<() => void>; pending: Map<string, SavedView> }>()
function state(session: BaseSession) {
  let value = sessions.get(session)
  if (!value) { value = { views: new Set(), listeners: new Set(), pending: new Map() }; sessions.set(session, value) }
  return value
}

/** The open base a Properties tab describes: the exact mounted tab when the host names it, else the first tab showing the file. */
function viewFor(session: BaseSession, relPath: string, mounted: MountedPluginView | undefined): EditorView | undefined {
  const views = [...state(session).views].filter(view => view.path === relPath)
  return mounted ? views.find(view => view.controller?.mountedView?.mountId === mounted.mountId || view.instanceId === mounted.tabId) : views[0]
}

const propertyLabel = (controller: BaseController, key: string): string =>
  [...(controller.view?.columns ?? []), ...controller.available].find(column => column.key === key)?.label ?? key

const viewOptions = (controller: BaseController): Array<{ value: string; label: string }> => {
  const { views } = controller.doc, first = Math.max(0, Math.min(controller.index - MOST_OPTIONS / 2, views.length - MOST_OPTIONS))
  return views.slice(first, first + MOST_OPTIONS).map((item, index) => ({ value: String(first + index), label: cut(item.name, LONGEST_NAME) }))
}

/** Footer values of one open base: its view, results, filters, grouping and sort. */
function detailItems(view: EditorView): Record<string, WorkspaceDetailValue> {
  const items: Record<string, WorkspaceDetailValue> = {
    view: { value: view.source ? 'source' : 'preview', text: text(view.source ? 'source' : 'view'), options: [{ value: 'preview', label: text('view') }, { value: 'source', label: text('source') }] },
  }
  const controller = view.controller
  const current = controller?.view
  if (!controller || !current) return items
  const count = controller.rows.length
  const filters = countFilters(controller.raw.filters) + countFilters(current.filters)
  items['base-view'] = { value: String(controller.index), text: cut(current.name, LONGEST_NAME), options: viewOptions(controller) }
  items.results = { value: count, text: text(count === 1 ? 'resultOne' : 'resultMany', { count }) }
  items.filters = { value: filters, text: text(filters === 1 ? 'filterCountOne' : 'filterCountMany', { count: filters }), visual: { kind: 'icon', src: iconDataUri('list-filter') } }
  items.group = current.groupBy
    ? { text: cut(`${propertyLabel(controller, current.groupBy.property)} ${current.groupBy.direction === 'DESC' ? '↓' : '↑'}`, LONGEST_NAME), visual: { kind: 'icon', src: iconDataUri('group') } }
    : { available: false }
  items.sort = current.sort.length
    ? { text: cut(current.sort.map(rule => `${propertyLabel(controller, rule.property)} ${rule.direction === 'DESC' ? '↓' : '↑'}`).join(', '), LONGEST_FILTER), visual: { kind: 'icon', src: iconDataUri('arrow-up-down') } }
    : { available: false }
  return items
}

/** What Properties lists of an open base without the Filters view. */
function filterFacts(controller: BaseController): PluginProperty[] {
  return [
    { id: 'view', label: text('view'), value: String(controller.index), type: 'select', readOnly: true, options: viewOptions(controller) },
    { id: 'results', label: uiText('bases.detail.results'), value: controller.rows.length, type: 'number', readOnly: true },
    { id: 'all-views', label: text('allViews'), value: cut(formatFilter(controller.raw.filters), LONGEST_FILTER), type: 'text', readOnly: true },
    { id: 'this-view', label: text('thisView'), value: cut(formatFilter(controller.view?.filters), LONGEST_FILTER), type: 'text', readOnly: true },
  ]
}

/** What the footer shows changes with these: a render that leaves them alone publishes nothing. */
function detailSignature(controller: BaseController): string {
  const view = controller.view
  return JSON.stringify([controller.index, controller.doc.views.map(item => item.name), view?.name, view?.type, controller.rows.length, controller.raw.filters, view?.filters, view?.groupBy, view?.sort])
}

/** The Filters tab of Properties, for the base file it is shown for. */
export function FiltersView({ subject }: { subject: MetadataPanelSegmentContext }) {
  const { relPath } = subject, mountedView = subject.mountedView ?? subject.subject?.mountedView
  const session = React.useMemo(currentSession, [])
  const owned = state(session)
  const subscribe = React.useCallback((listener: () => void) => { owned.listeners.add(listener); return () => { owned.listeners.delete(listener) } }, [owned])
  const view = React.useSyncExternalStore(subscribe, () => viewFor(session, relPath, mountedView))
  const controller = view?.controller
  if (!controller?.view) return React.createElement('div', { className: 'base-filter-panel' }, React.createElement('p', { className: 'base-filter-panel-empty', role: 'status' }, text('filterPanelUnavailable')))
  return React.createElement(FilterPanel, { key: `${controller.mountedView?.mountId ?? relPath}`, controller })
}

const fileName = (path: string): string => path.split('/').pop() || path
/** What a bookmark, a link or a restart keeps of an open base; before its file is read, only which file it is. */
function savedView({ path, controller, source }: EditorView): SavedView {
  return { v: 1, path, ...(controller?.snapshot?.loaded && controller.view ? { viewName: controller.view.name, search: controller.search, source } : {}) }
}

/** Shows what a bookmark, a link or a restart kept of a base. Valley opens the file of a declared route itself, before or after this. */
export function registerBaseSurface(session: BaseSession): () => void {
  const owned = state(session)
  const stop = session.api.interop.extensions.provide(PLUGIN_SURFACE_V1, {
    id: 'bases.editor', surface: 'main_workspace',
    subscribe(listener) { owned.listeners.add(listener); return () => { owned.listeners.delete(listener) } },
    getSnapshot(instanceId): PluginSurfaceSnapshot {
      session.assertActive()
      const view = [...owned.views].find(view => view.path === instanceId || view.instanceId === instanceId)
      // filePath keeps the sidebar describing the base file (Info, Filters) once the reader clicks into the base.
      return view ? { title: fileName(view.path), filePath: view.path, view: { ...savedView(view) } } : { title: 'Bases', view: {} }
    },
    async restore(raw, _instanceId, options) {
      session.assertActive()
      const saved = raw as SavedView
      // The host also resumes what was captured while no base was open ({}): it names no file, so there is nothing to restore.
      if (typeof saved.path !== 'string' || !saved.path.endsWith('.base')) return
      if (!(await session.api.realm.fileInfo(saved.path))) throw Object.assign(new Error('Base file is unavailable'), { code: 'NOT_FOUND', outcome: 'not-applied' })
      session.assertActive()
      if (saved.viewName !== undefined || saved.search !== undefined || saved.source !== undefined) {
        owned.pending.set(saved.path, saved)
        owned.listeners.forEach(listener => listener())
      }
      if (!options?.background && !options?.route) session.api.workspace.openFile(saved.path)
    }
  })
  return () => { stop(); owned.pending.clear() }
}

/** The base a footer control changes: the view Valley names and no other; without a name the tab of the active file, the one used last when several show it. */
function footerView(session: BaseSession, surfaceId?: string): EditorView | undefined {
  if (surfaceId !== undefined) return [...state(session).views].find(view => view.surfaceId === surfaceId)
  const path = session.api.getState().activePath
  return [...state(session).views].filter(view => view.path === path)
    .sort((a, b) => baseFocus(session, b.controller) - baseFocus(session, a.controller))[0]
}
const controlRevision = (view: EditorView | undefined): string | null =>
  view ? `${view.controller ? baseRevision(view.controller) : `base:${view.path.slice(-1024)}`}:${view.source ? 'source' : 'preview'}` : null
export const viewControlRevision = (_input?: unknown, context?: Pick<PluginViewCommandContext, 'surfaceId'>): string | null => controlRevision(footerView(currentSession(), context?.surfaceId))
/** Changes the shown view or the view mode from the footer. */
export function viewControlCommand({ item, value }: { item: 'base-view' | 'view'; value: string }, { surfaceId }: PluginViewCommandContext) {
  const session = currentSession()
  session.assertActive()
  const refuse = (message: string, code = 'CONTROL_UNAVAILABLE'): never => { throw Object.assign(new Error(message), { code, outcome: 'not-applied' }) }
  const view = footerView(session, surfaceId)
  if (!view) return surfaceId === undefined ? refuse('Open the base before you change its controls.') : refuse('The exact base view was replaced or is unavailable.', 'TARGET_REPLACED')
  if (item === 'view') {
    if (value !== 'source' && value !== 'preview') return refuse('This base has no such view mode.')
    view.setSource(value === 'source')
  } else {
    if (!/^\d{1,9}$/.test(value) || !view.controller?.doc.views[Number(value)]) return refuse('This base has no such view.')
    view.controller.setActive(Number(value))
  }
  return { value: null, revert: null }
}

/** What Valley shows of a base outside it: what a bookmark keeps, the footer's items and the facts of Properties. */
function usePublishedView(session: BaseSession, view: EditorView, surfaceId: string | undefined, signature: unknown): void {
  const publish = React.useMemo(() => {
    if (!surfaceId) return null
    const send = { view: publisher(session, 'view', surfaceId), details: publisher(session, 'details', surfaceId), filters: publisher(session, 'filters', surfaceId) }
    return () => {
      const { controller } = view
      if (!session.isActive()) return
      send.view({ title: fileName(view.path), ...savedView(view) })
      send.details({ items: detailItems(view) })
      if (controller?.snapshot?.loaded && controller.view) send.filters(filterFacts(controller))
    }
  }, [session, view, surfaceId])
  React.useEffect(() => { publish?.() }, [publish, signature])
  React.useEffect(() => publish ? session.api.ui.onLanguageChanged(publish) : undefined, [session, publish])
}

export function useSourceView(path: string, instanceId: string | undefined, embedded: boolean, controller: BaseController, surfaceId?: string): boolean {
  const session = React.useMemo(currentSession, [])
  const [source, setSource] = React.useState(false)
  useBaseViewActions(controller, { 'view-mode': { effect: 'write', schema: { enum: ['source', 'preview'] }, run: value => setSource(value === 'source') } })
  const view = React.useMemo<EditorView>(() => ({ path, instanceId, surfaceId, source: false, setSource }), [path, instanceId, surfaceId])
  view.controller = controller
  const [revision, refresh] = React.useReducer((value: number) => value + 1, 0)
  React.useEffect(() => {
    const owned = state(session)
    owned.listeners.add(refresh)
    return () => { owned.listeners.delete(refresh) }
  }, [session])
  React.useEffect(() => {
    if (embedded || !controller.snapshot?.loaded) return
    const owned = state(session)
    const saved = owned.pending.get(path)
    if (!saved) return
    const index = controller.doc.views.findIndex(view => view.name === saved.viewName)
    owned.pending.delete(path)
    if (index >= 0) controller.setActive(index)
    if (saved.search !== undefined) { controller.setSearch(saved.search); controller.setSearchOpen(Boolean(saved.search)) }
    if (saved.source !== undefined) setSource(saved.source)
  }, [session, path, embedded, controller.snapshot?.loaded, controller.doc, revision])
  React.useEffect(() => {
    if (embedded) return
    const owned = state(session)
    owned.views.add(view)
    owned.listeners.forEach(listener => listener())
    return () => { owned.views.delete(view); owned.listeners.forEach(listener => listener()) }
  }, [session, view, embedded])
  // A chosen tab gives the keyboard to the window of the base and to nothing inside it; a base can also open with it.
  const drawn = Boolean(controller.snapshot?.loaded) && !controller.pending
  React.useEffect(() => {
    const window = embedded || !drawn ? null : controller.editorRoot.current?.ownerDocument.defaultView
    if (!window) return
    const used = (): void => { if (session.isActive()) baseUsed(session, view.controller) }
    if (window.document.hasFocus()) used()
    window.addEventListener('focus', used)
    return () => window.removeEventListener('focus', used)
  }, [session, view, embedded, drawn])
  const signature = JSON.stringify([source, controller.search, controller.snapshot?.loaded, detailSignature(controller)])
  React.useEffect(() => {
    view.source = source
    state(session).listeners.forEach(listener => listener())
  }, [session, view, signature])
  usePublishedView(session, view, embedded ? undefined : surfaceId, signature)
  return !embedded && source
}
