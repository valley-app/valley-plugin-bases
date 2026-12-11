import { React, text } from '../runtime'
import { Icon } from '../icons'
import { Picker } from '../menuKit'
import { CellValue, type CellActions } from '../cells'
import { cellText, displayPropertyId, splitPropertyId } from '../engine/document'
import type { BaseCell, BaseEvaluatedView, BaseGroup, BaseRow } from '../engine/types'
import type { BaseController } from '../controller'
import { BaseCard } from './CardsView'

type Drag = { kind: 'card'; row: string; from: number } | { kind: 'column'; from: number }

const UNGROUPABLE = ['file.file', 'file.path', 'file.ctime', 'file.mtime', 'file.name', 'file.fullname', 'file.basename']

/** Text a column contributes to `groupOrder`; the empty column has none. */
export function groupLabel(key: BaseCell): string {
  return key === null ? '' : cellText(key)
}

/** The frontmatter value a card takes when it moves into `group`. */
export function groupValue(group: BaseGroup, view: BaseEvaluatedView): unknown {
  const property = group.property
  const member = group.rowIds.map((id) => view.rows.find((row) => row.id === id)).find((row) => row && row.raw[property] !== undefined)
  if (member) return structuredClone(member.raw[property])
  if (group.key === null) return null
  const label = groupLabel(group.key)
  const widget = view.columns.find((column) => column.key === property)?.widget ?? view.available.find((column) => column.key === property)?.widget
  if (widget === 'number' && label.trim() !== '' && Number.isFinite(Number(label))) return Number(label)
  if (widget === 'checkbox' && (label === 'true' || label === 'false')) return label === 'true'
  return label
}

export function KanbanView({ controller, view, rows, actions }: { controller: BaseController; view: BaseEvaluatedView; rows: BaseRow[]; actions: CellActions }) {
  const [editing, setEditing] = React.useState<{ row: string; column: string } | null>(null)
  const [target, setTarget] = React.useState<{ column: number; kind: Drag['kind'] } | null>(null)
  const drag = React.useRef<Drag | null>(null)
  const groupBy = view.groupBy
  if (!groupBy || !view.groups) {
    const options = controller.available.filter((column) => !UNGROUPABLE.includes(column.key) && column.widget !== 'aliases').map((column) => ({ value: column.key, label: column.label, icon: column.icon }))
    return (
      <div className="base-view base-kanban-placeholder">
        <Icon name="square-kanban" size={28} />
        <div className="base-kanban-placeholder-title">{text('kanbanAddColumns')}</div>
        <div className="base-kanban-placeholder-text">{text('kanbanChooseGroup')}</div>
        <Picker label={text('groupBy')} value="" placeholder={text('property')} disabled={controller.readonly} options={options}
          onChange={(property) => { if (property) controller.setGroupBy({ property, direction: 'ASC' }) }} />
      </div>
    )
  }
  const width = typeof view.options.columnWidth === 'number' && view.options.columnWidth >= 120 ? view.options.columnWidth : 280
  const byId = new Map(rows.map((row) => [row.id, row]))
  const groups = view.groups
  const writable = !controller.readonly && splitPropertyId(groupBy.property).type === 'note'
  const property = view.available.find((column) => column.key === groupBy.property)?.label ?? displayPropertyId(groupBy.property)

  const moveCard = (rowId: string, to: number): void => {
    const group = groups[to]
    const row = view.rows.find((item) => item.id === rowId)
    if (!group || !row || group.rowIds.includes(rowId) || !row.hasFrontmatter) return
    void controller.editProperty(rowId, displayPropertyId(groupBy.property), groupValue(group, view)).catch(() => {})
  }
  const moveColumn = (from: number, to: number): void => {
    if (from === to) return
    const labels = groups.map((group) => groupLabel(group.key))
    labels.splice(to, 0, labels.splice(from, 1)[0])
    controller.patch({ groupOrder: labels.filter((label) => label !== '') })
  }
  const newCard = (group: BaseGroup, anchor: HTMLElement): void => {
    void controller.newNote(false, undefined, undefined, writable ? { [displayPropertyId(groupBy.property)]: groupValue(group, view) } : undefined, { anchor, align: 'start', gap: 4 })
  }
  const accepts = (index: number): boolean => {
    const current = drag.current
    if (!current) return false
    return current.kind === 'column' ? current.from !== index : writable && current.from !== index
  }
  const finish = (): void => { drag.current = null; setTarget(null) }

  return (
    <div className="base-view base-kanban-view">
      <div className="base-kanban-board" style={{ ['--base-kanban-column-width' as string]: `${width}px` }}>
        {groups.map((group, index) => {
          const cards = group.rowIds.map((id) => byId.get(id)).filter((row): row is BaseRow => Boolean(row))
          const label = group.key === null ? text('none') : groupLabel(group.key)
          return (
            <section
              key={`${index}:${label}`}
              className={`base-kanban-column${target?.column === index ? ` is-drop-target is-${target.kind}-target` : ''}`}
              aria-label={`${property}: ${label}`}
              data-group={groupLabel(group.key)}
              onDragOver={(event) => {
                if (!accepts(index)) return
                event.preventDefault()
                event.dataTransfer.dropEffect = 'move'
                if (target?.column !== index) setTarget({ column: index, kind: drag.current!.kind })
              }}
              onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setTarget((value) => (value?.column === index ? null : value)) }}
              onDrop={(event) => {
                const current = drag.current
                const accepted = accepts(index)
                finish()
                if (!current || !accepted) return
                event.preventDefault()
                if (current.kind === 'card') moveCard(current.row, index)
                else moveColumn(current.from, index)
              }}
            >
              <header
                className="base-kanban-column-header"
                draggable={!controller.readonly}
                onDragStart={(event) => {
                  drag.current = { kind: 'column', from: index }
                  event.dataTransfer.effectAllowed = 'move'
                  event.dataTransfer.setData('text/plain', label)
                }}
                onDragEnd={finish}
              >
                <span className="base-kanban-column-title">{group.key === null ? text('none') : <CellValue cell={group.key} actions={actions} />}</span>
                <span className="base-kanban-column-count">{cards.length}</span>
              </header>
              <div className="base-kanban-cards">
                {cards.map((row) => (
                  <BaseCard
                    key={row.id}
                    controller={controller}
                    view={view}
                    row={row}
                    actions={actions}
                    editing={editing}
                    setEditing={setEditing}
                    className={!writable ? undefined : 'is-draggable'}
                    draggable={writable && row.hasFrontmatter && editing?.row !== row.id}
                    onDragStart={(event) => {
                      event.stopPropagation()
                      drag.current = { kind: 'card', row: row.id, from: index }
                      event.dataTransfer.effectAllowed = 'move'
                      event.dataTransfer.setData('text/plain', row.id)
                    }}
                    onDragEnd={finish}
                  />
                ))}
              </div>
              <button type="button" className="base-kanban-new" disabled={controller.readonly} onClick={(event) => newCard(group, event.currentTarget)}>
                <Icon name="plus" size={14} />
                <span>{text('new')}</span>
              </button>
            </section>
          )
        })}
      </div>
    </div>
  )
}
