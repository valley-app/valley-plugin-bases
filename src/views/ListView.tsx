import { React, api, text } from '../runtime'
import { openMenuAt } from '../menuKit'
import { menuIcon } from '../icons'
import { CellValue, RichText, LinkSource, mismatchesType, type CellActions } from '../cells'
import { cellText, rawCellText } from '../engine/document'
import type { BaseColumn, BaseEvaluatedView, BaseRow } from '../engine/types'
import { VIRTUAL_THRESHOLD, VirtualSpacer, useVirtualRows, type VirtualItem } from '../useVirtualRows'

/** Estimated heights before measuring: one line of `.base-list` text, one group heading. */
const LINE_HEIGHT = 21
const HEADING_HEIGHT = 30
const GROUP_GAP = 12

type ListItem = VirtualItem & { group: number; position: number; row?: BaseRow }

function hasValue(row: BaseRow, column: BaseColumn): boolean {
  if (column.kind === 'note') {
    const raw = row.raw[column.key]
    return row.hasFrontmatter && raw !== null && raw !== undefined && raw !== '' && !(Array.isArray(raw) && !raw.length)
  }
  const cell = row.cells[column.key]
  return cell !== null && cell !== undefined && cell !== '' && !(typeof cell === 'object' && cell.__baseValue === 'list' && !cell.items.length)
}

function PropertyValue({ row, column, actions }: { row: BaseRow; column: BaseColumn; actions: CellActions }) {
  if (column.kind !== 'note') return <CellValue cell={row.cells[column.key]} actions={actions} />
  if (mismatchesType(column, row.raw[column.key])) return <span className="base-type-mismatch" title={text('typeMismatch')}><PropertyText row={row} column={column} actions={actions} /></span>
  return <PropertyText row={row} column={column} actions={actions} />
}

function PropertyText({ row, column, actions }: { row: BaseRow; column: BaseColumn; actions: CellActions }) {
  const widget = row.widgets[column.key] ?? 'text'
  if (widget === 'checkbox') return <input className="base-checkbox" type="checkbox" checked={row.raw[column.key] === true} disabled aria-label={column.label} />
  const shown = rawCellText(widget, row.raw[column.key])
  if (Array.isArray(shown)) return <span className="base-value-list">{shown.map((item, index) => <span key={index} className="base-value-list-item"><RichText value={item} actions={actions} /></span>)}</span>
  return <RichText value={shown} actions={actions} />
}

export function ListView({ view, rows, actions }: { view: BaseEvaluatedView; rows: BaseRow[]; actions: CellActions }) {
  const markers = view.options.markers === 'number' || view.options.markers === 'none' ? view.options.markers : 'bullet'
  const indent = view.options.indentProperties === true
  const separator = typeof view.options.separator === 'string' ? view.options.separator : ', '
  const [first, ...rest] = view.columns
  const rootRef = React.useRef<HTMLDivElement>(null)
  const groups = view.groups
  const model = React.useMemo(() => {
    const items: ListItem[] = []
    const groupRows: BaseRow[][] = []
    const size = LINE_HEIGHT * (indent ? 1 + Math.max(0, rest.length) : 1)
    if (!groups) rows.forEach((row, position) => items.push({ key: row.id, size, group: -1, position, row }))
    else {
      const byId = new Map(rows.map((row) => [row.id, row]))
      groups.forEach((group, index) => {
        const list = group.rowIds.map((id) => byId.get(id)).filter((row): row is BaseRow => Boolean(row))
        groupRows.push(list)
        items.push({ key: `heading:${index}`, size: HEADING_HEIGHT + (index ? GROUP_GAP : 0), group: index, position: -1 })
        list.forEach((row, position) => items.push({ key: `${index}:${row.id}`, size, group: index, position, row }))
      })
    }
    return { items, groupRows }
  }, [rows, groups, indent, rest.length])
  const virtual = useVirtualRows(rootRef, model.items, rows.length > VIRTUAL_THRESHOLD)
  const item = (row: BaseRow, index?: number, key = row.id, value?: number) => {
    const properties = rest.filter((column) => hasValue(row, column))
    const title = first ? (
      first.key === 'file.name' ? (
        <a href="#" className="base-link" onClick={(event) => { event.preventDefault(); actions.openFile(row.id, event) }}>{cellText(row.cells['file.name'])}</a>
      ) : hasValue(row, first) ? <PropertyValue row={row} column={first} actions={actions} /> : null
    ) : null
    return (
      <li
        key={key}
        className="base-list-item"
        data-virtual-index={index}
        value={value}
        onContextMenu={(event) => {
          event.preventDefault()
          openMenuAt([
            { id: 'open', label: text('open'), icon: menuIcon('log-in'), onSelect: (context?: { newTab?: boolean }) => actions.openFile(row.id, context?.newTab ? { metaKey: true, ctrlKey: true } : undefined) },
            { id: 'open-tab', label: text('openInNewTab'), icon: menuIcon('panels-top-left'), onSelect: () => void api.workspace.openFile(row.id, undefined, { newTab: true }) },
          ], event.clientX, event.clientY)
        }}
      >
        <LinkSource value={row.id}>
          <span className="base-list-line">
            {title}
            {!indent && properties.map((column, index) => (
              <React.Fragment key={column.key}>
                {(index > 0 || title) && <span className="base-list-separator">{separator}</span>}
                <span className="base-list-property"><PropertyValue row={row} column={column} actions={actions} /></span>
              </React.Fragment>
            ))}
          </span>
          {indent && properties.length > 0 && (
            <ul className="base-list-nested">
              {properties.map((column) => <li key={column.key} className="base-list-property"><PropertyValue row={row} column={column} actions={actions} /></li>)}
            </ul>
          )}
        </LinkSource>
      </li>
    )
  }
  const Tag = markers === 'number' ? 'ol' : 'ul'
  const list = (items: BaseRow[], key?: string) => <Tag key={key} className={`base-list is-${markers}`}>{items.map((row) => item(row))}</Tag>
  const groupLabel = view.groupBy ? view.available.find((column) => column.key === view.groupBy!.property)?.label ?? '' : ''
  const headingContent = (index: number) => (
    <>
      <span className="base-group-property">{groupLabel}</span>
      <span className="base-group-value">{groups![index].key === null ? text('none') : <CellValue cell={groups![index].key} actions={actions} />}</span>
    </>
  )
  // Windowed: one flat list (headings and spacers as unnumbered items, rows numbered by value) so mounted rows never remount.
  const windowed = () => (
    <Tag className={`base-list is-${markers} is-windowed`}>
      {virtual.slots.map((slot) => {
        if ('gap' in slot) return <VirtualSpacer key={slot.key} slot={slot} anchorRef={virtual.anchorRef} as="li" />
        const entry = model.items[slot.index]
        if (entry.row) return item(entry.row, slot.index, entry.key, markers === 'number' ? entry.position + 1 : undefined)
        return <li key={entry.key} className={`base-group-heading${entry.group > 0 ? ' is-later' : ''}`} data-virtual-index={slot.index}>{headingContent(entry.group)}</li>
      })}
    </Tag>
  )
  return (
    <div ref={rootRef} className={`base-view base-list-view${virtual.enabled ? ' is-windowed' : ''}`}>
      {virtual.enabled
        ? windowed()
        : groups
          ? groups.map((_, index) => (
              <div key={index} className="base-list-group">
                <div className="base-group-heading">{headingContent(index)}</div>
                {list(model.groupRows[index])}
              </div>
            ))
          : list(rows)}
    </div>
  )
}
