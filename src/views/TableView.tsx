import { React, api, text } from '../runtime'
import { isMap, parseDocument } from 'yaml'
import { Icon, menuIcon } from '../icons'
import { openMenuAt } from '../menuKit'
import { CellValue, PropertyEditor, displayDate, mismatchesType, LinkSource, type CellActions } from '../cells'
import { fileMenuItems } from '../fileMenu'
import { RESERVED_WIDGETS, WIDGET_ICONS, cellText, displayPropertyId, rawCellText } from '../engine/document'
import { PROPERTY_TYPES, type PropertyTypeName } from '../propertyTypes'
import type { BaseColumn, BaseEvaluatedView, BaseRow, BaseSummary } from '../engine/types'
import type { BaseController } from '../controller'
import { actionValue, stringValue, useBaseViewActions, useLiveBaseController } from '../viewActions'
import { SUMMARY_ICONS, SUMMARY_NAMES, summaryNamesFor } from '../summaries'
import { PropertyOptions } from '../menus'
import { VIRTUAL_CELL_BUDGET, VIRTUAL_THRESHOLD, VirtualSpacer, useVirtualRows, type VirtualItem } from '../useVirtualRows'

/** An element of any document: `instanceof HTMLElement` fails for nodes of the view frame when this code runs in another window. */
const isElement = (node: unknown): node is HTMLElement => typeof node === 'object' && node !== null && (node as Node).nodeType === 1

const MIN_WIDTH = 40
const MAX_WIDTH = 300
/** Room the sort arrow and the faded edge in front of it take at the right of a sorted header. */
const SORT_ROOM = 24
const ROW_HEIGHT = 30
/** Automatic column widths fit the longest value among this many leading rows, so large bases do not work out every cell first. */
const WIDTH_SAMPLE = 1000
const MEASURED_CANDIDATES = 200
/** Space above a group heading (`.base-table-group` padding). */
const GROUP_GAP = 10
const HEIGHT_MULTIPLIER: Record<string, number> = { medium: 2, tall: 4, extra: 8 }
/** Properties that cannot be grouped by (unique per file). */
const UNGROUPABLE = new Set(['file.file', 'file.path', 'file.ctime', 'file.mtime', 'file.name', 'file.fullname', 'file.basename'])

// One canvas per document: text is measured with the fonts of the frame the view is drawn in, not of the window this code runs in.
const canvases = new WeakMap<Document, HTMLCanvasElement>()
function measureText(value: string, font: string, owner: Document): number {
  let canvas = canvases.get(owner)
  if (!canvas) { canvas = owner.createElement('canvas'); canvases.set(owner, canvas) }
  const context = canvas.getContext('2d')
  if (!context) return value.length * 7
  context.font = font
  return context.measureText(value).width
}

function contentText(column: BaseColumn, row: BaseRow): string {
  if (column.kind === 'note') {
    if (!row.hasFrontmatter) return ''
    const shown = rawCellText(row.widgets[column.key] ?? 'text', row.raw[column.key])
    return Array.isArray(shown) ? shown.join('    ') : shown.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target, label) => label ?? target)
  }
  return cellText(row.cells[column.key])
}

/** A cell's value as the table shows it, as plain text (copying a cell). */
export function cellDisplayText(column: BaseColumn, row: BaseRow): string {
  if (column.kind === 'note') {
    if (!row.hasFrontmatter) return ''
    const widget = row.widgets[column.key] ?? column.widget ?? 'text'
    const raw = row.raw[column.key]
    if ((widget === 'date' || widget === 'datetime') && typeof raw === 'string') return displayDate(raw, widget === 'datetime')
    if (widget === 'checkbox') return typeof raw === 'boolean' ? String(raw) : ''
    const shown = rawCellText(widget, raw)
    return (Array.isArray(shown) ? shown.join(', ') : shown).replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target, label) => label ?? target)
  }
  const cell = row.cells[column.key]
  if (cell && typeof cell === 'object' && cell.__baseValue === 'date') return displayDate(cell.value, cell.time)
  return cellText(cell)
}

/** Columns whose cell stands for the row's own file. */
const FILE_COLUMNS = new Set(['file.name', 'file.file', 'file.path', 'file.fullname', 'file.basename'])

function hasGroupSummary(summaries: Record<string, BaseSummary> | undefined): boolean {
  return Boolean(summaries && Object.values(summaries).some((summary) => summary.value !== null || summary.name))
}

type TableItem = VirtualItem & { kind: 'heading' | 'summary' | 'row'; group: number; row?: BaseRow }
type PendingFocus = { key: string; done?: boolean; then: (row: HTMLElement) => void }

/** Extra horizontal room a cell needs beyond its text (chips, icons, checkbox). */
function contentExtra(column: BaseColumn, row: BaseRow): number {
  if (column.kind !== 'note') {
    const cell = row.cells[column.key]
    if (typeof cell === 'boolean') return 16
    if (cell && typeof cell === 'object' && cell.__baseValue === 'list') return cell.items.length * 6
    if (cell && typeof cell === 'object' && cell.__baseValue === 'error') return 18
    return 0
  }
  const widget = row.widgets[column.key]
  if (widget === 'checkbox') return 16
  if (widget === 'date' || widget === 'datetime') return 18
  if (widget === 'multitext' || widget === 'tags' || widget === 'aliases') {
    const shown = rawCellText(widget, row.raw[column.key])
    return Array.isArray(shown) ? shown.length * 30 : 0
  }
  return 0
}

/** Property options opened from a column header: the display name, and the formula of a formula column. */
function HeaderPropertyOptions({ controller, property, close }: { controller: BaseController; property: string; close: () => void }) {
  return <PropertyOptions controller={useLiveBaseController(controller)} property={property} back={close} standalone />
}

export function TableView({ controller, view, rows, actions }: { controller: BaseController; view: BaseEvaluatedView; rows: BaseRow[]; actions: CellActions }) {
  const { readonly } = controller
  const rootRef = React.useRef<HTMLDivElement>(null)
  const [font, setFont] = React.useState('13px sans-serif')
  const [headerFont, setHeaderFont] = React.useState('13px sans-serif')
  // Widths are measured with the interface font; a frame loads it after the first measurement, so measure again once its fonts are in.
  const [fontsLoaded, setFontsLoaded] = React.useState(0)
  React.useEffect(() => {
    const fonts = rootRef.current?.ownerDocument.fonts as (FontFaceSet & EventTarget) | undefined
    if (!fonts) return
    let live = true
    const loaded = (): void => { if (live) setFontsLoaded((count) => count + 1) }
    fonts.addEventListener?.('loadingdone', loaded)
    void fonts.ready?.then(loaded)
    return () => { live = false; fonts.removeEventListener?.('loadingdone', loaded) }
  }, [])
  const custom = React.useMemo(() => (view.options.columnSize && typeof view.options.columnSize === 'object' ? view.options.columnSize : {}) as Record<string, number>, [view.options.columnSize])
  const [dragWidths, setDragWidths] = React.useState<Record<string, number> | null>(null)
  const [editing, setEditing] = React.useState<{ row: string; column: string } | null>(null)
  const closeEditor = React.useRef<(() => void) | null>(null)
  const [dragColumn, setDragColumn] = React.useState<string | null>(null)
  const multiplier = HEIGHT_MULTIPLIER[String(view.options.rowHeight ?? '')] ?? 1
  const rowHeight = ROW_HEIGHT * multiplier
  const seed = React.useRef<{ row: string; column: string; text: string } | null>(null)
  const [focused, setFocused] = React.useState<string | null>(null)
  const [pending, setPending] = React.useState<PendingFocus | null>(null)
  const groups = view.groups
  const model = React.useMemo(() => {
    const items: TableItem[] = []
    const groupRows: BaseRow[][] = []
    const groupItems: number[][] = []
    if (!groups) rows.forEach((row) => items.push({ key: row.id, size: rowHeight, kind: 'row', group: -1, row }))
    else {
      const byId = new Map(rows.map((row) => [row.id, row]))
      groups.forEach((group, index) => {
        const list = group.rowIds.map((id) => byId.get(id)).filter((row): row is BaseRow => Boolean(row))
        groupRows.push(list)
        items.push({ key: `heading:${index}`, size: ROW_HEIGHT + GROUP_GAP, kind: 'heading', group: index })
        if (hasGroupSummary(group.summaries)) items.push({ key: `summary:${index}`, size: ROW_HEIGHT, kind: 'summary', group: index })
        groupItems.push(list.map((row) => items.push({ key: `${index}:${row.id}`, size: rowHeight, kind: 'row', group: index, row }) - 1))
      })
    }
    const keyIndex = new Map<string, number>()
    const rowIndex = new Map<string, number>()
    items.forEach((item, index) => { keyIndex.set(item.key, index); if (item.row && !rowIndex.has(item.row.id)) rowIndex.set(item.row.id, index) })
    return { items, groupRows, groupItems, keyIndex, rowIndex }
  }, [rows, groups, rowHeight])
  const virtual = useVirtualRows(rootRef, model.items, rows.length > VIRTUAL_THRESHOLD || rows.length * Math.max(1, view.columns.length) > VIRTUAL_CELL_BUDGET, [
    editing ? model.rowIndex.get(editing.row) : undefined,
    focused === null ? undefined : model.keyIndex.get(focused),
    pending ? model.keyIndex.get(pending.key) : undefined,
  ])
  const mountedRow = (index: number | undefined): HTMLElement | null => index === undefined ? null : rootRef.current?.querySelector<HTMLElement>(`[data-virtual-index="${index}"]`) ?? null
  /** Mounts a row that is outside the rendered window and hands it over once it is in the DOM. */
  const reveal = (index: number, then: (row: HTMLElement) => void): void => setPending({ key: model.items[index].key, then })
  React.useLayoutEffect(() => {
    if (!pending || pending.done) return
    const row = mountedRow(model.keyIndex.get(pending.key))
    if (row) { pending.done = true; pending.then(row) }
  })

  const cellElement = (rowId: string, columnKey: string): HTMLElement | undefined => {
    const rowElement = [...(rootRef.current?.querySelectorAll<HTMLElement>('[data-row-path]') ?? [])].find((item) => item.dataset.rowPath === rowId)
    return [...(rowElement?.querySelectorAll<HTMLElement>('[data-property]') ?? [])].find((item) => item.dataset.property === columnKey)
  }
  const lastEditing = React.useRef(editing)
  // An edit that ends with Enter or Escape leaves focus nowhere: hand it back to the cell so the keyboard keeps its place.
  React.useLayoutEffect(() => {
    const previous = lastEditing.current
    lastEditing.current = editing
    if (seed.current && !(editing && seed.current.row === editing.row && seed.current.column === editing.column)) seed.current = null
    if (!previous || editing) return
    // The editor's blur can land after this commit (the input leaves focus only once it is gone): check again a frame later.
    // The view renders into its frame's document, which need not be the document this code runs in.
    const restore = (): void => {
      const owner = rootRef.current?.ownerDocument ?? document
      const active = owner.activeElement
      if (active && active !== owner.body) return
      if (owner.hasFocus()) cellElement(previous.row, previous.column)?.focus({ preventScroll: true })
    }
    restore()
    const frame = requestAnimationFrame(restore)
    return () => cancelAnimationFrame(frame)
  }, [editing])

  const cellSchema = actionValue({ row: { type: 'string', minLength: 1, maxLength: 32768 }, column: { enum: view.columns.map(column => column.key) } })
  const cell = (value: { row: string; column: string }) => {
    const row = rows.find(row => row.id === value.row), column = view.columns.find(column => column.key === value.column)
    if (!row || !column) throw Object.assign(new Error('The observed Base cell is absent.'), { outcome: 'not-applied' })
    return { row, column }
  }
  const editable = (value: { row: string; column: string }) => {
    const target = cell(value)
    if (readonly || target.column.kind !== 'note' || !target.row.hasFrontmatter || ['checkbox', 'unknown'].includes(target.row.widgets[target.column.key] ?? target.column.widget ?? 'text')) throw Object.assign(new Error('This cell has no native inline editor.'), { outcome: 'not-applied' })
    return target
  }
  useBaseViewActions(controller, {
    'cell-focus': { effect: 'write', schema: actionValue({ ...cellSchema.properties, edit: { type: 'boolean' } }), unseen: editing, run: value => {
      const target = value.edit ? editable(value) : cell(value)
      const apply = (rowElement: HTMLElement | undefined | null): void => {
        const element = [...(rowElement?.querySelectorAll<HTMLElement>('[data-property]') ?? [])].find(item => item.dataset.property === target.column.key)
        if (!element) throw Object.assign(new Error('The exact Base cell is not mounted.'), { outcome: 'not-applied' })
        // Close the open editor through its own finish path: Chromium does not dispatch blur while the window lacks OS focus.
        if (editing && !(value.edit && editing.row === target.row.id && editing.column === target.column.key)) { closeEditor.current?.(); setEditing(null) }
        element.focus(); if (value.edit) setEditing({ row: target.row.id, column: target.column.key })
      }
      const rowElement = [...(rootRef.current?.querySelectorAll<HTMLElement>('[data-row-path]') ?? [])].find(item => item.dataset.rowPath === target.row.id)
      const index = model.rowIndex.get(target.row.id)
      if (rowElement || index === undefined) return apply(rowElement)
      return new Promise<void>((resolve, reject) => reveal(index, (row) => { try { apply(row); resolve() } catch (error) { reject(error) } }))
    } },
    'cell-inspect': { effect: 'read', schema: cellSchema, note: value => cell(value).row.id, run: async (value, { person }) => {
      const target = cell(value)
      // A formula or a file column can show what another note says, and only this note was named to Guards.
      if (!person && target.column.kind !== 'note') throw Object.assign(new Error('Only the properties of the note itself can be read here.'), { outcome: 'not-applied' })
      const file = await controller.api.realm.readTextDocument(target.row.id)
      if (!file) throw Object.assign(new Error('The note is absent.'), { outcome: 'not-applied' })
      const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(file.content)
      const metadata = parseDocument(match?.[1] ?? '{}')
      if (metadata.errors.length || !isMap(metadata.contents)) throw Object.assign(new Error('The note properties are invalid.'), { outcome: 'not-applied' })
      const properties = metadata.toJSON() as Record<string, unknown>
      const key = Object.keys(properties).find(key => key.toLowerCase() === displayPropertyId(target.column.key).toLowerCase())
      return { row: target.row.id, column: target.column.key, rawRevision: file.revisionToken, value: target.column.kind === 'note' ? key === undefined ? null : properties[key] : target.row.cells[target.column.key] ?? null }
    } },
    'cell-property-save': { effect: 'write', schema: actionValue({ ...cellSchema.properties, expectedRawRevision: { ...stringValue, minLength: 1 }, value: { anyOf: [{ type: ['string', 'number', 'boolean', 'null'] }, { type: 'array', maxItems: 256, items: { type: ['string', 'number', 'boolean', 'null'] } }] } }), note: value => cell(value).row.id, run: async (value, invocation) => {
      const { row, column } = cell(value)
      if (readonly || column.kind !== 'note' || !row.hasFrontmatter || (row.widgets[column.key] ?? column.widget) === 'unknown') throw Object.assign(new Error('This Base property is read-only.'), { outcome: 'not-applied' })
      await controller.editProperty(row.id, displayPropertyId(column.key), value.value, { expectedRevision: value.expectedRawRevision, beforeEffect: invocation.validateBeforeEffect })
      return { row: row.id, column: column.key, saved: true }
    } },
  })

  React.useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    const probe = root.querySelector('.base-td') as HTMLElement | null
    const header = root.querySelector('.base-table-header-name') as HTMLElement | null
    const frame = root.ownerDocument.defaultView ?? window
    const style = frame.getComputedStyle(probe ?? root)
    setFont(`${style.fontWeight} ${style.fontSize} ${style.fontFamily}`)
    if (header) { const h = frame.getComputedStyle(header); setHeaderFont(`${h.fontWeight} ${h.fontSize} ${h.fontFamily}`) }
  }, [])

  const widths = React.useMemo(() => {
    const owner = rootRef.current?.ownerDocument ?? document
    const out = view.columns.map((column) => {
      const size = (dragWidths ?? custom)[column.key] ?? custom[displayPropertyId(column.key)]
      if (typeof size === 'number' && size > 0) return Math.max(MIN_WIDTH, size)
      const header = 16 + 14 + 4 + measureText(column.label, headerFont, owner) + (view.sort.some((rule) => rule.property === column.key) ? SORT_ROOM : 0)
      // Text of equal or near-equal length differs in width in a proportional font, so the longest candidates are measured.
      const sample = view.rows.length > WIDTH_SAMPLE ? view.rows.slice(0, WIDTH_SAMPLE) : view.rows
      const texts = sample.map((row) => contentText(column, row))
      const longestLength = texts.reduce((max, value) => Math.max(max, value.length), 0)
      let content = 0
      let measured = 0
      for (let index = 0; index < sample.length && measured < MEASURED_CANDIDATES; index++) {
        if (texts[index].length < longestLength * 0.8) continue
        measured++
        content = Math.max(content, 16 + measureText(texts[index], font, owner) + contentExtra(column, sample[index]))
      }
      return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.ceil(Math.max(content, header)) + 1))
    })
    return out
  }, [view, dragWidths, custom, font, headerFont, fontsLoaded])
  const last = view.columns.at(-1)
  const lastCustom = Boolean(last && typeof ((dragWidths ?? custom)[last.key] ?? custom[displayPropertyId(last.key)]) === 'number')
  // The last column absorbs the remaining width unless it was sized by hand.
  const template = widths.map((width, index) => (index === widths.length - 1 && !lastCustom ? `minmax(${width}px, 1fr)` : `${width}px`)).join(' ')
  const totalWidth = widths.reduce((a, b) => a + b, 0)

  const sortOf = (key: string): 'ASC' | 'DESC' | undefined => view.sort.find((rule) => rule.property === key)?.direction
  const openHeaderMenu = (column: BaseColumn, event: React.MouseEvent): void => {
    event.preventDefault()
    if (readonly) return
    const current = view.sort.find((rule) => rule.property === column.key)
    const values = view.rows.map((row) => row.cells[column.key])
    const header = event.currentTarget as HTMLElement
    openMenuAt([
      column.kind === 'formula'
        ? { id: 'edit-formula', label: text('editFormulaMenu'), icon: menuIcon('square-function'), onSelect: () => editProperty(column, header) }
        : { id: 'edit-property', label: text('editPropertyMenu'), icon: menuIcon('square-pen'), onSelect: () => editProperty(column, header) },
      { type: 'separator' as const },
      ...(column.kind === 'note' && !RESERVED_WIDGETS[displayPropertyId(column.key).toLowerCase()] ? [{ id: 'property-type', label: text('propertyType'), icon: menuIcon('shapes'), submenu: propertyTypeMenu(column) }] : []),
      { id: 'hide', label: text('hideColumn'), icon: menuIcon('eye-off'), onSelect: () => controller.setOrder(view.columns.filter((item) => item.key !== column.key).map((item) => item.key)) },
      { id: 'summarize', label: text('summarize'), icon: menuIcon('sigma'), submenu: summaryMenu(column.key, values) },
      ...(!UNGROUPABLE.has(column.key) && column.widget !== 'aliases' ? [{ id: 'group', label: text('groupByProperty'), icon: menuIcon('group'), onSelect: () => controller.setGroupBy({ property: column.key, direction: 'ASC' }) }] : []),
      { type: 'separator' as const },
      { id: 'asc', label: text('sortAZ'), icon: menuIcon('arrow-down-az'), type: 'checkbox' as const, checked: current?.direction === 'ASC', onSelect: () => controller.setSortProperty(column.key, 'ASC') },
      { id: 'desc', label: text('sortZA'), icon: menuIcon('arrow-down-za'), type: 'checkbox' as const, checked: current?.direction === 'DESC', onSelect: () => controller.setSortProperty(column.key, 'DESC') },
      ...(current ? [{ id: 'clear', label: text('clearSort'), icon: menuIcon('x'), danger: true, onSelect: () => controller.setSortProperty(column.key, 'NONE') }] : []),
    ], event.clientX, event.clientY)
  }
  const propertyTypeMenu = (column: BaseColumn) => {
    const property = displayPropertyId(column.key)
    const assigned = Object.entries(controller.propertyTypes).find(([key]) => key.toLowerCase() === property.toLowerCase())
    const choose = (type: PropertyTypeName | null): void => {
      if (assigned && assigned[0] !== property) controller.setPropertyType(assigned[0], null)
      controller.setPropertyType(property, type)
    }
    return [
      { id: 'type-auto', label: text('typeAutomatic'), icon: menuIcon('wand-sparkles'), type: 'radio' as const, checked: !assigned, onSelect: () => choose(null) },
      { type: 'separator' as const },
      ...PROPERTY_TYPES.map((type) => ({ id: `type-${type}`, label: text(`type.${type}`), icon: menuIcon(WIDGET_ICONS[type === 'list' ? 'multitext' : type]), type: 'radio' as const, checked: assigned?.[1] === type, onSelect: () => choose(type) })),
    ]
  }
  const editProperty = (column: BaseColumn, anchor: HTMLElement): void => {
    controller.setPopoverDraft(true)
    void api.ui.openPopover(({ close }) => (
      <div className="base-popover" onInputCapture={controller.guardInput} onChangeCapture={controller.guardInput} onFocusCapture={controller.guardInput} onBlurCapture={controller.guardInput} onPointerDownCapture={controller.guardInput} onKeyDownCapture={controller.guardInput}>
        <HeaderPropertyOptions controller={controller} property={column.key} close={close} />
      </div>
    ), anchor.isConnected ? { anchor, align: 'start', gap: 4 } : { x: 0, y: 0 }, { width: 260, className: 'base-host-popover', ariaLabel: text('editPropertyTitle', { name: column.label }) })
      .finally(() => controller.setPopoverDraft(false))
  }
  const summaryMenu = (key: string, values: unknown[]) => {
    const current = view.summaries?.[key]?.name
    const names = [...summaryNamesFor(values), ...Object.keys(controller.raw.summaries ?? {})]
    return [
      { id: 'none', label: text('none'), icon: menuIcon('ban'), type: 'checkbox' as const, checked: !current, onSelect: () => controller.setSummary(key, null) },
      ...[...new Set(names)].map((name) => ({ id: `summary:${name}`, label: Object.hasOwn(SUMMARY_NAMES, name) ? text(SUMMARY_NAMES[name]) : name, icon: menuIcon(Object.hasOwn(SUMMARY_ICONS, name) ? SUMMARY_ICONS[name] : 'square-function'), type: 'checkbox' as const, checked: current === name, onSelect: () => controller.setSummary(key, name) })),
    ]
  }

  const startResize = (column: BaseColumn, index: number, event: React.PointerEvent): void => {
    if (readonly || event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const handle = event.currentTarget as HTMLElement
    handle.setPointerCapture?.(event.pointerId)
    const startX = event.clientX
    const startWidth = widths[index]
    let next: Record<string, number> = { ...custom }
    const move = (e: PointerEvent): void => {
      next = { ...custom, [column.key]: Math.max(MIN_WIDTH, Math.round(startWidth + e.clientX - startX)) }
      setDragWidths(next)
    }
    const stop = (save: boolean) => (): void => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', cancel)
      setDragWidths(null)
      if (save && next[column.key] !== custom[column.key]) controller.patch({ columnSize: next })
    }
    const up = stop(true)
    const cancel = stop(false)
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', cancel)
  }

  const resizeBy = (column: BaseColumn, index: number, delta: number): void => {
    controller.patch({ columnSize: { ...custom, [column.key]: Math.max(MIN_WIDTH, widths[index] + delta) } })
  }

  const moveColumn = (from: string, to: string): void => {
    if (from === to) return
    const order = view.columns.map((column) => column.key).filter((key) => key !== from)
    order.splice(order.indexOf(to), 0, from)
    controller.setOrder(order)
  }

  const renderCell = (row: BaseRow, column: BaseColumn, index: number) => {
    const isEditing = editing?.row === row.id && editing.column === column.key
    const widget = column.kind === 'note' ? row.widgets[column.key] ?? column.widget ?? 'text' : undefined
    const numeric = widget === 'number' || (column.kind !== 'note' && typeof row.cells[column.key] === 'number')
    const mismatch = row.hasFrontmatter && mismatchesType(column, row.raw[column.key])
    return (
      <div
        key={column.key}
        className={`base-td${isEditing ? ' is-editing' : ''}`}
        data-property={column.key}
        style={{ gridColumn: index + 1 }}
        tabIndex={-1}
        onClick={(event) => {
          if (!event.currentTarget.contains(event.currentTarget.ownerDocument.activeElement)) event.currentTarget.focus({ preventScroll: true })
          if (column.kind === 'note' && row.hasFrontmatter && !readonly && widget !== 'checkbox' && widget !== 'unknown') setEditing({ row: row.id, column: column.key })
        }}
        onKeyDownCapture={(event) => {
          if (!isEditing || event.key !== 'Tab' || event.target === event.currentTarget) return
          const next = adjacentCell(event.currentTarget, event.shiftKey ? -1 : 1)
          if (!next) return
          event.preventDefault()
          event.stopPropagation()
          closeEditor.current?.()
          setEditing(null)
          next()
        }}
        onKeyDown={(event) => navigate(event, row, column, widget)}
      >
        <div className={`base-table-cell${numeric ? ' is-number' : ''}${widget === 'checkbox' || typeof row.cells[column.key] === 'boolean' ? ' is-checkbox' : ''}${mismatch ? ' base-type-mismatch' : ''}`} data-property-type={widget} title={mismatch ? text('typeMismatch') : undefined}>
          {column.kind === 'note' ? (
            row.hasFrontmatter ? (
              <PropertyEditor
                widget={widget!}
                value={row.raw[column.key]}
                label={column.label}
                readonly={readonly}
                actions={actions}
                editing={isEditing}
                onEditingChange={(value) => setEditing(value ? { row: row.id, column: column.key } : null)}
                closeRef={closeEditor}
                seed={isEditing && seed.current?.row === row.id && seed.current.column === column.key ? seed.current.text : undefined}
                onSave={(value) => controller.editProperty(row.id, displayPropertyId(column.key), value)}
                onRefused={(message) => controller.setNotice({ message })}
              />
            ) : null
          ) : column.key === 'file.name' ? (
            <a href="#" className="base-link" data-base-link={row.id} onClick={(event) => { event.preventDefault(); event.stopPropagation(); actions.openFile(row.id, event) }}>{cellText(row.cells[column.key])}</a>
          ) : (
            <CellValue cell={row.cells[column.key]} actions={actions} />
          )}
        </div>
      </div>
    )
  }

  /** Moves focus to the cell in the row `step` rows away, mounting that row first when it is outside the rendered window. */
  const focusRowCell = (from: HTMLElement, step: 1 | -1, pick: (row: HTMLElement) => HTMLElement | null | undefined): (() => void) | null => {
    let index = Number(from.closest<HTMLElement>('[data-virtual-index]')?.dataset.virtualIndex) + step
    while (model.items[index] && model.items[index].kind !== 'row') index += step
    if (!model.items[index]) return null
    return () => {
      const mounted = mountedRow(index)
      if (mounted) pick(mounted)?.focus()
      else reveal(index, (row) => pick(row)?.focus())
    }
  }
  /** The cell Tab (1) or Shift+Tab (-1) moves to: the next cell in the row, else the first or last cell of the next or previous row. */
  const adjacentCell = (cell: HTMLElement, step: 1 | -1): (() => void) | null => {
    const sibling = step === 1 ? cell.nextElementSibling : cell.previousElementSibling
    if (isElement(sibling)) return () => sibling.focus()
    return focusRowCell(cell, step, (row) => {
      const cells = row.querySelectorAll<HTMLElement>('[data-property]')
      return step === 1 ? cells[0] : cells[cells.length - 1]
    })
  }

  const navigate = (event: React.KeyboardEvent, row: BaseRow, column: BaseColumn, widget: string | undefined): void => {
    // A checkbox keeps focus after a click; the arrow keys still move from it to the next cell.
    const checkbox = isElement(event.target) && event.target.tagName === 'INPUT' && (event.target as HTMLInputElement).type === 'checkbox' && /^Arrow/.test(event.key)
    if (event.target !== event.currentTarget && !checkbox) return
    const cell = event.currentTarget as HTMLElement
    const editableCell = column.kind === 'note' && row.hasFrontmatter && !readonly
    let move: (() => void) | null = null
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      const next = event.key === 'ArrowRight' ? cell.nextElementSibling : cell.previousElementSibling
      if (isElement(next)) move = () => next.focus()
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const property = `[data-property="${CSS.escape(column.key)}"]`
      move = focusRowCell(cell, event.key === 'ArrowDown' ? 1 : -1, (target) => target.querySelector<HTMLElement>(property))
      if (!move) return
    }
    if (event.key === 'Tab') move = adjacentCell(cell, event.shiftKey ? -1 : 1)
    if (move) { event.preventDefault(); move(); return }
    if (api.ui.hasModKey(event) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'c') {
      event.preventDefault()
      void api.ui.writeClipboardText(cellDisplayText(column, row)).catch(() => undefined)
      return
    }
    if (!editableCell || widget === 'unknown') return
    if (widget === 'checkbox') {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); cell.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click() }
      return
    }
    if (event.key === 'Enter' || event.key === 'F2') { event.preventDefault(); setEditing({ row: row.id, column: column.key }); return }
    const typed = event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey
    if (!typed || event.nativeEvent.isComposing) return
    event.preventDefault()
    if (widget !== 'date' && widget !== 'datetime') seed.current = { row: row.id, column: column.key, text: event.key }
    setEditing({ row: row.id, column: column.key })
  }

  const summaryRow = (summaries: Record<string, BaseSummary> | undefined, className: string, allRows: BaseRow[], index?: number) => (
    <div className={`base-tr ${className}`} data-virtual-index={index} style={{ gridTemplateColumns: template, minWidth: totalWidth }}>
      {view.columns.map((column, index) => {
        const summary = summaries?.[column.key]
        return (
          <div key={column.key} className="base-td" style={{ gridColumn: index + 1 }}>
            <button
              type="button"
              className={`base-summary-cell${summary ? ' has-summary' : ''}`}
              disabled={readonly}
              onClick={(event) => {
                if (readonly) return
                void api.ui.openMenu(summaryMenu(column.key, allRows.map((row) => row.cells[column.key])), { anchor: event.currentTarget })
              }}
            >
              {summary ? (
                <span className="base-summary-content">
                  <span className="base-summary-name">{Object.hasOwn(SUMMARY_NAMES, summary.name) ? text(SUMMARY_NAMES[summary.name]) : summary.name}</span>
                  <span className="base-summary-value">{summary.value === null ? <span className="base-summary-empty">{text('emptyValue')}</span> : <CellValue cell={summary.value} actions={actions} />}</span>
                </span>
              ) : (
                <span className="base-summary-placeholder">{text('summary')}</span>
              )}
            </button>
          </div>
        )
      })}
    </div>
  )

  const rowElement = (row: BaseRow, index: number, key = row.id) => (
    <div
      key={key}
      className="base-tr base-row"
      data-row-path={row.id}
      data-virtual-index={index}
      style={{ gridTemplateColumns: template, minWidth: totalWidth, height: multiplier > 1 ? rowHeight : undefined }}
      onContextMenu={(event) => {
        const target = event.target as HTMLElement
        if (target.closest('input')) return
        event.preventDefault()
        const cellElement = target.closest<HTMLElement>('[data-property]')
        const column = view.columns.find((item) => item.key === cellElement?.dataset.property)
        const links = [...(cellElement?.querySelectorAll<HTMLElement>('[data-base-link]') ?? [])].map((link) => link.dataset.baseLink!).filter(Boolean)
        const link = target.closest<HTMLElement>('[data-base-link]')?.dataset.baseLink || (column && FILE_COLUMNS.has(column.key) ? row.id : links.length === 1 ? links[0] : '')
        const anchor = cellElement ?? event.currentTarget
        if (link || !column) { openMenuAt(fileMenuItems(link || row.id, anchor, actions.openFile), event.clientX, event.clientY); return }
        const value = cellDisplayText(column, row)
        openMenuAt([
          ...(value ? [{ id: 'copy-value', label: text('copyValue'), icon: menuIcon('clipboard-copy'), onSelect: () => void api.ui.writeClipboardText(value).catch(() => undefined) }, { type: 'separator' as const }] : []),
          ...fileMenuItems(row.id, anchor, actions.openFile),
        ], event.clientX, event.clientY)
      }}
    >
      <LinkSource value={row.id}>{view.columns.map((column, index) => renderCell(row, column, index))}</LinkSource>
    </div>
  )

  const groupLabel = view.groupBy ? view.available.find((column) => column.key === view.groupBy!.property)?.label ?? displayPropertyId(view.groupBy.property) : ''
  const hasSummaries = Boolean(view.summaries && Object.keys(view.summaries).length)

  const groupHeading = (index: number, itemIndex?: number) => (
    <div key={itemIndex === undefined ? undefined : model.items[itemIndex].key} className="base-group-heading" data-virtual-index={itemIndex}>
      <span className="base-group-property">{groupLabel}</span>
      <span className="base-group-value">{groups![index].key === null ? text('none') : <CellValue cell={groups![index].key} actions={actions} />}</span>
    </div>
  )
  const itemElement = (index: number) => {
    const item = model.items[index]
    if (item.kind === 'heading') return groupHeading(item.group, index)
    if (item.kind === 'summary') return <React.Fragment key={item.key}>{summaryRow(groups![item.group].summaries, 'base-group-summary-row', model.groupRows[item.group], index)}</React.Fragment>
    return rowElement(item.row!, index, item.key)
  }
  // One flat parent keeps every mounted row (and its focus or open editor) in place while the window moves.
  const body = virtual.enabled ? (
    <div className="base-tbody">{virtual.slots.map((slot) => 'gap' in slot ? <VirtualSpacer key={slot.key} slot={slot} anchorRef={virtual.anchorRef} /> : itemElement(slot.index))}</div>
  ) : groups ? (
    groups.map((group, index) => {
      const groupRows = model.groupRows[index]
      return (
        <div key={index} className="base-table-group">
          {groupHeading(index)}
          {hasGroupSummary(group.summaries) && summaryRow(group.summaries, 'base-group-summary-row', groupRows)}
          <div className="base-tbody">{model.groupItems[index].map((item) => rowElement(model.items[item].row!, item))}</div>
        </div>
      )
    })
  ) : (
    <div className="base-tbody">{rows.map((row, index) => rowElement(row, index))}</div>
  )

  return (
    <div ref={rootRef} className={`base-view base-table-view${multiplier > 1 ? ' is-multiline' : ''}${virtual.enabled ? ' is-windowed' : ''}`} style={{ ['--base-body-row-height' as string]: `${rowHeight}px` }}
      onFocusCapture={(event) => {
        const index = (event.target as HTMLElement).closest<HTMLElement>('[data-virtual-index]')?.dataset.virtualIndex
        const key = index === undefined ? null : model.items[Number(index)]?.key ?? null
        setFocused(key)
        setPending((value) => value && value.done ? null : value)
      }}
      onBlurCapture={(event) => { if (!(isElement(event.relatedTarget) && event.currentTarget.contains(event.relatedTarget))) setFocused(null) }}>
      <div className="base-table" style={{ width: `max(100%, ${totalWidth}px)` }}>
        <div className="base-thead base-tr" style={{ gridTemplateColumns: template, minWidth: totalWidth }}>
          {view.columns.map((column, index) => (
            <div
              key={column.key}
              className={`base-td base-th${sortOf(column.key) ? ' is-sorted' : ''}${dragColumn === column.key ? ' is-dragging' : ''}`}
              data-sort={sortOf(column.key)}
              style={{ gridColumn: index + 1 }}
              draggable={!readonly}
              onDragStart={(event) => { event.dataTransfer.setData('text/x-base-column', column.key); event.dataTransfer.effectAllowed = 'move'; setDragColumn(column.key) }}
              onDragEnd={() => setDragColumn(null)}
              onDragOver={(event) => { if (event.dataTransfer.types.includes('text/x-base-column')) event.preventDefault() }}
              onDrop={(event) => { event.preventDefault(); const key = event.dataTransfer.getData('text/x-base-column'); if (key) moveColumn(key, column.key) }}
              onClick={(event) => { if (!readonly && event.button === 0 && !(event.target as HTMLElement).closest('.base-column-resizer')) controller.setSortProperty(column.key, 'TOGGLE') }}
              onContextMenu={(event) => openHeaderMenu(column, event)}
            >
              <div className="base-table-header">
                <span className="base-table-header-label">
                  <span className="base-table-header-icon" data-property-type={column.widget}><Icon name={column.icon} size={14} /></span>
                  <span className="base-table-header-name">{column.label}</span>
                </span>
              </div>
              {sortOf(column.key) && <span className="base-table-header-sort"><Icon name={sortOf(column.key) === 'ASC' ? 'chevron-up' : 'chevron-down'} size={14} /></span>}
              {!readonly && (
                <span
                  className="base-column-resizer"
                  role="separator"
                  tabIndex={0}
                  aria-orientation="vertical"
                  aria-label={`${text('resize')} ${column.label}`}
                  aria-valuemin={MIN_WIDTH}
                  aria-valuenow={Math.round(widths[index])}
                  onPointerDown={(event) => startResize(column, index, event)}
                  onKeyDown={(event) => {
                    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
                    event.preventDefault()
                    event.stopPropagation()
                    resizeBy(column, index, (event.key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? 50 : 10))
                  }}
                  onClick={(event) => event.stopPropagation()}
                  onDoubleClick={(event) => {
                    event.stopPropagation()
                    const next = { ...custom }
                    delete next[column.key]
                    delete next[displayPropertyId(column.key)]
                    controller.patch({ columnSize: Object.keys(next).length ? next : undefined })
                  }}
                />
              )}
            </div>
          ))}
        </div>
        {body}
        {summaryRow(view.summaries, `base-table-footer${hasSummaries ? ' has-summaries' : ''}`, view.rows)}
      </div>
    </div>
  )
}
