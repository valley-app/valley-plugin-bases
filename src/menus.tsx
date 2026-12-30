import { React, api, text } from './runtime'
import { Icon } from './icons'
import { IconButton, MenuButton, Picker, SearchField, useReorder, type PickerOption } from './menuKit'
import type { BaseController } from './controller'
import type { BaseEditableView } from './configuration'
import { DEFAULT_VIEW_NAME, displayPropertyId, normalizePropertyId } from './engine/document'
import type { BaseColumn } from './engine/types'
import { useBaseViewActions, useLiveBaseController, noValue, stringValue } from './viewActions'
import { baseResultTable, controllerActions, csvTable, markdownTable, tabSeparatedTable } from './controllerActions'
import { uiText } from './localization'
import { FormulaInput } from './FormulaInput'
import { WEEK_DAYS, weekStartIndex } from './calendarLayout'

const VIEW_ICONS: Record<string, string> = { table: 'table', cards: 'layout-grid', list: 'list', map: 'map', kanban: 'square-kanban', calendar: 'calendar' }
export const viewIcon = (type: string | undefined): string => VIEW_ICONS[type ?? 'table'] ?? 'file-question'
const VIEW_TYPES = ['table', 'cards', 'list', 'map', 'kanban', 'calendar']

export function uniqueName(names: string[], base: string): string {
  if (!names.includes(base)) return base
  for (let n = 2; ; n++) if (!names.includes(`${base} ${n}`)) return `${base} ${n}`
}

// ---- Views -------------------------------------------------------------------------

export function ViewsMenu({ controller, close }: { controller: BaseController; close: () => void }) {
  controller = useLiveBaseController(controller)
  const views = controller.raw.views
  const [query, setQuery] = React.useState('')
  const [editing, setEditing] = React.useState<number | null>(null)
  const reorder = useReorder((from, to) => {
    const next = [...views]
    next.splice(to, 0, next.splice(from, 1)[0])
    controller.viewsPatch(next)
    if (from === controller.index) controller.setActive(to)
  }, 'view')
  useBaseViewActions(controller, {
    'view-picker-search': { effect: 'write', schema: stringValue, state: query, run: value => setQuery(value) },
    'configure-view-open': { effect: 'write', schema: { type: 'integer', minimum: 0, maximum: Math.max(0, views.length - 1) }, state: editing, run: value => setEditing(value) },
  })
  if (editing !== null && views[editing]) return <ViewOptions controller={controller} index={editing} back={() => setEditing(null)} close={close} />
  const shown = views.map((view, index) => ({ view, index })).filter(({ view }) => (view.name ?? '').toLowerCase().includes(query.toLowerCase()))
  return (
    <div className="base-menu">
      <SearchField className="base-menu-search" label={text('search')} placeholder={text('searchPlaceholder')} value={query} onChange={setQuery} />
      <div className="base-menu-section">
        {!shown.length && <div className="base-menu-empty" role="status">{text('noResults')}</div>}
        {shown.map(({ view, index }) => (
          <div key={index} className={`base-menu-row base-view-row${index === controller.index ? ' is-active' : ''}`} {...reorder(index, !controller.readonly)}>
            <button type="button" className="base-menu-item" aria-current={index === controller.index ? 'true' : undefined} onClick={() => { controller.setActive(index); close() }}>
              <Icon name={viewIcon(view.type)} size={16} />
              <span className="base-menu-item-label">{view.name}</span>
            </button>
            <IconButton icon="chevron-right" label={text('configureView')} onClick={() => setEditing(index)} />
          </div>
        ))}
      </div>
      <div className="base-menu-separator" />
      <MenuButton
        icon="plus"
        label={text('addView')}
        disabled={controller.readonly}
        onClick={() => {
          const existing: BaseEditableView[] = views.length ? views : [{ type: 'table', name: DEFAULT_VIEW_NAME }]
          const name = uniqueName(existing.map((view) => view.name ?? ''), DEFAULT_VIEW_NAME)
          controller.viewsPatch([...existing, { type: 'table', name }])
          controller.setActive(existing.length)
          setEditing(existing.length)
        }}
      />
    </div>
  )
}

function Slider({ label, value, min, max, step, onChange, disabled }: { label: string; value: number; min: number; max: number; step: number; onChange: (value: number) => void; disabled?: boolean }) {
  return (
    <label className="base-option">
      <span className="base-option-label">{label}</span>
      <span className="base-option-slider">
        <input type="range" min={min} max={max} step={step} value={value} disabled={disabled} onChange={(event) => onChange(Number(event.target.value))} />
        <span className="base-option-value">{value}</span>
      </span>
    </label>
  )
}

/** A text field of a menu. It saves only what was typed; until then it shows the value of the base, also one that changed on disk meanwhile. */
function useField(value: string) {
  const [draft, setDraft] = React.useState(value)
  const state = React.useRef<'shown' | 'typed' | 'sent'>('shown')
  React.useEffect(() => { if (state.current !== 'typed') { state.current = 'shown'; setDraft(value) } }, [value])
  return {
    draft,
    type: (next: string): void => { state.current = 'typed'; setDraft(next) },
    /** Whether there is typed text to save. It counts as saved once the base shows a new value, so a refused save is tried again. */
    take: (): boolean => { if (state.current === 'shown') return false; state.current = 'sent'; return true },
  }
}

function TextField({ value, disabled, placeholder, onSave }: { value: string; disabled: boolean; placeholder?: string; onSave: (value: string) => void }) {
  const field = useField(value)
  return <input className="base-option-input" disabled={disabled} placeholder={placeholder} value={field.draft} onChange={(event) => field.type(event.target.value)} onBlur={() => { if (field.take()) onSave(field.draft) }} />
}

function ViewOptions({ controller, index, back, close }: { controller: BaseController; index: number; back: () => void; close: () => void }) {
  const views = controller.raw.views
  const view = views[index]
  const readonly = controller.readonly
  const field = useField(view.name ?? ''), name = field.draft
  const update = (patch: Partial<BaseEditableView> & Record<string, unknown>): void =>
    controller.viewsPatch(views.map((item, i) => (i === index ? ({ ...item, ...patch } as BaseEditableView) : item)))
  const properties: PickerOption[] = [{ value: '', label: text('none'), icon: 'ban' }, ...controller.available.filter((column) => column.kind !== 'file' || column.key === 'file.file').map((column) => ({ value: displayPropertyId(column.key), label: column.label, icon: column.icon }))]
  const type = view.type ?? 'table'
  const raw = (controller.raw.originalViews[index] ?? {}) as Record<string, unknown>
  useBaseViewActions(controller, { ...controllerActions(controller, index), 'configure-view-back': { effect: 'write', schema: noValue, state: index, run: () => back() } })
  const nameError = !name.trim() ? text('emptyViewName') : views.some((item, i) => i !== index && item.name === name.trim()) ? text('duplicateViewName') : ''
  return (
    <div className="base-menu base-view-options">
      <div className="base-menu-header">
        <IconButton icon="chevron-right" className="is-back" label={text('views')} onClick={back} />
        <span className="base-menu-title">{view.name}</span>
      </div>
      <label className="base-option">
        <span className="base-option-label">{text('viewName')}</span>
        <input
          className="base-option-input"
          value={name}
          disabled={readonly}
          aria-invalid={nameError ? 'true' : undefined}
          onChange={(event) => field.type(event.target.value)}
          onBlur={() => { if (!nameError && field.take() && name.trim() !== view.name) update({ name: name.trim() }) }}
          onKeyDown={(event) => { if (event.key === 'Enter') (event.target as HTMLInputElement).blur() }}
        />
      </label>
      {nameError && <div className="base-option-error">{nameError}</div>}
      <div className="base-option">
        <span className="base-option-label">{text('layout')}</span>
        <Picker label={text('layout')} value={type} disabled={readonly} options={VIEW_TYPES.map((value) => ({ value, label: text(value), icon: viewIcon(value) }))} onChange={(next) => update({ type: next })} />
      </div>
      {type === 'table' && (
        <div className="base-option">
          <span className="base-option-label">{text('rowHeight')}</span>
          <Picker label={text('rowHeight')} value={view.rowHeight ?? ''} disabled={readonly}
            options={[{ value: '', label: text('rowShort') }, { value: 'medium', label: text('rowMedium') }, { value: 'tall', label: text('rowTall') }, { value: 'extra', label: text('rowExtraTall') }]}
            onChange={(rowHeight) => update({ rowHeight: rowHeight || undefined })} />
        </div>
      )}
      {type === 'kanban' && (
        <Slider label={text('columnWidth')} min={180} max={480} step={10} disabled={readonly} value={Number(raw.columnWidth) || 280} onChange={(columnWidth) => update({ columnWidth })} />
      )}
      {type === 'calendar' && (
        <>
          {(['startDate', 'endDate'] as const).map((key) => (
            <div key={key} className="base-option">
              <span className="base-option-label">{text(key === 'startDate' ? 'calendarStartDate' : 'calendarEndDate')}</span>
              <Picker label={text(key === 'startDate' ? 'calendarStartDate' : 'calendarEndDate')} value={typeof raw[key] === 'string' && raw[key] ? displayPropertyId(normalizePropertyId(raw[key] as string)) : ''} disabled={readonly} placeholder={text('property')}
                options={properties.filter((option) => !option.value.startsWith('file.') || option.value === 'file.ctime' || option.value === 'file.mtime')}
                onChange={(value) => update({ [key]: value ? normalizePropertyId(value) : undefined })} />
            </div>
          ))}
          <div className="base-option">
            <span className="base-option-label">{text('calendarWeekStart')}</span>
            <Picker label={text('calendarWeekStart')} value={WEEK_DAYS[weekStartIndex(raw.weekStartDay)]} disabled={readonly}
              options={[...WEEK_DAYS.slice(1), WEEK_DAYS[0]].map((day) => ({ value: day, label: text(`calendar${day[0].toUpperCase()}${day.slice(1)}`) }))}
              onChange={(weekStartDay) => update({ weekStartDay })} />
          </div>
        </>
      )}
      {(type === 'cards' || type === 'kanban') && (
        <>
          {type === 'cards' && <Slider label={text('cardSize')} min={50} max={800} step={10} disabled={readonly} value={Number(view.cardSize) || 200} onChange={(cardSize) => update({ cardSize })} />}
          <div className="base-option">
            <span className="base-option-label">{text('imageProperty')}</span>
            <Picker label={text('imageProperty')} value={view.image ? displayPropertyId(normalizePropertyId(view.image)) : ''} disabled={readonly} options={properties} placeholder={text('property')} onChange={(image) => update({ image: image || undefined })} />
          </div>
          <div className="base-option">
            <span className="base-option-label">{text('imageFit')}</span>
            <Picker label={text('imageFit')} value={view.imageFit ?? ''} disabled={readonly} options={[{ value: '', label: text('imageCover') }, { value: 'contain', label: text('imageContain') }]} onChange={(imageFit) => update({ imageFit: imageFit || undefined })} />
          </div>
          <Slider label={text('imageAspectRatio')} min={0.25} max={2.5} step={0.05} disabled={readonly} value={Number(view.imageAspectRatio) || 1} onChange={(imageAspectRatio) => update({ imageAspectRatio })} />
        </>
      )}
      {type === 'list' && (
        <>
          <div className="base-option">
            <span className="base-option-label">{text('markers')}</span>
            <Picker label={text('markers')} value={view.markers ?? 'bullet'} disabled={readonly} options={[{ value: 'bullet', label: text('markerBullet') }, { value: 'number', label: text('markerNumber') }, { value: 'none', label: text('none') }]} onChange={(markers) => update({ markers: markers === 'bullet' ? undefined : markers })} />
          </div>
          <label className="base-option is-toggle">
            <span className="base-option-label">{text('indentProperties')}</span>
            <input type="checkbox" className="base-toggle" disabled={readonly} checked={view.indentProperties === true} onChange={(event) => update({ indentProperties: event.target.checked || undefined })} />
          </label>
          {view.indentProperties !== true && (
            <label className="base-option">
              <span className="base-option-label">{text('propertySeparator')}</span>
              <TextField disabled={readonly} value={view.separator ?? ', '} onSave={(separator) => update({ separator: separator === ', ' ? undefined : separator })} />
            </label>
          )}
        </>
      )}
      {type === 'map' && (
        <>
          <Slider label={text('mapHeight')} min={200} max={800} step={20} disabled={readonly} value={Number(raw.mapHeight) || 400} onChange={(mapHeight) => update({ mapHeight })} />
          <label className="base-option">
            <span className="base-option-label">{text('mapCenter')}</span>
            <TextField placeholder={uiText('auto.fa7374513f37')} disabled={readonly} value={typeof raw.center === 'string' ? raw.center : ''} onSave={(center) => update({ center: center || undefined })} />
          </label>
          <Slider label={text('mapDefaultZoom')} min={1} max={18} step={1} disabled={readonly} value={Number(raw.defaultZoom) || 4} onChange={(defaultZoom) => update({ defaultZoom })} />
          <Slider label={text('mapMinZoom')} min={0} max={24} step={1} disabled={readonly} value={Number(raw.minZoom) || 0} onChange={(minZoom) => update({ minZoom })} />
          <Slider label={text('mapMaxZoom')} min={0} max={24} step={1} disabled={readonly} value={Number(raw.maxZoom) || 18} onChange={(maxZoom) => update({ maxZoom })} />
          {(['coordinates', 'markerIcon', 'markerColor'] as const).map((key) => (
            <div key={key} className="base-option">
              <span className="base-option-label">{text(`map_${key}`)}</span>
              <Picker label={text(`map_${key}`)} value={typeof raw[key] === 'string' ? displayPropertyId(normalizePropertyId(raw[key] as string)) : ''} disabled={readonly} placeholder={text('property')}
                options={properties.filter((option) => !option.value.startsWith('file.'))}
                onChange={(value) => update({ [key]: value ? normalizePropertyId(value) : undefined })} />
            </div>
          ))}
        </>
      )}
      <div className="base-menu-separator" />
      <MenuButton icon="layers-2" label={text('defaultView')} disabled={readonly || index === 0} onClick={() => {
        const next = [...views]
        next.unshift(next.splice(index, 1)[0])
        controller.viewsPatch(next)
        controller.setActive(0)
        back()
      }} />
      <MenuButton icon="files" label={text('duplicateView')} disabled={readonly} onClick={() => {
        const names = views.map((item) => item.name ?? '')
        const original = view.name || DEFAULT_VIEW_NAME
        const stem = / \d+$/.test(original) ? original.replace(/ \d+$/, '') : null
        const copy = { ...view, name: uniqueName(names, stem && names.includes(stem) ? stem : original) }
        controller.viewsPatch([...views, copy])
        controller.setActive(views.length)
        back()
      }} />
      <MenuButton icon="trash-2" danger label={text('deleteView')} disabled={readonly} onClick={() => {
        const next = views.filter((_, i) => i !== index)
        controller.viewsPatch(next)
        controller.setActive(Math.max(0, Math.min(index - 1, next.length - 1)))
        close()
      }} />
    </div>
  )
}

// ---- Results -----------------------------------------------------------------------

export function ResultsMenu({ controller, close }: { controller: BaseController; close: () => void }) {
  controller = useLiveBaseController(controller)
  const view = controller.view!
  const field = useField(view.limit ? String(view.limit) : ''), limit = field.draft
  const table = (): string[][] => baseResultTable(controller)
  const commit = (): void => {
    if (!field.take()) return
    const n = Number(limit)
    controller.patch({ limit: limit.trim() && Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined })
  }
  return (
    <div className="base-menu base-results-menu">
      <label className="base-option">
        <span className="base-option-label">{text('limitResults')}</span>
        <input className="base-option-input" type="number" min={1} placeholder={text('limitPlaceholder')} disabled={controller.readonly} value={limit}
          onChange={(event) => field.type(event.target.value)} onBlur={commit} onKeyDown={(event) => { if (event.key === 'Enter') commit() }} />
      </label>
      <div className="base-menu-separator" />
      <MenuButton icon="rotate-ccw" label={text('showAll')} disabled={controller.readonly || !view.limit} onClick={() => controller.patch({ limit: undefined })} />
      <MenuButton icon="copy" label={text('copyToClipboard')} onClick={() => { void api.ui.writeClipboardText(tabSeparatedTable(controller)); close() }} />
      <MenuButton icon="file-text" label={text('copyAsMarkdown')} onClick={() => { void api.ui.writeClipboardText(markdownTable(table())); close() }} />
      <MenuButton icon="file-down" label={text('exportCsv')} onClick={() => {
        void api.files.downloadFile(`${controller.doc.name}.csv`, csvTable(controller)).then((path) => controller.setNotice(path ? { message: text('exportedTo', { path }), path } : { message: text('exportFailed') }))
        close()
      }} />
    </div>
  )
}

// ---- Sort --------------------------------------------------------------------------

function directionLabels(column: BaseColumn | undefined): [string, string] {
  const widget = column?.widget
  if (widget === 'date' || widget === 'datetime' || column?.key === 'file.ctime' || column?.key === 'file.mtime') return [text('sortOldNew'), text('sortNewOld')]
  if (widget === 'number' || widget === 'checkbox' || column?.key === 'file.size') return [text('sort01'), text('sort10')]
  return [text('sortAZ'), text('sortZA')]
}

const directionOptions = (asc: string, desc: string): PickerOption[] =>
  [{ value: 'ASC', label: asc, icon: 'arrow-up-narrow-wide' }, { value: 'DESC', label: desc, icon: 'arrow-down-wide-narrow' }]

const GROUP_EXCLUDED = ['file.file', 'file.path', 'file.ctime', 'file.mtime', 'file.name', 'file.fullname', 'file.basename']

export function SortMenu({ controller }: { controller: BaseController }) {
  controller = useLiveBaseController(controller)
  const view = controller.view!
  const readonly = controller.readonly
  const [sort, setSort] = React.useState(view.sort.map((rule) => ({ ...rule })))
  const saved = JSON.stringify(view.sort)
  React.useEffect(() => { setSort(JSON.parse(saved)) }, [saved])
  const [pending, setPending] = React.useState(false)
  const options = controller.available.map((column) => ({ value: column.key, label: column.label, icon: column.icon }))
  const columnOf = (key: string) => controller.available.find((column) => column.key === key)
  const save = (next: typeof sort): void => {
    setSort(next)
    controller.patch({ sort: next.length ? next.map((rule) => ({ property: displayPropertyId(rule.property), direction: rule.direction })) : undefined })
  }
  const reorder = useReorder((from, to) => { const next = [...sort]; next.splice(to, 0, next.splice(from, 1)[0]); save(next) }, 'sort')
  const direction = (property: string | undefined, value: 'ASC' | 'DESC', onChange: (value: 'ASC' | 'DESC') => void) => {
    const [asc, desc] = directionLabels(property ? columnOf(property) : undefined)
    return <Picker label={text('direction')} value={value} disabled={readonly} options={directionOptions(asc, desc)} onChange={(next) => onChange(next as 'ASC' | 'DESC')} />
  }
  return (
    <div className="base-menu base-sort-menu">
      <div className="base-menu-section-title">{text('sortBy')}</div>
      {sort.map((rule, index) => (
        <div key={index} className="base-sort-row" {...reorder(index, !readonly)}>
          <span className="base-grip"><Icon name="grip-vertical" size={14} /></span>
          <span className="base-picker-group">
            <Picker label={text('property')} icon={columnOf(rule.property)?.icon} value={rule.property} disabled={readonly} options={options}
              onChange={(property) => save(sort.map((item, i) => (i === index ? { ...item, property } : item)))} />
            {direction(rule.property, rule.direction, (next) => save(sort.map((item, i) => (i === index ? { ...item, direction: next } : item))))}
          </span>
          <IconButton icon="trash-2" label={text('remove')} disabled={readonly} onClick={() => save(sort.filter((_, i) => i !== index))} />
        </div>
      ))}
      {(pending || !sort.length) && (
        <div className="base-sort-row">
          <span className="base-grip"><Icon name="grip-vertical" size={14} /></span>
          <span className="base-picker-group">
            <Picker label={text('property')} value="" placeholder={text('property')} disabled={readonly} options={options} onChange={(property) => { setPending(false); save([...sort, { property, direction: 'ASC' }]) }} />
            {direction(undefined, 'ASC', () => {})}
          </span>
          <IconButton icon="trash-2" label={text('remove')} disabled={readonly || !pending} onClick={() => setPending(false)} />
        </div>
      )}
      <MenuButton icon="plus" label={text('addSort')} disabled={readonly} onClick={() => setPending(true)} />
    </div>
  )
}

export function GroupMenu({ controller }: { controller: BaseController }) {
  controller = useLiveBaseController(controller)
  const group = controller.view!.groupBy
  const readonly = controller.readonly
  const columnOf = (key: string) => controller.available.find((column) => column.key === key)
  const options = controller.available
    .filter((column) => !GROUP_EXCLUDED.includes(column.key) && column.widget !== 'aliases')
    .map((column) => ({ value: column.key, label: column.label, icon: column.icon }))
  const [asc, desc] = directionLabels(group ? columnOf(group.property) : undefined)
  return (
    <div className="base-menu base-group-menu">
      <div className="base-menu-section-title">{text('groupBy')}</div>
      <div className="base-sort-row">
        <span className="base-picker-group">
          <Picker label={text('groupBy')} icon={group ? columnOf(group.property)?.icon : undefined} value={group?.property ?? ''} placeholder={text('property')} disabled={readonly}
            options={options} onChange={(property) => controller.setGroupBy({ property, direction: group?.direction ?? 'ASC' })} />
          <Picker label={text('direction')} value={group?.direction ?? 'ASC'} disabled={readonly || !group} options={directionOptions(asc, desc)}
            onChange={(next) => group && controller.setGroupBy({ property: group.property, direction: next as 'ASC' | 'DESC' })} />
        </span>
        <IconButton icon="trash-2" label={text('removeGroup')} disabled={readonly || !group} onClick={() => controller.setGroupBy(null)} />
      </div>
    </div>
  )
}

// ---- Filter ------------------------------------------------------------------------

type FilterNode = string | { and: FilterNode[] } | { or: FilterNode[] } | { not: FilterNode[] }
type Conjunction = 'and' | 'or' | 'not'

function asGroup(value: unknown): { kind: Conjunction; items: FilterNode[] } {
  if (typeof value === 'string') return { kind: 'and', items: [value] }
  if (Array.isArray(value)) return { kind: 'and', items: value as FilterNode[] }
  if (value && typeof value === 'object') {
    const key = Object.keys(value)[0] as Conjunction
    const items = (value as Record<string, unknown>)[key]
    if (['and', 'or', 'not'].includes(key)) return { kind: key, items: Array.isArray(items) ? (items as FilterNode[]) : [] }
  }
  return { kind: 'and', items: [] }
}
export const countFilters = (value: unknown): number => {
  if (value === undefined || value === null) return 0
  if (typeof value === 'string') return 1
  return asGroup(value).items.reduce((total, item) => total + countFilters(item), 0)
}

interface Operator { value: string; label: string; fn?: string; inverse?: boolean; noValue?: boolean }

function kindOf(key: string, column: BaseColumn | undefined): 'file' | 'text' | 'number' | 'date' | 'checkbox' | 'list' | 'unknown' {
  if (key === 'file.file') return 'file'
  if (key === 'file.size') return 'number'
  if (key === 'file.ctime' || key === 'file.mtime') return 'date'
  if (key === 'file.tags' || key === 'file.links' || key === 'file.backlinks' || key === 'file.embeds') return 'list'
  if (key.startsWith('file.')) return 'text'
  if (key.startsWith('formula.')) return column?.valueType ?? 'unknown'
  switch (column?.widget) {
    case 'number': return 'number'
    case 'date': case 'datetime': return 'date'
    case 'checkbox': return 'checkbox'
    case 'multitext': case 'tags': case 'aliases': return 'list'
    case 'text': return 'text'
  }
  return 'unknown'
}

function operatorsFor(kind: ReturnType<typeof kindOf>): Operator[] {
  const out: Operator[] = []
  const fns: Record<string, string[]> = {
    file: ['hasLink', 'inFolder', 'hasTag', 'hasProperty'],
    text: ['startsWith', 'endsWith', 'isEmpty', 'contains', 'containsAny', 'containsAll'],
    number: ['isEmpty'], date: ['isEmpty'], checkbox: [], unknown: ['isEmpty'],
    list: ['isEmpty', 'contains', 'containsAny', 'containsAll'],
  }
  if (kind !== 'file') {
    const pick = (fallback: string, number: string, date: string, list?: string): string => text(kind === 'number' ? number : kind === 'date' ? date : kind === 'list' && list ? list : fallback)
    out.push({ value: '==', label: pick('opIs', 'opEq', 'opOn', 'opIsExactly') })
    out.push({ value: '!=', label: pick('opIsNot', 'opNeq', 'opNotOn', 'opIsNotExactly') })
    if (kind === 'number' || kind === 'date') {
      out.push({ value: '<', label: pick('opLt', 'opLt', 'opBefore') }, { value: '<=', label: pick('opLte', 'opLte', 'opOnOrBefore') })
      out.push({ value: '>', label: pick('opGt', 'opGt', 'opAfter') }, { value: '>=', label: pick('opGte', 'opGte', 'opOnOrAfter') })
    }
  }
  for (const fn of fns[kind]) out.push({ value: fn.toLowerCase(), fn, label: text(`fn_${fn}`), noValue: fn === 'isEmpty' })
  for (const fn of fns[kind]) out.push({ value: `!${fn.toLowerCase()}`, fn, inverse: true, label: text(`fn_${fn}_not`), noValue: fn === 'isEmpty' })
  return out
}

const IDENT = /^[A-Za-z_$][\w$]*$/
export function propertyExpression(key: string): string {
  const { type, name } = key.startsWith('file.') ? { type: 'file', name: key.slice(5) } : key.startsWith('formula.') ? { type: 'formula', name: key.slice(8) } : { type: 'note', name: key.replace(/^note\./, '') }
  if (type === 'file') return key === 'file.file' ? 'file' : `file.${name}`
  if (type === 'formula') return IDENT.test(name) ? `formula.${name}` : `formula[${JSON.stringify(name)}]`
  return IDENT.test(name) && !['file', 'formula', 'note', 'this', 'true', 'false', 'null'].includes(name) ? name : `note[${JSON.stringify(name)}]`
}
function parseProperty(expression: string): string | null {
  const trimmed = expression.trim()
  if (trimmed === 'file') return 'file.file'
  let match = /^(file|formula|note)\.([A-Za-z_$][\w$]*)$/.exec(trimmed)
  if (match) return match[1] === 'note' ? `note.${match[2]}` : `${match[1]}.${match[2]}`
  match = /^(formula|note)\[("(?:[^"\\]|\\.)*")\]$/.exec(trimmed)
  if (match) return `${match[1]}.${JSON.parse(match[2])}`
  if (IDENT.test(trimmed)) return `note.${trimmed}`
  return null
}
const literal = (value: string, kind: string): string =>
  kind === 'number' && value.trim() && Number.isFinite(Number(value)) ? String(Number(value)) : kind === 'checkbox' && (value === 'true' || value === 'false') ? value : JSON.stringify(value)
const parseLiteral = (value: string): string | null => {
  const trimmed = value.trim()
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed) || trimmed === 'true' || trimmed === 'false') return trimmed
  if (/^"(?:[^"\\]|\\.)*"$/.test(trimmed)) return JSON.parse(trimmed) as string
  return null
}

interface SimpleFilter { property: string; operator: string; value: string }
function parseSimple(expression: string): SimpleFilter | null {
  let match = /^(!)?\s*(.+?)\.(hasLink|inFolder|hasTag|hasProperty|startsWith|endsWith|isEmpty|contains|containsAny|containsAll)\((.*)\)$/.exec(expression.trim())
  if (match) {
    const property = parseProperty(match[2])
    if (!property) return null
    const args = match[4].trim() ? match[4].split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((part) => parseLiteral(part)) : []
    if (args.some((arg) => arg === null)) return null
    return { property, operator: `${match[1] ? '!' : ''}${match[3].toLowerCase()}`, value: args.join(', ') }
  }
  match = /^(.+?)\s*(==|!=|<=|>=|<|>)\s*(.+)$/.exec(expression.trim())
  if (match) {
    const property = parseProperty(match[1])
    const value = parseLiteral(match[3])
    if (!property || value === null) return null
    return { property, operator: match[2], value }
  }
  return null
}
function buildSimple(filter: SimpleFilter, kind: string): string {
  const expression = propertyExpression(filter.property)
  const operator = operatorsFor(kind as ReturnType<typeof kindOf>).find((item) => item.value === filter.operator)
  if (operator?.fn) {
    const values = operator.noValue ? [] : ['containsAny', 'containsAll', 'hasTag'].includes(operator.fn) ? filter.value.split(',').map((part) => part.trim()).filter(Boolean) : [filter.value]
    return `${operator.inverse ? '!' : ''}${expression}.${operator.fn}(${values.map((value) => JSON.stringify(value)).join(', ')})`
  }
  return `${expression} ${filter.operator} ${literal(filter.value, kind)}`
}

function FilterRow({ value, label, controller, onChange, onRemove, actionPath, initial }: { value: string; label: string; controller: BaseController; onChange: (value: string) => void; onRemove: () => void; actionPath: string; initial?: SimpleFilter }) {
  const { DateField } = api.ui.settings
  const parsed = parseSimple(value)
  const [advanced, setAdvanced] = React.useState(!parsed && value !== '')
  const [draft, setDraft] = React.useState(value)
  const [filter, setFilter] = React.useState<SimpleFilter>(parsed ?? initial ?? { property: '', operator: '==', value: '' })
  React.useEffect(() => { setDraft(value); const next = parseSimple(value); if (next) setFilter(next) }, [value])
  const readonly = controller.readonly
  const properties = [{ key: 'file.file', label: text('fileProperty'), icon: 'file' } as BaseColumn, ...controller.available]
  const column = properties.find((item) => item.key === filter.property)
  const kind = kindOf(filter.property, column)
  const operators = operatorsFor(kind)
  const operator = operators.find((item) => item.value === filter.operator) ?? operators[0]
  const commit = (next: SimpleFilter): void => {
    setFilter(next)
    if (!next.property) return
    const nextKind = kindOf(next.property, properties.find((item) => item.key === next.property))
    const nextOperator = operatorsFor(nextKind).find((item) => item.value === next.operator)
    if (nextOperator?.noValue || next.value.trim()) onChange(buildSimple(next, nextKind))
  }
  /** Keeps what the new property can show: a text it has no control for becomes the unchecked box the row draws. */
  const choose = (property: string): void => {
    const nextKind = kindOf(property, properties.find((item) => item.key === property)), nextOps = operatorsFor(nextKind)
    const kept = nextKind !== 'checkbox' || !value && !filter.value.trim() || filter.value === 'true' ? filter.value : 'false'
    commit({ property, operator: nextOps.some((item) => item.value === filter.operator) ? filter.operator : nextOps[0].value, value: kept })
  }
  useBaseViewActions(controller, {
    [`filter:${actionPath}:property`]: { effect: 'write', schema: { enum: [...new Set(properties.map(item => item.key))] }, state: filter, run: choose },
    [`filter:${actionPath}:operator`]: { effect: 'write', schema: { enum: operators.map(item => item.value) }, run: operator => commit({ ...filter, operator }) },
    [`filter:${actionPath}:value`]: { effect: 'write', schema: stringValue, run: value => commit({ ...filter, value }) },
    [`filter:${actionPath}:mode`]: { effect: 'write', schema: { enum: ['simple', 'advanced'] }, state: advanced, run: mode => { if (mode === 'simple') { const next = parseSimple(draft); if (!next) throw Object.assign(new Error('This expression cannot use the simple editor.'), { outcome: 'not-applied' }); setFilter(next); setAdvanced(false) } else { setDraft(value); setAdvanced(true) } } },
    [`filter:${actionPath}:expression`]: { effect: 'write', schema: stringValue, state: draft, run: value => { setDraft(value); onChange(value) } },
    [`filter:${actionPath}:remove`]: { effect: 'write', schema: noValue, run: () => onRemove() },
  })
  return (
    <div className="base-filter-row">
      <span className="base-filter-conjunction">{label}</span>
      <span className="base-filter-fields">
        {advanced ? (
          <input className="base-filter-advanced" placeholder={text('advancedFilter')} value={draft} disabled={readonly}
            onChange={(event) => setDraft(event.target.value)} onBlur={() => { if (draft !== value) onChange(draft) }}
            onKeyDown={(event) => { if (event.key === 'Enter') (event.target as HTMLInputElement).blur() }} />
        ) : (
          <>
            <Picker label={text('property')} icon={column?.icon} value={filter.property} placeholder={text('property')} disabled={readonly}
              options={properties.map((item) => ({ value: item.key, label: item.label, icon: item.icon }))}
              onChange={choose} />
            <Picker label={text('operator')} value={operator.value} disabled={readonly || !filter.property} options={operators.map((item) => ({ value: item.value, label: item.label }))}
              onChange={(next) => commit({ ...filter, operator: next })} />
            {!operator.noValue && (
              kind === 'checkbox' && !operator.fn ? (
                <input type="checkbox" className="base-checkbox" disabled={readonly} checked={filter.value === 'true'} onChange={(event) => commit({ ...filter, value: event.target.checked ? 'true' : 'false' })} />
              ) : kind === 'date' && !operator.fn ? (
                <DateField className="base-filter-value" ariaLabel={text('value')} disabled={readonly} value={filter.value} onChange={(next) => commit({ ...filter, value: next })} />
              ) : (
                <input className="base-filter-value" type={kind === 'number' && !operator.fn ? 'number' : 'text'} disabled={readonly} value={filter.value}
                  onChange={(event) => setFilter({ ...filter, value: event.target.value })} onBlur={() => commit(filter)}
                  onKeyDown={(event) => { if (event.key === 'Enter') commit(filter) }} />
              )
            )}
          </>
        )}
      </span>
      <IconButton icon={advanced ? 'arrow-right' : 'code-xml'} label={text(advanced ? 'simpleFilter' : 'advancedFilter')} onClick={() => {
        if (advanced) { const next = parseSimple(draft); if (next) { setFilter(next); setAdvanced(false) } }
        else { setDraft(value); setAdvanced(true) }
      }} />
      <IconButton icon="trash-2" label={text('removeFilter')} disabled={readonly} onClick={onRemove} />
    </div>
  )
}

const DRAFT_RULE = -1

function FilterGroup({ value, controller, onChange, onRemove, nested, actionPath }: { value: unknown; controller: BaseController; onChange: (value: FilterNode | undefined) => void; onRemove?: () => void; nested?: boolean; actionPath: string }) {
  const group = asGroup(value)
  const items = group.items
  const [draftKind, setDraftKind] = React.useState<Conjunction | null>(null)
  const [pending, setPending] = React.useState<number[]>([])
  const nextPending = React.useRef(0)
  const kind = items.length || nested ? group.kind : draftKind ?? group.kind
  const readonly = controller.readonly
  const publish = (nextKind: Conjunction, nextItems: FilterNode[]): void => {
    if (!nextItems.length && !nested) { setDraftKind(nextKind); if (items.length) onChange(undefined); return }
    onChange({ [nextKind]: nextItems } as FilterNode)
  }
  // An empty top-level section shows one draft rule (file links to …) that is written only once it is complete; Add filter replaces it with a blank rule.
  const draft = !nested && !items.length && !pending.length
  const rows = draft ? [DRAFT_RULE] : pending
  const addRule = (): void => setPending((current) => [...(draft ? [] : current), nextPending.current++])
  const dropPending = (id: number): void => setPending((current) => current.filter((item) => item !== id))
  useBaseViewActions(controller, {
    [`filter:${actionPath}:kind`]: { effect: 'write', schema: { enum: ['and', 'or', 'not'] }, state: value, run: next => publish(next, items) },
    [`filter:${actionPath}:rule-add`]: { effect: 'write', schema: noValue, run: () => addRule() },
    [`filter:${actionPath}:group-add`]: { effect: 'write', schema: noValue, run: () => publish(kind, [...items, { and: [] }]) },
    ...(onRemove ? { [`filter:${actionPath}:remove`]: { effect: 'write' as const, schema: noValue, run: () => onRemove() } } : {}),
  })
  const joiner = kind === 'or' || kind === 'not' ? text('joinOr') : text('joinAnd')
  return (
    <div className={`base-filter-group${nested ? ' is-nested' : ''}`}>
      <div className="base-filter-group-header">
        <Picker label={text('match')} value={kind} disabled={readonly}
          options={[{ value: 'and', label: text('allTrue') }, { value: 'or', label: text('anyTrue') }, { value: 'not', label: text('noneTrue') }]}
          onChange={(next) => publish(next as Conjunction, items)} />
        {onRemove && <IconButton icon="trash-2" label={text('remove')} disabled={readonly} onClick={onRemove} />}
      </div>
      {items.map((item, index) => typeof item === 'string' ? (
        <FilterRow key={index} actionPath={`${actionPath}.${index}`} value={item} label={index === 0 ? text('where') : joiner} controller={controller}
          onChange={(next) => publish(kind, items.map((existing, i) => (i === index ? next : existing)))}
          onRemove={() => publish(kind, items.filter((_, i) => i !== index))} />
      ) : (
        <FilterGroup key={index} actionPath={`${actionPath}.${index}`} nested value={item} controller={controller}
          onChange={(next) => publish(kind, next === undefined ? items.filter((_, i) => i !== index) : items.map((existing, i) => (i === index ? next : existing)))}
          onRemove={() => publish(kind, items.filter((_, i) => i !== index))} />
      ))}
      {rows.map((id, index) => (
        <FilterRow key={`pending-${id}`} actionPath={`${actionPath}.${items.length + index}`} value="" label={items.length + index === 0 ? text('where') : joiner} controller={controller}
          initial={id === DRAFT_RULE ? { property: 'file.file', operator: 'haslink', value: '' } : undefined}
          onChange={(next) => { if (!next.trim()) return; dropPending(id); publish(kind, [...items, next]) }}
          onRemove={() => dropPending(id)} />
      ))}
      <div className="base-filter-actions">
        <MenuButton icon="plus" label={text('addFilter')} disabled={readonly} onClick={addRule} />
        <MenuButton icon="plus" label={text('addFilterGroup')} disabled={readonly} onClick={() => publish(kind, [...items, { and: [] }])} />
      </div>
    </div>
  )
}

export function FilterMenu({ controller }: { controller: BaseController }) {
  controller = useLiveBaseController(controller)
  const view = controller.view!
  const [open, setOpen] = React.useState<{ all: boolean; view: boolean }>({ all: false, view: true })
  const sections = [
    { key: 'all' as const, label: text('allViews'), value: controller.raw.filters, save: (next: unknown) => controller.patch({ filters: next }, true) },
    { key: 'view' as const, label: text('thisView'), value: view.filters, save: (next: unknown) => controller.patch({ filters: next }) },
  ]
  useBaseViewActions(controller, Object.fromEntries(sections.map(section => [`filter-section:${section.key}`, { effect: 'write' as const, schema: { type: 'boolean' }, state: open[section.key], run: (value: boolean) => setOpen({ ...open, [section.key]: value }) }])))
  return (
    <div className="base-menu base-filter-menu">
      {sections.map((section) => (
        <div key={section.key} className="base-filter-section">
          <button type="button" className="base-filter-section-header" onClick={() => setOpen({ ...open, [section.key]: !open[section.key] })}>
            <Icon name={open[section.key] ? 'chevron-down' : 'chevron-right'} size={14} />
            <span>{section.label}</span>
            <span className="base-badge">{countFilters(section.value)}</span>
          </button>
          {open[section.key] && <FilterGroup actionPath={section.key} value={section.value} controller={controller} onChange={(next) => section.save(next)} />}
        </div>
      ))}
    </div>
  )
}

/** A filter tree as one readable expression: nested groups in parentheses, `not` as `not (… or …)`. */
export function formatFilter(value: unknown, nested = false): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value
  const group = asGroup(value)
  const parts = group.items.map((item) => formatFilter(item, true)).filter(Boolean)
  if (!parts.length) return ''
  const joined = parts.join(group.kind === 'and' ? ' and ' : ' or ')
  if (group.kind === 'not') return parts.length > 1 ? `not (${joined})` : `not ${parts[0].startsWith('(') ? parts[0] : `(${parts[0]})`}`
  return nested && parts.length > 1 ? `(${joined})` : joined
}

/** The Properties panel's Filters tab: the active view's switcher and result count, then both filter sections, editable as in the toolbar's Filter menu. */
export function FilterPanel({ controller }: { controller: BaseController }) {
  controller = useLiveBaseController(controller)
  const view = controller.view
  if (!view) return null
  const count = controller.rows.length
  const sections = [
    { key: 'panel-all', label: text('allViews'), value: controller.raw.filters, save: (next: unknown) => controller.patch({ filters: next }, true) },
    { key: 'panel-view', label: text('thisView'), value: view.filters, save: (next: unknown) => controller.patch({ filters: next }) },
  ]
  return (
    <div className="base-filter-panel" onInputCapture={controller.guardInput} onChangeCapture={controller.guardInput} onFocusCapture={controller.guardInput} onBlurCapture={controller.guardInput} onPointerDownCapture={controller.guardInput} onKeyDownCapture={controller.guardInput}>
      <div className="base-filter-panel-header">
        <Picker className="base-filter-panel-view" label={text('views')} icon={viewIcon(view.type)} value={String(controller.index)}
          options={controller.doc.views.map((item, index) => ({ value: String(index), label: item.name, icon: viewIcon(item.type) }))}
          onChange={(next) => controller.setActive(Number(next))} />
        <span className="base-filter-panel-count" role="status">{text(count === 1 ? 'resultOne' : 'resultMany', { count })}</span>
      </div>
      {view.filterError && <p className="base-filter-panel-error" role="alert">{text('filterError', { expression: view.filterError.expression, message: view.filterError.message })}</p>}
      {sections.map((section) => (
        <section key={section.key} className="base-filter-section" aria-label={section.label}>
          <h3 className="base-filter-panel-title">
            <span>{section.label}</span>
            <span className="base-badge">{countFilters(section.value)}</span>
          </h3>
          <FilterGroup actionPath={section.key} value={section.value} controller={controller} onChange={(next) => section.save(next)} />
        </section>
      ))}
    </div>
  )
}

// ---- Properties ------------------------------------------------------------------

export function PropertiesMenu({ controller }: { controller: BaseController }) {
  controller = useLiveBaseController(controller)
  const view = controller.view!
  const readonly = controller.readonly
  const [query, setQuery] = React.useState('')
  const [editing, setEditing] = React.useState<string | null>(null)
  const [draft, setDraft] = React.useState(false)
  const order = view.columns.map((column) => column.key)
  const visible = new Set(order)
  const ordered = [...view.columns, ...controller.available.filter((column) => !visible.has(column.key) && column.key !== 'file.file').sort((a, b) => {
    const rank = (column: BaseColumn): number => (column.kind === 'file' ? 0 : column.kind === 'formula' ? 1 : 2)
    return rank(a) - rank(b) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
  })]
  // Without a search, note properties the base's notes never set stay out of the list; a search finds every property of the realm.
  const inBase = controller.baseProperties ? new Set(controller.baseProperties) : null
  const shown = ordered.filter((column) => query
    ? column.label.toLowerCase().includes(query.toLowerCase())
    : visible.has(column.key) || column.kind !== 'note' || !inBase || inBase.has(column.key))
  const reorder = useReorder((from, to) => {
    const next = [...order]
    next.splice(to, 0, next.splice(from, 1)[0])
    controller.setOrder(next)
  }, 'property')
  const toggle = (key: string): void => controller.setOrder(visible.has(key) ? order.filter((item) => item !== key) : [...order, key])
  useBaseViewActions(controller, {
    'properties-query': { effect: 'write', schema: stringValue, state: query, run: value => setQuery(value) },
    'property-options-open': { effect: 'write', schema: { enum: ordered.map(column => column.key) }, state: editing, run: value => setEditing(value) },
    'property-create-from-query': { effect: 'write', schema: stringValue, run: value => { if (!value.trim()) throw Object.assign(new Error('A property name is required.'), { outcome: 'not-applied' }); controller.setOrder([...order, normalizePropertyId(value.trim())]); setQuery('') } },
  })
  if (editing) return <PropertyOptions controller={controller} property={editing} draft={draft} back={() => { setDraft(false); setEditing(null) }} />
  const exact = controller.available.some((column) => column.label.toLowerCase() === query.trim().toLowerCase() || displayPropertyId(column.key) === query.trim())
  return (
    <div className="base-menu base-properties-menu">
      <SearchField className="base-menu-search" label={text('findOrCreate')} value={query} onChange={setQuery}
        onKeyDown={(event) => { if (event.key === 'Enter' && query.trim() && !exact && !readonly) { controller.setOrder([...order, normalizePropertyId(query.trim())]); setQuery('') } }} />
      <div className="base-menu-section base-properties-list">
        {shown.map((column) => {
          const index = order.indexOf(column.key)
          return (
            <div key={column.key} className={`base-menu-row base-property-row${visible.has(column.key) ? '' : ' is-hidden'}`} {...reorder(index, !readonly && index >= 0)}>
              <label className="base-menu-item">
                <input type="checkbox" className="base-checkbox" checked={visible.has(column.key)} disabled={readonly} onChange={() => toggle(column.key)} />
                <Icon name={column.icon} size={16} />
                <span className="base-menu-item-label">{column.label}</span>
              </label>
              <IconButton icon="chevron-right" label={text('editProperty')} onClick={() => setEditing(column.key)} />
            </div>
          )
        })}
        {query.trim() && !exact && (
          <MenuButton icon="plus" label={`${text('createProperty')} "${query.trim()}"`} disabled={readonly} onClick={() => { controller.setOrder([...order, normalizePropertyId(query.trim())]); setQuery('') }} />
        )}
      </div>
      <div className="base-menu-separator" />
      <MenuButton icon="square-function" label={text('addFormula')} disabled={readonly} onClick={() => {
        const name = uniqueName(Object.keys(controller.raw.formulas ?? {}), text('untitled'))
        setDraft(true)
        setEditing(`formula.${name}`)
      }} />
      <MenuButton icon="eye-off" label={text('hideAll')} disabled={readonly || !order.length} onClick={() => controller.setOrder([])} />
    </div>
  )
}

export function PropertyOptions({ controller, property, back, standalone, draft = false }: { controller: BaseController; property: string; back: () => void; standalone?: boolean; draft?: boolean }) {
  const column = controller.available.find((item) => item.key === property)
  const readonly = controller.readonly
  const isFormula = property.startsWith('formula.')
  const formulaName = property.slice('formula.'.length)
  const configured = (controller.raw.properties?.[property] ?? controller.raw.properties?.[displayPropertyId(property)]) as { displayName?: string } | undefined
  const title = useField(configured?.displayName ?? ''), displayName = title.draft
  const expression = useField(String((controller.raw.formulas ?? {})[formulaName] ?? '')), formula = expression.draft
  const [name, setName] = React.useState(formulaName)
  const pending = React.useRef(draft)
  const latest = React.useRef({ name, displayName, formula, controller })
  latest.current = { name, displayName, formula, controller }
  const saveDraft = (): void => {
    const current = latest.current
    if (!pending.current || !current.formula.trim()) return
    pending.current = false
    const formulas = current.controller.raw.formulas ?? {}
    const key = uniqueName(Object.keys(formulas), current.name.trim() || formulaName)
    const properties = { ...(current.controller.raw.properties ?? {}) } as Record<string, unknown>
    if (current.displayName.trim()) properties[`formula.${key}`] = { displayName: current.displayName.trim() }
    const order = current.controller.view?.columns.map((item) => displayPropertyId(item.key)) ?? []
    current.controller.patchAll({ order: [...order, `formula.${key}`] }, { formulas: { ...formulas, [key]: current.formula }, ...(current.displayName.trim() ? { properties } : {}) })
  }
  React.useEffect(() => () => saveDraft(), [])
  const leave = (): void => { saveDraft(); back() }
  useBaseViewActions(controller, { 'property-options-back': { effect: 'write', schema: noValue, state: [property, name, displayName, formula], run: () => leave() } })
  return (
    <div className="base-menu base-property-options">
      <div className="base-menu-header">
        {!standalone && <IconButton icon="chevron-right" className="is-back" label={text('properties')} onClick={leave} />}
        <span className="base-menu-title">{text('editPropertyTitle', { name: draft ? name.trim() || formulaName : column?.label ?? displayPropertyId(property) })}</span>
      </div>
      {isFormula && (
        <label className="base-option">
          <span className="base-option-label">{text('formulaName')}</span>
          <input className="base-option-input" value={name} disabled={readonly} onChange={(event) => setName(event.target.value)}
            onBlur={() => {
              const next = name.trim()
              if (draft || !next || next === formulaName) return
              const formulas = { ...(controller.raw.formulas ?? {}) }
              const entries = Object.entries(formulas).map(([key, value]) => (key === formulaName ? [next, value] : [key, value]))
              controller.patch({ formulas: Object.fromEntries(entries) }, true)
              back()
            }} />
        </label>
      )}
      <label className="base-option">
        <span className="base-option-label">{text('displayName')}</span>
        <input className="base-option-input" value={displayName} disabled={readonly} placeholder={column?.label} onChange={(event) => title.type(event.target.value)}
          onBlur={() => { if (!draft && title.take()) controller.setDisplayName(property, displayName) }} onKeyDown={(event) => { if (event.key === 'Enter') (event.target as HTMLInputElement).blur() }} />
      </label>
      {isFormula && (
        <div className="base-option is-stacked">
          <span className="base-option-label">{text('formula')}</span>
          <FormulaInput value={formula} disabled={readonly} label={text('formula')} onChange={expression.type}
            properties={controller.available.filter((item) => item.key !== property).map((item) => ({ expression: propertyExpression(item.key), label: item.label, kind: item.kind === 'file' ? 'file' : item.kind === 'formula' ? 'formula' : 'note' }))}
            onCommit={() => { if (!draft && expression.take()) controller.patch({ formulas: { ...(controller.raw.formulas ?? {}), [formulaName]: formula } }, true) }} />
        </div>
      )}
      {isFormula && (
        <>
          <div className="base-menu-separator" />
          <MenuButton icon="trash-2" danger label={text('deleteFormula')} disabled={readonly} onClick={() => {
            if (draft) { pending.current = false; back(); return }
            const formulas = { ...(controller.raw.formulas ?? {}) }
            delete formulas[formulaName]
            const order = controller.view?.columns.some((item) => item.key === property) ? { order: controller.view.columns.map((item) => displayPropertyId(item.key)).filter((key) => key !== property) } : null
            controller.patchAll(order, { formulas: Object.keys(formulas).length ? formulas : undefined })
            back()
          }} />
        </>
      )}
    </div>
  )
}
