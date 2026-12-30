import { assetUrlForRelPath } from '@valley/plugin-sdk/fileTypes'
import { React, api, text } from '../runtime'
import { openMenuAt } from '../menuKit'
import { menuIcon } from '../icons'
import { CellValue, PropertyEditor, mismatchesType, LinkSource, type CellActions } from '../cells'
import { cellText, displayPropertyId, normalizePropertyId } from '../engine/document'
import type { BaseCell, BaseColumn, BaseEvaluatedView, BaseRow } from '../engine/types'
import type { BaseController } from '../controller'
import { useWidth } from '../useWidth'
import { VIRTUAL_THRESHOLD, VirtualSpacer, useVirtualRows, type VirtualItem } from '../useVirtualRows'

const PADDING = 12
const GAP = 12
/** `.base-cards-group` bottom padding, and estimated heights of a heading, a card title and one card property. */
const GROUP_PADDING = 16
const HEADING_HEIGHT = 30
const TITLE_HEIGHT = 24
const PROPERTY_HEIGHT = 40

type CardItem = VirtualItem & { group: number; heading?: boolean; cards: BaseRow[]; first: boolean; last: boolean }

function coverOf(cell: BaseCell | undefined, raw: unknown, resolveLink: (reference: string) => string | null): { image?: string; color?: string } | null {
  const value = typeof raw === 'string' ? raw : cell && typeof cell === 'object' ? (cell.__baseValue === 'link' ? `[[${cell.link}]]` : cell.__baseValue === 'image' ? cell.value : cell.__baseValue === 'url' ? cell.value : null) : typeof cell === 'string' ? cell : null
  if (!value) return null
  const trimmed = value.trim()
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(trimmed)) return { color: trimmed }
  if (/^https?:\/\//i.test(trimmed)) return { image: trimmed }
  const link = /^!?\[\[([^\]|#]+)/.exec(trimmed)
  const target = resolveLink(link ? link[1] : trimmed)
  return target ? { image: assetUrlForRelPath(target) } : null
}

export interface CardEditing { editing: { row: string; column: string } | null; setEditing: (value: { row: string; column: string } | null) => void }

export function cardLayout(view: BaseEvaluatedView) {
  const ratio = typeof view.options.imageAspectRatio === 'number' && view.options.imageAspectRatio > 0 ? view.options.imageAspectRatio : 1
  const contain = view.options.imageFit === 'contain'
  const imageKey = typeof view.options.image === 'string' && view.options.image ? normalizePropertyId(view.options.image) : null
  const [titleColumn, ...propertyColumns] = view.columns[0]?.key === 'file.name' ? view.columns : [undefined, ...view.columns]
  return { ratio, contain, imageKey, titleColumn, propertyColumns: propertyColumns.filter((column): column is BaseColumn => Boolean(column)) }
}

export function BaseCard({ controller, view, row, actions, editing, setEditing, className, ...rest }: CardEditing & { controller: BaseController; view: BaseEvaluatedView; row: BaseRow; actions: CellActions; className?: string } & Omit<React.HTMLAttributes<HTMLDivElement>, 'className'>) {
  const { ratio, contain, imageKey, titleColumn, propertyColumns } = cardLayout(view)
  const property = (column: BaseColumn) => {
    const raw = row.raw[column.key]
    const empty = column.kind === 'note'
      ? !row.hasFrontmatter || raw === undefined || raw === null || raw === '' || (Array.isArray(raw) && raw.length === 0)
      : row.cells[column.key] === null || row.cells[column.key] === undefined || (typeof row.cells[column.key] !== 'boolean' && cellText(row.cells[column.key]) === '')
    const isEditing = editing?.row === row.id && editing.column === column.key
    const mismatch = row.hasFrontmatter && mismatchesType(column, row.raw[column.key])
    return (
      <div key={column.key} className="base-card-property">
        <div className="base-card-label">{column.label}</div>
        <div
          className={`base-card-value${mismatch ? ' base-type-mismatch' : ''}`}
          title={mismatch ? text('typeMismatch') : undefined}
          onClick={() => { if (column.kind === 'note' && row.hasFrontmatter && !controller.readonly && row.widgets[column.key] !== 'checkbox') setEditing({ row: row.id, column: column.key }) }}
        >
          {empty && !isEditing ? (
            <span className="base-card-empty">—</span>
          ) : column.kind === 'note' ? (
            <PropertyEditor
              widget={row.widgets[column.key] ?? 'text'}
              value={row.raw[column.key]}
              label={column.label}
              readonly={controller.readonly}
              actions={actions}
              editing={isEditing}
              onEditingChange={(value) => setEditing(value ? { row: row.id, column: column.key } : null)}
              onSave={(value) => controller.editProperty(row.id, displayPropertyId(column.key), value)}
              onRefused={(message) => controller.setNotice({ message })}
            />
          ) : (
            <CellValue cell={row.cells[column.key]} actions={actions} />
          )}
        </div>
      </div>
    )
  }
  const cover = imageKey ? coverOf(row.cells[imageKey], row.raw[imageKey], (reference) => actions.resolveLink(reference, row.id)) : null
  return (
    <div
      {...rest}
      className={className ? `base-card ${className}` : 'base-card'}
      data-base-row={row.id}
      onContextMenu={(event) => {
        event.preventDefault()
        openMenuAt([
          { id: 'open', label: text('open'), icon: menuIcon('log-in'), onSelect: (context?: { newTab?: boolean }) => actions.openFile(row.id, context?.newTab ? { metaKey: true, ctrlKey: true } : undefined) },
          { id: 'open-tab', label: text('openInNewTab'), icon: menuIcon('panels-top-left'), onSelect: () => void api.workspace.openFile(row.id, undefined, { newTab: true }) },
        ], event.clientX, event.clientY)
      }}
    >
      {imageKey && (
        <div className="base-card-cover" style={{ aspectRatio: `1 / ${ratio}`, background: cover?.color }}>
          {cover?.image && <img src={cover.image} alt="" draggable={false} style={{ objectFit: contain ? 'contain' : 'cover' }} />}
        </div>
      )}
      <div className="base-card-content">
        {titleColumn && (
          <a href="#" className="base-card-title" draggable={false} onClick={(event) => { event.preventDefault(); actions.openFile(row.id, event) }}>
            {cellText(row.cells['file.name'])}
          </a>
        )}
        <LinkSource value={row.id}>{propertyColumns.map(property)}</LinkSource>
      </div>
    </div>
  )
}

export function CardsView({ controller, view, rows, actions }: { controller: BaseController; view: BaseEvaluatedView; rows: BaseRow[]; actions: CellActions }) {
  const [ref, width] = useWidth()
  const cardSize = typeof view.options.cardSize === 'number' && view.options.cardSize > 0 ? view.options.cardSize : 200
  const inner = Math.max(0, width - PADDING * 2)
  const columns = Math.max(1, Math.floor(inner / cardSize))
  const [editing, setEditing] = React.useState<{ row: string; column: string } | null>(null)
  const card = (row: BaseRow) => <BaseCard key={row.id} controller={controller} view={view} row={row} actions={actions} editing={editing} setEditing={setEditing} />
  const groups = view.groups
  const model = React.useMemo(() => {
    const { ratio, imageKey, titleColumn, propertyColumns } = cardLayout(view)
    const cardWidth = Math.max(0, (inner - GAP * (columns - 1)) / columns) || cardSize
    const content = 10 + (titleColumn ? TITLE_HEIGHT : 0) + propertyColumns.length * PROPERTY_HEIGHT + 8 * Math.max(0, propertyColumns.length + (titleColumn ? 1 : 0) - 1)
    const height = (imageKey ? cardWidth * ratio : 0) + content
    const items: CardItem[] = []
    const groupRows: BaseRow[][] = []
    const chunk = (list: BaseRow[], group: number): void => {
      for (let start = 0; start < list.length; start += columns) {
        const first = start === 0, last = start + columns >= list.length
        items.push({ key: `${columns}:${group}:${list[start].id}`, size: height + (first ? 0 : GAP) + (last && group >= 0 ? GROUP_PADDING : 0), group, cards: list.slice(start, start + columns), first, last })
      }
    }
    if (!groups) chunk(rows, -1)
    else {
      const byId = new Map(rows.map((row) => [row.id, row]))
      groups.forEach((group, index) => {
        const list = group.rowIds.map((id) => byId.get(id)).filter((row): row is BaseRow => Boolean(row))
        groupRows.push(list)
        items.push({ key: `heading:${index}`, size: HEADING_HEIGHT + (index ? 5 : 0) + (list.length ? 0 : GROUP_PADDING), group: index, heading: true, cards: [], first: true, last: !list.length })
        chunk(list, index)
      })
    }
    return { items, groupRows }
  }, [rows, groups, view, columns, inner, cardSize])
  const rootRef = ref as React.RefObject<HTMLDivElement>
  const pinned = editing ? model.items.findIndex((item) => item.cards.some((row) => row.id === editing.row)) : undefined
  const virtual = useVirtualRows(rootRef, model.items, rows.length > VIRTUAL_THRESHOLD, [pinned])

  const grid = (list: BaseRow[], key?: string) => (
    <div key={key} className="base-cards-grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
      {list.map(card)}
    </div>
  )
  const groupLabel = view.groupBy ? view.available.find((column) => column.key === view.groupBy!.property)?.label ?? '' : ''
  const heading = (index: number, itemIndex?: number) => {
    const item = itemIndex === undefined ? undefined : model.items[itemIndex]
    return (
      <div key={item?.key} className={`base-group-heading${item && index > 0 ? ' is-later' : ''}`} data-virtual-index={itemIndex} style={item?.last ? { paddingBottom: 8 + GROUP_PADDING } : undefined}>
        <span className="base-group-property">{groupLabel}</span>
        <span className="base-group-value">{groups![index].key === null ? text('none') : <CellValue cell={groups![index].key} actions={actions} />}</span>
      </div>
    )
  }
  const cardRow = (index: number) => {
    const item = model.items[index]
    return (
      <div key={item.key} className="base-cards-grid" data-virtual-index={index}
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, paddingTop: item.first ? undefined : GAP, paddingBottom: item.last && item.group >= 0 ? GROUP_PADDING : undefined }}>
        {item.cards.map(card)}
      </div>
    )
  }
  // Windowed: headings, card rows and spacers are siblings, so a card with an open editor never remounts while the window moves.
  const windowed = () => virtual.slots.map((slot) => {
    if ('gap' in slot) return <VirtualSpacer key={slot.key} slot={slot} anchorRef={virtual.anchorRef} />
    const entry = model.items[slot.index]
    return entry.heading ? heading(entry.group, slot.index) : cardRow(slot.index)
  })
  return (
    <div ref={ref} className={`base-view base-cards-view${virtual.enabled ? ' is-windowed' : ''}`}>
      {virtual.enabled
        ? windowed()
        : groups
          ? groups.map((_, index) => (
              <div key={index} className="base-cards-group">
                {heading(index)}
                {grid(model.groupRows[index])}
              </div>
            ))
          : grid(rows)}
    </div>
  )
}
