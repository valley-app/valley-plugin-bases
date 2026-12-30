import { React, text, api } from './runtime'
import { useSourceView } from './editorViews'
import { Icon } from './icons'
import { SearchField } from './menuKit'
import { useBaseController, type BaseEditorProps } from './controller'
import { usePopover } from './Popover'
import { DEFAULT_VIEW_NAME } from './engine/document'
import { FilterMenu, GroupMenu, PropertiesMenu, ResultsMenu, SortMenu, ViewsMenu, uniqueName, viewIcon } from './menus'
import { TableView } from './views/TableView'
import { CardsView } from './views/CardsView'
import { ListView } from './views/ListView'
import { MapView } from './views/MapView'
import { KanbanView } from './views/KanbanView'
import { CalendarView } from './views/CalendarView'
import type { CellActions } from './cells'
import { useBaseViewActions, useBaseSurface, noValue, stringValue, actionValue } from './viewActions'
import { baseResultTable, controllerActions, markdownTable } from './controllerActions'
import { newNoteDefaults } from './files'

function ToolbarButton({ icon, label, onClick, active, danger, title, showLabel = true, className, disabled, children }: {
  icon?: string
  label: string
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void
  active?: boolean
  danger?: boolean
  title?: string
  showLabel?: boolean
  className?: string
  disabled?: boolean
  children?: React.ReactNode
}) {
  return (
    <button
      type="button"
      className={`base-toolbar-button${active ? ' is-active' : ''}${danger ? ' is-danger' : ''}${className ? ` ${className}` : ''}`}
      aria-label={label}
      title={title ?? (showLabel ? undefined : label)}
      disabled={disabled}
      onClick={onClick}
    >
      {icon && <Icon name={icon} size={16} />}
      {showLabel && <span className="base-toolbar-label">{label}</span>}
      {children}
    </button>
  )
}

/** An embed size token: `400` sets the height, `600x300` the width and height, in CSS pixels. */
export function embedSize(options: readonly string[] | undefined): { width?: number; height?: number } | null {
  for (const option of options ?? []) {
    const match = /^\s*(\d+)(?:\s*x\s*(\d+))?\s*$/.exec(option)
    if (!match) continue
    const clamp = (value: number, min: number): number => Math.min(4000, Math.max(min, value))
    return match[2] === undefined ? { height: clamp(Number(match[1]), 120) } : { width: clamp(Number(match[1]), 160), height: clamp(Number(match[2]), 120) }
  }
  return null
}

/** The `full` embed token: the embed shows every row at its full height, without a scroller of its own. */
export const embedFull = (options: readonly string[] | undefined): boolean => Boolean(options?.some((option) => option.trim().toLowerCase() === 'full'))

/** Options of a ```` ```base ```` fence: the words after `base`, such as `full` or `400`. */
export const fenceOptions = (meta: string | null | undefined): string[] | undefined => {
  const options = meta?.split(/\s+/).filter(Boolean)
  return options?.length ? options : undefined
}

/** A `base` code block of a note. */
export function FenceView({ code, context }: { code: string; context: { path: string | null; meta?: string | null } }) {
  return <BaseEditor editableSource={Boolean(context.path)} relPath={context.path ?? 'Embedded.base'} thisPath={context.path ?? undefined} source={code} embedOptions={fenceOptions(context.meta)} />
}

export default function BaseEditor(props: BaseEditorProps) {
  const controller = useBaseController(props)
  const { relPath, source } = props
  const { store, snapshot, doc, view, readonly, search, setSearch, searchOpen, setSearchOpen, error, saveFailed, rows } = controller
  const embedded = source !== undefined || Boolean(props.embedded) || Boolean(props.thisPath && props.thisPath !== relPath)
  const full = embedded && embedFull(props.embedOptions)
  const size = embedded && !full ? embedSize(props.embedOptions) : null
  const sourceView = useSourceView(relPath, props.tab?.id, embedded, controller, props.surfaceId)
  const CodeEditor = api.ui.CodeEditor
  const popover = usePopover(controller.guardInput, controller.setPopoverDraft)
  const toolbarRef = React.useRef<HTMLDivElement>(null)
  const noteFolder = newNoteDefaults([controller.raw.filters, controller.config.filters], relPath).folder
  const notePrefix = (noteFolder ? `${noteFolder}/` : '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  useBaseViewActions(controller, {
    ...controllerActions(controller),
    'menu-open': { effect: 'write', schema: { enum: ['views', 'results', 'sort', 'group', 'filter', 'properties'] }, state: popover.state?.anchor.getAttribute('aria-label') ?? null, run: value => {
      const names = ['views', 'results', 'sort', 'group', 'filter', 'properties']
      const anchor = toolbarRef.current?.querySelectorAll<HTMLButtonElement>('button.base-toolbar-button')[names.indexOf(value)]
      if (!anchor) throw Object.assign(new Error('The Base toolbar is not mounted.'), { outcome: 'not-applied' })
      const render = { views: (close: () => void) => <ViewsMenu controller={controller} close={close} />, results: (close: () => void) => <ResultsMenu controller={controller} close={close} />, sort: () => <SortMenu controller={controller} />, group: () => <GroupMenu controller={controller} />, filter: () => <FilterMenu controller={controller} />, properties: () => <PropertiesMenu controller={controller} /> }[value as 'views' | 'results' | 'sort' | 'group' | 'filter' | 'properties']
      popover.open(anchor, render, { align: value === 'views' || value === 'results' ? 'start' : 'end', className: value === 'filter' ? 'is-wide' : undefined })
    } },
    'search-visibility': { effect: 'write', schema: { type: 'boolean' }, run: value => { if (!value) setSearch(''); setSearchOpen(value) } },
    'search-query': { effect: 'write', schema: stringValue, run: value => setSearch(value) },
    'source-draft-edit': { effect: 'write', schema: stringValue, run: value => controller.editSource(value) },
    'source-save': { effect: 'write', schema: noValue, allowError: true, run: (_, invocation) => controller.flushSource(invocation.validateBeforeEffect) },
    'view-select': { effect: 'write', schema: { type: 'integer', minimum: 0, maximum: Math.max(0, doc.views.length - 1) }, run: value => controller.setActive(value) },
    'new-note': { effect: 'write', schema: actionValue({ path: { ...stringValue, pattern: `^${notePrefix}Untitled(?: [1-9][0-9]{0,2})?\\.md$` }, expectedRevision: { type: 'null' } }), note: value => value.path, run: (value, invocation) => controller.newNote(true, () => invocation.validateBeforeEffect(), value.path) },
  }, true)
  const toolbarButton = (className: string): HTMLButtonElement | null => toolbarRef.current?.querySelector<HTMLButtonElement>(`button.${className}`) ?? null
  useBaseSurface({
    controller: () => controller,
    root: () => controller.editorRoot.current,
    copyTable: () => api.ui.writeClipboardText(markdownTable(baseResultTable(controller))),
    openViews: () => {
      const anchor = toolbarButton('base-toolbar-views')
      if (!anchor?.isConnected) return false
      popover.open(anchor, (close) => <ViewsMenu controller={controller} close={close} />, { align: 'start' })
      return true
    },
    addView: () => {
      const views = controller.raw.views.length ? controller.raw.views : [{ type: 'table', name: DEFAULT_VIEW_NAME }]
      const name = uniqueName(views.map((item) => item.name ?? ''), DEFAULT_VIEW_NAME)
      controller.viewsPatch([...views, { type: 'table', name }])
      controller.setActive(views.length)
      return name
    },
    addItem: async () => {
      const anchor = toolbarButton('base-toolbar-new')
      await controller.newNote(false, undefined, undefined, undefined, anchor ? { anchor, align: 'end', gap: 4 } : undefined)
    },
  })
  const [compact, setCompact] = React.useState(false)
  const needed = React.useRef(0)
  const count = rows.length
  React.useLayoutEffect(() => { setCompact(false) }, [view?.name, count])
  React.useLayoutEffect(() => {
    const toolbar = toolbarRef.current
    if (!toolbar) return
    const check = (): void => {
      const width = toolbar.clientWidth
      if (compact) { if (width >= needed.current) setCompact(false); return }
      const labels = toolbar.querySelectorAll<HTMLElement>('.base-toolbar-views .base-toolbar-label, .base-toolbar-count .base-toolbar-label')
      const deficit = Array.from(labels).reduce((sum, label) => sum + Math.max(0, label.scrollWidth - label.clientWidth), 0)
      if (deficit > 1) { needed.current = width + deficit; setCompact(true) }
    }
    check()
    const observer = new ResizeObserver(check)
    observer.observe(toolbar)
    return () => observer.disconnect()
  }, [compact, view?.name, count, sourceView])
  const actions: CellActions = React.useMemo(() => ({ resolveLink: controller.resolveLink, openFile: controller.openFile, suggestLinks: controller.suggestLinks }), [controller.resolveLink, controller.openFile, controller.suggestLinks])
  if ((source === undefined && !snapshot?.loaded) || controller.pending) return <div className="base-surface"><div className="base-empty">{text('loading')}</div></div>
  const openMenu = (event: React.MouseEvent<HTMLElement>, render: (close: () => void) => React.ReactNode, align: 'start' | 'end' = 'start', className?: string): void =>
    popover.open(event.currentTarget, render, { align, className })
  const sortActive = Boolean(view?.sort.length)
  const groupActive = Boolean(view?.groupBy)
  const filterActive = Boolean(view && view.filters !== undefined && view.filters !== null)
  const filterError = view?.filterError ? text('filterError', { expression: view.filterError.expression, message: view.filterError.message }) : undefined
  return (
    <div ref={controller.editorRoot} className={`base-surface${embedded ? ' is-embedded' : ''}${full ? ' is-full' : ''}${size ? ' has-embed-size' : ''}`} style={size ? { height: size.height, maxHeight: size.height, width: size.width, maxWidth: size.width ? '100%' : undefined } : undefined} data-base-path={relPath} onInputCapture={controller.guardInput} onChangeCapture={controller.guardInput} onFocusCapture={controller.guardInput} onBlurCapture={controller.guardInput} onPointerDownCapture={controller.guardInput} onKeyDownCapture={controller.guardInput}>
      {!sourceView && view && (
        <div className="base-header">
          <div ref={toolbarRef} className={`base-toolbar${compact ? ' is-compact' : ''}`}>
            <ToolbarButton icon={viewIcon(view.type)} label={view.name} className="base-toolbar-views" onClick={(event) => openMenu(event, (close) => <ViewsMenu controller={controller} close={close} />)}>
              <Icon name="chevrons-up-down" size={14} className="base-toolbar-aux" />
            </ToolbarButton>
            <ToolbarButton label={text(count === 1 ? 'resultOne' : 'resultMany', { count })} className="base-toolbar-count" active={Boolean(view.limit)}
              onClick={(event) => openMenu(event, (close) => <ResultsMenu controller={controller} close={close} />)} />
            <span className="base-toolbar-spacer" />
            <ToolbarButton icon="arrow-up-down" label={text('sort')} active={sortActive} onClick={(event) => openMenu(event, () => <SortMenu controller={controller} />, 'end')} />
            <ToolbarButton icon="group" label={text('group')} active={groupActive} onClick={(event) => openMenu(event, () => <GroupMenu controller={controller} />, 'end')} />
            <ToolbarButton icon="list-filter" label={text('filter')} active={filterActive} danger={Boolean(filterError)} title={filterError} onClick={(event) => openMenu(event, () => <FilterMenu controller={controller} />, 'end', 'is-wide')} />
            <ToolbarButton icon="list" label={text('properties')} onClick={(event) => openMenu(event, () => <PropertiesMenu controller={controller} />, 'end')} />
            <ToolbarButton icon="search" label={text('search')} active={searchOpen} onClick={() => { if (searchOpen) setSearch(''); setSearchOpen(!searchOpen) }} />
            <ToolbarButton icon="plus" label={text('new')} className="base-toolbar-new" disabled={readonly} onClick={(event) => void controller.newNote(false, undefined, undefined, undefined, { anchor: event.currentTarget, align: 'end', gap: 4 })} />
          </div>
        </div>
      )}
      {!sourceView && searchOpen && view && (
        <div className="base-search-row search-field-row">
          <SearchField label={text('search')} placeholder={text('searchPlaceholder')} value={search} onChange={setSearch}
            onKeyDown={(event) => { if (event.key === 'Escape') setSearchOpen(false) }} />
          <span className="base-search-count">{text('showingCount', { count })}</span>
        </div>
      )}
      {controller.notice && (
        <div className="base-notice" role="status">
          <span className="base-notice-text">{controller.notice.message}</span>
          {controller.notice.path && <button type="button" className="base-toolbar-button" onClick={() => void api.ui.writeClipboardText(controller.notice!.path!)}>{text('copyPath')}</button>}
          <button type="button" className="base-toolbar-button is-icon" aria-label={text('dismiss')} onClick={() => controller.setNotice(null)}><Icon name="x" size={14} /></button>
        </div>
      )}
      {!sourceView && controller.missingView && view && <div className="base-view-missing" role="status">{text('viewNotFound', { name: controller.missingView, view: view.name })}</div>}
      {(snapshot?.error || error) && (
        <div className="base-error" role="alert">
          <p>{snapshot?.error || error}</p>
          {snapshot?.file && (snapshot.error || saveFailed) && <button type="button" className="base-toolbar-button" onClick={() => void controller.flushSource()?.catch(() => {})}>{text('retry')}</button>}
        </div>
      )}
      {sourceView && <div className="base-source-editor" data-plugin-widget-layout="fill"><CodeEditor value={snapshot?.content ?? ''} relPath={relPath} language="yaml" readOnly={readonly} ariaLabel={text('sourceEditor')} onChange={controller.editSource} onSave={async () => { if (!store || readonly) return false; try { await controller.flushSource(); return true } catch { return false } }} /></div>}
      {!sourceView && doc.parseError && <div className="base-error" role="alert"><p>{text('unableToParse')}</p><p>{doc.issues[0]}</p></div>}
      {!sourceView && !doc.parseError && doc.issues.map((issue, index) => <div className="base-error" role="alert" key={index}><p>{issue}</p></div>)}
      {!sourceView && view && view.type === 'unsupported' && <div className="base-error" role="alert"><p>{view.message}</p></div>}
      {!sourceView && view && view.type === 'table' && <TableView controller={controller} view={view} rows={rows} actions={actions} />}
      {!sourceView && view && view.type === 'cards' && <CardsView controller={controller} view={view} rows={rows} actions={actions} />}
      {!sourceView && view && view.type === 'list' && <ListView view={view} rows={rows} actions={actions} />}
      {!sourceView && view && rows.length === 0 && ['table', 'cards', 'list'].includes(view.type) && (
        <div className="base-kanban-placeholder base-empty-rows">
          <Icon name={viewIcon(view.type)} size={28} />
          <div className="base-kanban-placeholder-title">{text(search ? 'emptySearch' : 'emptyRows')}</div>
          {!readonly && <div className="base-kanban-placeholder-text">{text('emptyRowsHint')}</div>}
          {!readonly && (
            <button type="button" className="base-toolbar-button base-empty-new" onClick={(event) => void controller.newNote(false, undefined, undefined, undefined, { anchor: event.currentTarget, align: 'start', gap: 4 })}>
              <Icon name="plus" size={16} /><span className="base-toolbar-label">{text('newNoteDialog')}</span>
            </button>
          )}
        </div>
      )}
      {!sourceView && view && view.type === 'kanban' && <KanbanView controller={controller} view={view} rows={rows} actions={actions} />}
      {!sourceView && view && view.type === 'calendar' && <CalendarView controller={controller} view={view} rows={rows} actions={actions} embedded={embedded} scope={relPath} />}
      {!sourceView && view && view.type === 'map' && <MapView controller={controller} view={view} rows={rows} actions={actions} embedded={embedded} />}
      {popover.node}
    </div>
  )
}
