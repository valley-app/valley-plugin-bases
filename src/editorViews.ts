import { METADATA_PANEL_SEGMENT_V1, WORKSPACE_DETAILS_V1, provideBookmarkSurface, type MountedPluginView, type PluginProperty, type WorkspaceDetailsSnapshot, type WorkspaceDetailsContext, type WorkspaceDetailValue } from '@valley/plugin-sdk'
import { React, currentSession, text, type BaseSession } from './runtime'
import type { BaseController } from './controller'
import { useBaseViewActions } from './viewActions'
import { FilterPanel, countFilters, formatFilter } from './menus'
import { iconDataUri } from './icons'

type EditorView = { path: string; instanceId?: string; source: boolean; setSource(value: boolean): void; controller?: BaseController }
type SavedView = { v: 1; path: string; viewName: string; search: string; source: boolean }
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

/** Footer and Info values of one open base: its view, results, filters, grouping and sort. */
function detailItems(view: EditorView): Record<string, WorkspaceDetailValue> {
  const items: Record<string, WorkspaceDetailValue> = {
    view: { value: view.source ? 'source' : 'preview', text: text(view.source ? 'source' : 'view'), options: [{ value: 'preview', label: text('view') }, { value: 'source', label: text('source') }] },
  }
  const controller = view.controller
  const current = controller?.view
  if (!controller || !current) return items
  const count = controller.rows.length
  const filters = countFilters(controller.raw.filters) + countFilters(current.filters)
  items['base-view'] = { value: String(controller.index), text: current.name, options: controller.doc.views.map((item, index) => ({ value: String(index), label: item.name })) }
  items.results = { value: count, text: text(count === 1 ? 'resultOne' : 'resultMany', { count }) }
  items.filters = { value: filters, text: text(filters === 1 ? 'filterCountOne' : 'filterCountMany', { count: filters }), visual: { kind: 'icon', src: iconDataUri('list-filter') } }
  items.group = current.groupBy
    ? { text: `${propertyLabel(controller, current.groupBy.property)} ${current.groupBy.direction === 'DESC' ? '↓' : '↑'}`, visual: { kind: 'icon', src: iconDataUri('group') } }
    : { available: false }
  items.sort = current.sort.length
    ? { text: current.sort.map(rule => `${propertyLabel(controller, rule.property)} ${rule.direction === 'DESC' ? '↓' : '↑'}`).join(', '), visual: { kind: 'icon', src: iconDataUri('arrow-up-down') } }
    : { available: false }
  return items
}

/** What the footer shows changes with these: a render that leaves them alone does not ask the host to read the details again. */
function detailSignature(controller: BaseController): string {
  const view = controller.view
  return JSON.stringify([controller.index, controller.doc.views.map(item => item.name), view?.name, view?.type, controller.rows.length, controller.raw.filters, view?.filters, view?.groupBy, view?.sort])
}

function FilterSegment({ session, relPath, mountedView }: { session: BaseSession; relPath: string; mountedView?: MountedPluginView }) {
  const owned = state(session)
  const subscribe = React.useCallback((listener: () => void) => { owned.listeners.add(listener); return () => { owned.listeners.delete(listener) } }, [owned])
  const view = React.useSyncExternalStore(subscribe, () => viewFor(session, relPath, mountedView))
  const controller = view?.controller
  if (!controller?.view) return React.createElement('div', { className: 'base-filter-panel' }, React.createElement('p', { className: 'base-filter-panel-empty', role: 'status' }, text('filterPanelUnavailable')))
  return React.createElement(FilterPanel, { key: `${controller.mountedView?.mountId ?? relPath}`, controller })
}

export function registerEditorDetails(session: BaseSession): () => void {
  const owned = state(session)
  const find = (context: WorkspaceDetailsContext): EditorView | undefined => [...owned.views].find(view =>
    view.path === context.filePath && view.instanceId === context.instanceId)
  const offBookmark = provideBookmarkSurface(session.api, {
    id: 'bases.editor', surface: 'main_workspace',
    subscribe(listener) { owned.listeners.add(listener); return () => { owned.listeners.delete(listener) } },
    getSnapshot(instanceId) {
      session.assertActive()
      const view = [...owned.views].find(view => view.path === instanceId || view.instanceId === instanceId)
      const controller = view?.controller
      // filePath keeps the sidebar describing the base file (Info, Filters) once the reader clicks into the base.
      if (!view || !controller?.snapshot?.loaded || !controller.view) return { title: 'Bases', view: {}, ...(view ? { filePath: view.path } : {}) }
      return { title: view.path.split('/').pop() ?? view.path, filePath: view.path, view: { v: 1, path: view.path, viewName: controller.view.name, search: controller.search, source: view.source } }
    },
    async restore(raw) {
      session.assertActive()
      const saved = raw as SavedView
      // The host also resumes the view captured before the base loaded ({}): it names no file, so there is nothing to restore.
      if (typeof saved.path !== 'string' || !saved.path.endsWith('.base')) return
      if (!(await session.api.realm.fileInfo(saved.path))) throw new Error('Base file is unavailable')
      session.assertActive()
      owned.pending.set(saved.path, saved)
      owned.listeners.forEach(listener => listener())
      session.api.workspace.openFile(saved.path)
    }
  }, {
    stateSchema: { type: 'object', properties: { v: { type: 'literal', value: 1 }, path: { type: 'string' }, viewName: { type: 'string' }, search: { type: 'string' }, source: { type: 'boolean' } }, required: ['v', 'path', 'viewName', 'search', 'source'], additionalProperties: false },
    validate: value => String(value.path).endsWith('.base'),
    description: snapshot => String(snapshot.view.viewName)
  })
  const offDetails = session.api.interop.extensions.provide(WORKSPACE_DETAILS_V1, {
    id: 'bases-editor', label: 'Bases', fileExtensions: ['.base'], pluginViews: false,
    items: [
      { id: 'base-view', label: 'Base view', labelKey: 'bases.detail.baseView', kind: 'select' },
      { id: 'results', label: 'Results', labelKey: 'bases.detail.results', kind: 'text' },
      { id: 'filters', label: 'Filters', labelKey: 'bases.detail.filters', kind: 'text' },
      { id: 'group', label: 'Group by', labelKey: 'bases.groupBy', kind: 'text' },
      { id: 'sort', label: 'Sort by', labelKey: 'bases.sortBy', kind: 'text' },
      { id: 'view', label: 'View mode', labelKey: 'bases.viewMode', kind: 'select' },
    ],
    defaultItems: ['base-view', 'results', 'view'],
    getSnapshot(context): WorkspaceDetailsSnapshot {
      const view = find(context)
      return { items: view ? detailItems(view) : {} }
    },
    subscribe(listener) { owned.listeners.add(listener); return () => { owned.listeners.delete(listener) } },
    invoke(context, id, value) {
      if (!session.isActive()) return
      const view = find(context)
      if (id === 'view' && (value === 'source' || value === 'preview')) view?.setSource(value === 'source')
      const index = Number(value)
      if (id === 'base-view' && view?.controller && Number.isInteger(index) && index >= 0 && index < view.controller.doc.views.length) view.controller.setActive(index)
    },
  })
  const offSegment = session.api.interop.extensions.provide(METADATA_PANEL_SEGMENT_V1, {
    id: 'bases.filters', label: 'Filters', labelKey: 'bases.detail.filters', icon: iconDataUri('list-filter'), extensions: ['.base'], pluginSurfaces: ['main_workspace'],
    inspect({ relPath, mountedView }): PluginProperty[] {
      session.assertActive()
      const controller = viewFor(session, relPath, mountedView)?.controller
      const view = controller?.view
      if (!controller || !view) throw new Error('The base is not open in a tab.')
      return [
        { id: 'view', label: 'View', labelKey: 'bases.view', value: String(controller.index), type: 'select', readOnly: true, options: controller.doc.views.map((item, index) => ({ value: String(index), label: item.name })) },
        { id: 'results', label: 'Results', labelKey: 'bases.detail.results', value: controller.rows.length, type: 'number', readOnly: true },
        { id: 'all-views', label: 'All views', labelKey: 'bases.allViews', value: formatFilter(controller.raw.filters), type: 'text', readOnly: true },
        { id: 'this-view', label: 'This view', labelKey: 'bases.thisView', value: formatFilter(view.filters), type: 'text', readOnly: true },
      ]
    },
    render: ({ relPath, mountedView }) => React.createElement(FilterSegment, { session, relPath, mountedView }),
  })
  return () => { offBookmark(); offDetails(); offSegment(); owned.pending.clear() }
}

export function useSourceView(path: string, instanceId: string | undefined, embedded: boolean, controller: BaseController): boolean {
  const session = React.useMemo(currentSession, [])
  const [source, setSource] = React.useState(false)
  useBaseViewActions(controller, { 'view-mode': { effect: 'write', schema: { enum: ['source', 'preview'] }, run: value => setSource(value === 'source') } })
  const view = React.useMemo<EditorView>(() => ({ path, instanceId, source: false, setSource }), [path, instanceId])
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
    controller.setSearch(saved.search)
    controller.setSearchOpen(Boolean(saved.search))
    setSource(saved.source)
  }, [session, path, embedded, controller.snapshot?.loaded, controller.doc, revision])
  React.useEffect(() => {
    if (embedded) return
    const owned = state(session)
    owned.views.add(view)
    owned.listeners.forEach(listener => listener())
    return () => { owned.views.delete(view); owned.listeners.forEach(listener => listener()) }
  }, [session, view, embedded])
  React.useEffect(() => {
    view.source = source
    state(session).listeners.forEach(listener => listener())
  }, [session, view, source, controller.search, detailSignature(controller)])
  return !embedded && source
}
