import { React, api, text } from '../runtime'
import type { UiMenuTarget } from '@valley/plugin-sdk'
import { Icon, menuIcon } from '../icons'
import { Picker, openMenuAt } from '../menuKit'
import { fileMenuItems } from '../fileMenu'
import { formatTime, type CellActions } from '../cells'
import { cellText, displayPropertyId, normalizePropertyId, splitPropertyId } from '../engine/document'
import type { BaseCell, BaseColumn, BaseEvaluatedView, BaseRow } from '../engine/types'
import type { BaseController } from '../controller'
import {
  addDays, addMinutes, calendarEvents, dayDifference, dayKey, DEFAULT_TIMED_MINUTES, eventsOnDay, formatMoment, hasTime, lastDay, layoutSpans, layoutTimed,
  monthWeeks, snapMinutes, SNAP_MINUTES, spansDays, startOfDay, startOfWeek, weekStartIndex, type CalendarEvent, type WeekSegment,
} from '../calendarLayout'

export type CalendarMode = 'day' | 'week' | 'month' | 'year'
const MODES: CalendarMode[] = ['day', 'week', 'month', 'year']
const SWIPE_PX = 60
const SWIPE_IDLE_MS = 180
type Drag = { kind: 'move' | 'resize'; event: CalendarEvent; grab: Date; grabMinutes: number }

export const HOUR_HEIGHT = 48
const LANE_HEIGHT = 20
const DAY_NUMBER_HEIGHT = 24
const MORE_HEIGHT = 18
/** Lanes (multi-day bars included) shown per month week before the rest folds into "+n more" in its own row; rows grow to fit what they show. */
const MONTH_LANES = 3

const viewModes = new Map<string, { mode: CalendarMode; anchor: number }>()

export function forgetCalendarState(): void { viewModes.clear() }

export function CalendarView({ controller, view, rows, actions, embedded, scope }: { controller: BaseController; view: BaseEvaluatedView; rows: BaseRow[]; actions: CellActions; embedded: boolean; scope: string }) {
  const stateKey = `${scope}\0${view.name}`
  const saved = viewModes.get(stateKey)
  const [mode, setModeState] = React.useState<CalendarMode>(saved?.mode ?? 'month')
  const [anchor, setAnchorState] = React.useState(() => (saved ? new Date(saved.anchor) : startOfDay(new Date())))
  const [dragging, setDragging] = React.useState<string | null>(null)
  const [target, setTarget] = React.useState<string | null>(null)
  const drag = React.useRef<Drag | null>(null)
  const monthRef = React.useRef<HTMLDivElement>(null)
  const gridRef = React.useRef<HTMLDivElement>(null)
  const rootRef = React.useRef<HTMLDivElement>(null)
  const swipe = React.useRef({ sum: 0, locked: false, timer: 0 })
  const stepRef = React.useRef<(direction: 1 | -1) => void>(() => {})
  const [slide, setSlide] = React.useState<'next' | 'prev' | null>(null)
  const setMode = (next: CalendarMode, at: Date = anchor): void => { setSlide(null); setModeState(next); setAnchorState(at); viewModes.set(stateKey, { mode: next, anchor: at.getTime() }) }
  const setAnchor = (next: Date, direction: 'next' | 'prev' | null = null): void => { setSlide(direction); setAnchorState(next); viewModes.set(stateKey, { mode, anchor: next.getTime() }) }
  React.useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const doc = root.ownerDocument
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      const target = event.target as HTMLElement | null
      if (target?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return
      const inside = target !== null && root.contains(target)
      if (!inside && (embedded || (target !== doc.body && target !== doc.documentElement))) return
      event.preventDefault()
      stepRef.current(event.key === 'ArrowLeft' ? -1 : 1)
    }
    doc.addEventListener('keydown', onKey)
    const state = swipe.current
    return () => { doc.removeEventListener('keydown', onKey); (doc.defaultView ?? window).clearTimeout(state.timer) }
  }, [embedded])
  React.useLayoutEffect(() => {
    if ((mode === 'week' || mode === 'day') && gridRef.current) gridRef.current.scrollTop = 8 * HOUR_HEIGHT
  }, [mode])

  const startKey = typeof view.options.startDate === 'string' && view.options.startDate ? normalizePropertyId(view.options.startDate) : null
  const endKey = typeof view.options.endDate === 'string' && view.options.endDate ? normalizePropertyId(view.options.endDate) : null
  const weekStart = weekStartIndex(view.options.weekStartDay)
  const language = api.ui.language()
  if (!startKey) {
    const options = controller.available.filter((column) => column.kind !== 'file' || column.key === 'file.ctime' || column.key === 'file.mtime').map((column) => ({ value: displayPropertyId(column.key), label: column.label, icon: column.icon }))
    return (
      <div className="base-view base-kanban-placeholder base-calendar-placeholder">
        <Icon name="calendar" size={28} />
        <div className="base-kanban-placeholder-title">{text('calendarNeedsDate')}</div>
        <div className="base-kanban-placeholder-text">{text('calendarChooseDate')}</div>
        <Picker label={text('calendarStartDate')} value="" placeholder={text('property')} disabled={controller.readonly} options={options}
          onChange={(value) => { if (value) controller.patch({ startDate: normalizePropertyId(value) }) }} />
      </div>
    )
  }
  const events = calendarEvents(rows, startKey, endKey)
  const editableStart = !controller.readonly && splitPropertyId(startKey).type === 'note'
  const editableEnd = editableStart && endKey !== null && splitPropertyId(endKey).type === 'note'
  const today = startOfDay(new Date())
  const startName = displayPropertyId(startKey)
  const endName = endKey ? displayPropertyId(endKey) : null

  const save = (event: CalendarEvent, start: Date, inclusiveEnd: Date | null): void => {
    const row = event.row
    if (!row.hasFrontmatter) return
    const values: Record<string, unknown> = { [startName]: formatMoment(start, row.raw[startKey], hasTime(row.raw[startKey])) }
    if (endName && endKey && inclusiveEnd && editableEnd && row.raw[endKey] !== undefined && row.raw[endKey] !== null) {
      values[endName] = formatMoment(inclusiveEnd, row.raw[endKey], hasTime(row.raw[endKey]))
    }
    void controller.editProperties(row.id, values).catch(() => {})
  }
  const storedEnd = (event: CalendarEvent): Date => (event.allDay || !hasTime(endKey ? event.row.raw[endKey] : undefined) ? lastDay(event) : event.end)
  const moveByDays = (event: CalendarEvent, days: number): void => {
    if (!days) return
    save(event, addDays(event.start, days), addDays(storedEnd(event), days))
  }
  const moveToTime = (event: CalendarEvent, day: Date, minutes: number): void => {
    if (event.allDay) { moveByDays(event, dayDifference(event.start, day)); return }
    const start = addMinutes(startOfDay(day), snapMinutes(minutes))
    if (start.getTime() === event.start.getTime()) return
    save(event, start, addMinutes(start, (event.end.getTime() - event.start.getTime()) / 60_000))
  }
  const resizeToDay = (event: CalendarEvent, day: Date): void => {
    if (!endName || !endKey || !event.row.hasFrontmatter) return
    const last = dayDifference(event.start, day) < 0 ? startOfDay(event.start) : startOfDay(day)
    const previous = event.row.raw[endKey]
    const withTime = previous === undefined || previous === null ? !event.allDay : hasTime(previous)
    const reference = withTime ? (hasTime(previous) ? event.end : addMinutes(event.start, DEFAULT_TIMED_MINUTES)) : last
    let end = new Date(last.getFullYear(), last.getMonth(), last.getDate(), reference.getHours(), reference.getMinutes(), reference.getSeconds())
    if (withTime && end <= event.start) end = addMinutes(event.start, SNAP_MINUTES)
    if (dayKey(end) === dayKey(lastDay(event)) && (!withTime || end.getTime() === event.end.getTime())) return
    void controller.editProperties(event.row.id, { [endName]: formatMoment(end, previous, withTime) }).catch(() => {})
  }
  const resizeToTime = (event: CalendarEvent, day: Date, minutes: number): void => {
    if (!endName || !endKey || !event.row.hasFrontmatter || event.allDay) return
    const end = addMinutes(startOfDay(day), Math.max(snapMinutes(minutes), 0))
    const bounded = end <= event.start ? addMinutes(event.start, SNAP_MINUTES) : end
    const previous = event.row.raw[endKey]
    void controller.editProperties(event.row.id, { [endName]: formatMoment(bounded, typeof previous === 'string' ? previous : event.row.raw[startKey], true) }).catch(() => {})
  }
  const create = (target: UiMenuTarget, day: Date, minutes?: number): void => {
    if (controller.readonly) return
    const values: Record<string, unknown> = {}
    if (editableStart) {
      if (minutes === undefined) values[startName] = dayKey(day)
      else {
        const start = addMinutes(startOfDay(day), Math.floor(minutes / 30) * 30)
        values[startName] = formatMoment(start, undefined, true)
        if (editableEnd && endName) values[endName] = formatMoment(addMinutes(start, DEFAULT_TIMED_MINUTES), undefined, true)
      }
    }
    void controller.newNote(false, undefined, undefined, values, target)
  }
  const open = (event: CalendarEvent, mouse: React.MouseEvent): void => {
    mouse.preventDefault()
    mouse.stopPropagation()
    actions.openFile(event.row.id, mouse)
  }
  // An event shows the view's `order` properties: the first text value as its title, the others after it (a checked checkbox as a box, unchecked and empty values left out).
  const parts = (event: CalendarEvent): Array<{ column: BaseColumn; cell: BaseCell }> =>
    view.columns.map((column) => ({ column, cell: event.row.cells[column.key] })).filter(({ cell }) => cell !== false && cell !== true ? cellText(cell) !== '' : cell)
  const eventHeading = (event: CalendarEvent) => {
    const shown = parts(event)
    const first = shown.findIndex(({ cell }) => typeof cell !== 'boolean')
    return { title: first >= 0 ? cellText(shown[first].cell) : cellText(event.row.cells['file.name']) || event.row.id, details: shown.filter((_, index) => index !== first) }
  }
  const title = (event: CalendarEvent): string => eventHeading(event).title
  const content = (event: CalendarEvent, lead?: React.ReactNode) => {
    const { title: label, details } = eventHeading(event)
    return (
      <>
        <span className="base-calendar-event-line">{lead}<span className="base-calendar-event-title">{label}</span></span>
        {details.map(({ column, cell }) => (
          <span key={column.key} className="base-calendar-event-detail">
            {typeof cell === 'boolean' ? <input className="base-checkbox" type="checkbox" checked disabled aria-label={column.label} /> : cellText(cell)}
          </span>
        ))}
      </>
    )
  }
  const tooltip = (event: CalendarEvent): string => [cellText(event.row.cells['file.name']) || event.row.id, ...view.columns.filter((column) => column.key !== 'file.name').map((column) => {
    const value = cellText(event.row.cells[column.key])
    return value ? `${column.label}: ${value}` : ''
  }).filter(Boolean)].join('\n')
  const contextMenu = (event: CalendarEvent, mouse: React.MouseEvent): void => {
    mouse.preventDefault()
    mouse.stopPropagation()
    const anchor = mouse.currentTarget as HTMLElement
    const edits = editableStart && event.row.hasFrontmatter ? [{ id: 'change-date', label: text('changeDate'), icon: menuIcon('calendar'), onSelect: () => changeDate(event, anchor) }] : []
    openMenuAt(fileMenuItems(event.row.id, anchor, actions.openFile, edits), mouse.clientX, mouse.clientY)
  }
  // Moves the event to a picked start; its end moves by the same amount, so the event keeps its length.
  const changeDate = (event: CalendarEvent, anchor: HTMLElement): void => {
    const timed = !event.allDay && hasTime(event.row.raw[startKey])
    const value = timed ? formatMoment(event.start, undefined, true).replace(' ', 'T').slice(0, 16) : dayKey(event.start)
    const target = anchor.isConnected ? { anchor, align: 'start' as const, gap: 4 } : { x: 0, y: 0 }
    void api.ui.pickDateTime({ mode: timed ? 'datetime' : 'date', value, ariaLabel: text('changeDate') }, target).catch(() => null).then((picked) => {
      const match = picked ? /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(picked) : null
      if (!match) return
      const day = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
      if (!timed) { moveByDays(event, dayDifference(event.start, day)); return }
      const start = addMinutes(day, match[4] === undefined ? event.start.getHours() * 60 + event.start.getMinutes() : Number(match[4]) * 60 + Number(match[5]))
      const minutes = Math.round((start.getTime() - event.start.getTime()) / 60_000)
      if (minutes) save(event, start, addMinutes(storedEnd(event), minutes))
    })
  }

  const beginDrag = (kind: Drag['kind'], event: CalendarEvent, grab: Date, dom: React.DragEvent, grabMinutes = 0): void => {
    dom.stopPropagation()
    drag.current = { kind, event, grab, grabMinutes }
    dom.dataTransfer.effectAllowed = 'move'
    dom.dataTransfer.setData('text/plain', event.row.id)
    setDragging(kind)
  }
  const endDrag = (): void => { drag.current = null; setDragging(null); setTarget(null) }
  const dropTarget = (id: string) => ({
    onDragOver: (dom: React.DragEvent) => {
      if (!drag.current) return
      dom.preventDefault()
      dom.dataTransfer.dropEffect = 'move'
      if (target !== id) setTarget(id)
    },
    onDragLeave: (dom: React.DragEvent) => { if (!dom.currentTarget.contains(dom.relatedTarget as Node | null)) setTarget((value) => (value === id ? null : value)) },
  })
  const minutesAt = (dom: React.DragEvent | React.MouseEvent, column: HTMLElement): number => (dom.clientY - column.getBoundingClientRect().top) / HOUR_HEIGHT * 60

  const chip = (segment: WeekSegment, days: Date[]) => {
    const { event } = segment
    const bar = spansDays(event)
    const segmentDays = segment.to - segment.from + 1
    return (
      <div
        key={`${event.row.id}:${segment.from}`}
        className={`base-calendar-event${bar ? ' is-bar' : ' is-timed'}${segment.continuesBefore ? ' continues-before' : ''}${segment.continuesAfter ? ' continues-after' : ''}`}
        style={{ gridColumn: `${segment.from + 1} / ${segment.to + 2}`, gridRow: `${segment.lane + 2}` }}
        data-base-row={event.row.id}
        role="button"
        tabIndex={0}
        title={tooltip(event)}
        draggable={editableStart && event.row.hasFrontmatter}
        onDragStart={(dom) => {
          const width = (dom.currentTarget as HTMLElement).getBoundingClientRect().width
          const offset = width > 0 ? Math.min(segmentDays - 1, Math.max(0, Math.floor((Number(dom.nativeEvent.offsetX) || 0) / (width / segmentDays)))) : 0
          beginDrag('move', event, days[segment.from + offset], dom)
        }}
        onDragEnd={endDrag}
        onClick={(mouse) => open(event, mouse)}
        onKeyDown={(key) => { if (key.key === 'Enter') actions.openFile(event.row.id, key) }}
        onContextMenu={(mouse) => contextMenu(event, mouse)}
      >
        {content(event, <>
          {!bar && <span className="base-calendar-event-dot" />}
          {!event.allDay && !segment.continuesBefore && <span className="base-calendar-event-time">{formatTime(event.start)}</span>}
        </>)}
        {editableEnd && bar && !segment.continuesAfter && (
          <span className="base-calendar-resize is-horizontal" draggable aria-hidden="true" onClick={(mouse) => mouse.stopPropagation()} onDragStart={(dom) => beginDrag('resize', event, days[segment.to], dom)} onDragEnd={endDrag} />
        )}
      </div>
    )
  }

  const more = (day: Date, mouse: React.MouseEvent): void => {
    mouse.stopPropagation()
    openMenuAt(eventsOnDay(events, day).map((event) => ({
      id: event.row.id,
      label: event.allDay ? title(event) : `${formatTime(event.start)} ${title(event)}`,
      icon: menuIcon(event.allDay ? 'calendar' : 'clock'),
      onSelect: (context?: { newTab?: boolean }) => actions.openFile(event.row.id, context?.newTab ? { metaKey: true, ctrlKey: true } : undefined),
    })), mouse.clientX, mouse.clientY)
  }

  const weekRow = (days: Date[], month: number | null, index: number) => {
    const segments = layoutSpans(events, days)
    const shown = segments.filter((segment) => segment.lane < MONTH_LANES)
    const lanes = Math.min(MONTH_LANES, Math.max(1, ...segments.map((segment) => segment.lane + 1)))
    const folded = segments.length > shown.length
    return (
      <div key={index} className="base-calendar-week" style={{ gridTemplateRows: `${DAY_NUMBER_HEIGHT}px repeat(${lanes}, minmax(${LANE_HEIGHT}px, auto)) ${folded ? MORE_HEIGHT : 4}px` }}>
        {days.map((day, column) => {
          const id = `day:${dayKey(day)}`
          return (
            <div
              key={id}
              className={`base-calendar-day${month !== null && day.getMonth() !== month ? ' is-outside' : ''}${dayKey(day) === dayKey(today) ? ' is-today' : ''}${target === id ? ' is-drop-target' : ''}`}
              style={{ gridColumn: `${column + 1}`, gridRow: '1 / -1' }}
              data-day={dayKey(day)}
              aria-label={new Intl.DateTimeFormat(language, { dateStyle: 'full' }).format(day)}
              onClick={(mouse) => { if (mouse.target === mouse.currentTarget || (mouse.target as HTMLElement).classList.contains('base-calendar-day-number')) create({ anchor: mouse.currentTarget, align: 'start', gap: 4 }, day) }}
              {...dropTarget(id)}
              onDrop={(dom) => {
                const current = drag.current
                endDrag()
                if (!current) return
                dom.preventDefault()
                if (current.kind === 'move') moveByDays(current.event, dayDifference(current.grab, day))
                else resizeToDay(current.event, day)
              }}
            >
              <span className="base-calendar-day-number">{day.getDate()}</span>
            </div>
          )
        })}
        {shown.map((segment) => chip(segment, days))}
        {days.map((day, column) => {
          const hidden = segments.filter((segment) => segment.lane >= MONTH_LANES && segment.from <= column && segment.to >= column).length
          return hidden > 0 && (
            <button key={`more:${dayKey(day)}`} type="button" className="base-calendar-more" style={{ gridColumn: `${column + 1}`, gridRow: `${lanes + 2}` }} onClick={(mouse) => more(day, mouse)}>
              {text('calendarMore', { count: hidden })}
            </button>
          )
        })}
      </div>
    )
  }

  const weekdayNames = (days: Date[]) => days.map((day) => new Intl.DateTimeFormat(language, { weekday: 'short' }).format(day))

  const timeGrid = (days: Date[]) => {
    const spans = layoutSpans(events.filter(spansDays), days)
    const laneCount = spans.reduce((max, segment) => Math.max(max, segment.lane + 1), 0)
    const now = new Date()
    const nowTop = (now.getHours() * 60 + now.getMinutes()) / 60 * HOUR_HEIGHT
    const showNow = days.some((day) => dayKey(day) === dayKey(now))
    return (
      <div className="base-calendar-timegrid" style={{ ['--base-calendar-days' as string]: String(days.length) }}>
        <div className="base-calendar-timegrid-head">
          <div className="base-calendar-gutter" />
          {days.map((day) => (
            <div key={dayKey(day)} className={`base-calendar-column-head${dayKey(day) === dayKey(today) ? ' is-today' : ''}`}>
              <span className="base-calendar-weekday">{new Intl.DateTimeFormat(language, { weekday: 'short' }).format(day)}</span>
              <span className="base-calendar-day-number">{day.getDate()}</span>
            </div>
          ))}
        </div>
        <div className="base-calendar-allday">
          <div className="base-calendar-gutter">{text('calendarAllDay')}</div>
          <div className="base-calendar-week is-allday" style={{ gridTemplateRows: `0 repeat(${Math.max(1, laneCount)}, ${LANE_HEIGHT}px)` }}>
            {days.map((day, column) => {
              const id = `allday:${dayKey(day)}`
              return (
                <div key={id} className={`base-calendar-day${target === id ? ' is-drop-target' : ''}`} style={{ gridColumn: `${column + 1}`, gridRow: '1 / -1' }} data-day={dayKey(day)}
                  onClick={(mouse) => { if (mouse.target === mouse.currentTarget) create({ anchor: mouse.currentTarget, align: 'start', gap: 4 }, day) }}
                  {...dropTarget(id)}
                  onDrop={(dom) => {
                    const current = drag.current
                    endDrag()
                    if (!current) return
                    dom.preventDefault()
                    if (current.kind === 'move') moveByDays(current.event, dayDifference(current.grab, day))
                    else resizeToDay(current.event, day)
                  }} />
              )
            })}
            {spans.map((segment) => chip(segment, days))}
          </div>
        </div>
        <div ref={gridRef} className="base-calendar-timegrid-body">
          <div className="base-calendar-hours">
            {Array.from({ length: 24 }, (_, hour) => <div key={hour} className="base-calendar-hour">{hour ? formatTime(new Date(2000, 0, 1, hour)) : ''}</div>)}
            {showNow && <span className="base-calendar-now-time" style={{ top: nowTop }}>{formatTime(now)}</span>}
          </div>
          {days.map((day) => {
            const id = `time:${dayKey(day)}`
            return (
              <div key={id} className={`base-calendar-column${target === id ? ' is-drop-target' : ''}`} data-day={dayKey(day)}
                onClick={(mouse) => {
                  const minutes = minutesAt(mouse, mouse.currentTarget)
                  if (mouse.target === mouse.currentTarget) create({ x: mouse.clientX, y: mouse.clientY }, day, Number.isFinite(minutes) ? minutes : undefined)
                }}
                {...dropTarget(id)}
                onDrop={(dom) => {
                  const current = drag.current
                  endDrag()
                  if (!current) return
                  dom.preventDefault()
                  const minutes = minutesAt(dom, dom.currentTarget)
                  if (!Number.isFinite(minutes)) return
                  if (current.kind === 'move') moveToTime(current.event, day, minutes - current.grabMinutes)
                  else resizeToTime(current.event, day, minutes)
                }}
              >
                {layoutTimed(events, day).map(({ event, top, height, column, columns }) => (
                  <div
                    key={event.row.id}
                    className="base-calendar-event is-block"
                    data-base-row={event.row.id}
                    role="button"
                    tabIndex={0}
                    title={tooltip(event)}
                    style={{ top: top / 60 * HOUR_HEIGHT, height: Math.max(height / 60 * HOUR_HEIGHT, 18), left: `calc(${(column / columns) * 100}% + 1px)`, width: `calc(${100 / columns}% - 3px)` }}
                    draggable={editableStart && event.row.hasFrontmatter}
                    onDragStart={(dom) => beginDrag('move', event, day, dom, Math.max(0, Number(dom.nativeEvent.offsetY) || 0) / HOUR_HEIGHT * 60)}
                    onDragEnd={endDrag}
                    onClick={(mouse) => open(event, mouse)}
                    onKeyDown={(key) => { if (key.key === 'Enter') actions.openFile(event.row.id, key) }}
                    onContextMenu={(mouse) => contextMenu(event, mouse)}
                  >
                    {content(event, <span className="base-calendar-event-time">{formatTime(event.start)}</span>)}
                    {editableEnd && (
                      <span className="base-calendar-resize is-vertical" draggable aria-hidden="true" onClick={(mouse) => mouse.stopPropagation()} onDragStart={(dom) => beginDrag('resize', event, day, dom)} onDragEnd={endDrag} />
                    )}
                  </div>
                ))}
                {showNow && <div className={`base-calendar-now${dayKey(day) === dayKey(now) ? ' is-today' : ''}`} style={{ top: nowTop }} />}
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  const visibleDays = mode === 'day' ? [anchor] : Array.from({ length: 7 }, (_, index) => addDays(startOfWeek(anchor, weekStart), index))
  const headingFor = (length: 'long' | 'short'): string => mode === 'year'
    ? String(anchor.getFullYear())
    : mode === 'month'
      ? new Intl.DateTimeFormat(language, { month: length, year: 'numeric' }).format(anchor)
      : mode === 'day'
        ? new Intl.DateTimeFormat(language, { weekday: length, day: 'numeric', month: length, year: 'numeric' }).format(anchor)
        : new Intl.DateTimeFormat(language, { day: 'numeric', month: 'short', year: 'numeric' }).formatRange(visibleDays[0], visibleDays[6])
  const heading = headingFor('long')
  const shortHeading = headingFor('short')
  const step = (direction: 1 | -1): void => {
    const way = direction > 0 ? 'next' : 'prev'
    if (mode === 'year') setAnchor(new Date(anchor.getFullYear() + direction, anchor.getMonth(), 1), way)
    else if (mode === 'month') setAnchor(new Date(anchor.getFullYear(), anchor.getMonth() + direction, 1), way)
    else setAnchor(addDays(anchor, direction * (mode === 'week' ? 7 : 1)), way)
  }
  stepRef.current = step
  // A horizontal two-finger swipe steps one period, once per gesture; a body that scrolls sideways keeps the gesture for itself.
  const onWheel = (event: React.WheelEvent<HTMLDivElement>): void => {
    if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return
    const scroller = (event.target as HTMLElement).closest?.('.base-calendar-timegrid-body, .base-calendar-weeks, .base-calendar-year') as HTMLElement | null
    if (scroller && scroller.scrollWidth > scroller.clientWidth + 1) return
    const state = swipe.current
    const view = event.currentTarget.ownerDocument.defaultView ?? window
    view.clearTimeout(state.timer)
    state.timer = view.setTimeout(() => { state.sum = 0; state.locked = false }, SWIPE_IDLE_MS)
    if (state.locked) return
    state.sum += event.deltaX
    if (Math.abs(state.sum) < SWIPE_PX) return
    state.locked = true
    step(state.sum > 0 ? 1 : -1)
  }
  const count = rows.length
  const weeks = monthWeeks(anchor, weekStart)
  const yearView = () => {
    const counts = new Map<string, number>()
    const first = new Date(anchor.getFullYear(), 0, 1)
    const after = new Date(anchor.getFullYear() + 1, 0, 1)
    for (const event of events) {
      if (event.start >= after || lastDay(event) < first) continue
      let day = event.start < first ? first : startOfDay(event.start)
      const last = lastDay(event)
      while (day <= last && day < after) { counts.set(dayKey(day), (counts.get(dayKey(day)) ?? 0) + 1); day = addDays(day, 1) }
    }
    const names = weekdayNames(monthWeeks(first, weekStart)[0]).map((name) => name.slice(0, 2))
    return (
      <div key={`year-${anchor.getFullYear()}`} className={`base-calendar-year${slide ? ` is-slide-${slide}` : ''}`}>
        {Array.from({ length: 12 }, (_, month) => {
          const start = new Date(anchor.getFullYear(), month, 1)
          return (
            <div key={month} className="base-calendar-mini" data-month={month + 1}>
              <button type="button" className="base-calendar-mini-title" onClick={() => setMode('month', start)}>
                {new Intl.DateTimeFormat(language, { month: 'long' }).format(start)}
              </button>
              <div className="base-calendar-mini-grid">
                {names.map((name, index) => <span key={`h${index}`} className="base-calendar-mini-weekday">{name}</span>)}
                {monthWeeks(start, weekStart).flat().map((day) => {
                  const key = dayKey(day)
                  const inside = day.getMonth() === month
                  const hits = inside ? counts.get(key) ?? 0 : 0
                  const label = new Intl.DateTimeFormat(language, { day: 'numeric', month: 'long', year: 'numeric' }).format(day)
                  return inside ? (
                    <button key={key} type="button" data-day={key} title={hits ? `${label} · ${text(hits === 1 ? 'calendarNotesOne' : 'calendarNotesMany', { count: hits })}` : label}
                      className={`base-calendar-mini-day${hits ? ' has-events' : ''}${key === dayKey(today) ? ' is-today' : ''}`} onClick={() => setMode('day', day)}>
                      {day.getDate()}
                    </button>
                  ) : <span key={key} className="base-calendar-mini-day is-outside" />
                })}
              </div>
            </div>
          )
        })}
      </div>
    )
  }
  return (
    <div ref={rootRef} className={`base-view base-calendar-view is-${mode}${dragging ? ' is-dragging' : ''}${embedded ? ' is-embedded' : ''}`} onWheel={onWheel}>
      <div className="base-calendar-toolbar">
        <div className="base-calendar-title" aria-live="polite" title={heading}>
          <span className="base-calendar-title-long">{heading}</span>
          <span className="base-calendar-title-short" aria-hidden="true">{shortHeading}</span>
        </div>
        <span className="base-calendar-count">{text(count === 1 ? 'calendarNotesOne' : 'calendarNotesMany', { count })}</span>
        <span className="base-calendar-spacer" />
        <div className="base-calendar-modes" role="radiogroup" aria-label={text('layout')}>
          {MODES.map((value) => (
            <button key={value} type="button" role="radio" aria-checked={mode === value} className={`base-calendar-mode${mode === value ? ' is-active' : ''}`} onClick={() => setMode(value)}>
              {text(`calendar_${value}`)}
            </button>
          ))}
        </div>
        <span className="base-calendar-mode-menu">
          <Picker className="base-calendar-mode-picker" label={text('layout')} value={mode} options={MODES.map((value) => ({ value, label: text(`calendar_${value}`) }))}
            onChange={(value) => { if ((MODES as string[]).includes(value)) setMode(value as CalendarMode) }} />
        </span>
        <span className="base-calendar-divider" />
        <div className="base-calendar-nav">
          <button type="button" className="base-icon-button" aria-label={text('calendarPrevious')} title={text('calendarPrevious')} onClick={() => step(-1)}><Icon name="chevron-left" size={16} /></button>
          <button type="button" className="base-calendar-today" onClick={() => setAnchor(today)}>{text('calendarToday')}</button>
          <button type="button" className="base-icon-button" aria-label={text('calendarNext')} title={text('calendarNext')} onClick={() => step(1)}><Icon name="chevron-right" size={16} /></button>
        </div>
      </div>
      {mode === 'year' ? yearView() : mode === 'month' ? (
        <div key={`month-${dayKey(anchor)}`} ref={monthRef} className={`base-calendar-month${slide ? ` is-slide-${slide}` : ''}`}>
          <div className="base-calendar-weekdays">{weekdayNames(weeks[0]).map((name, index) => <div key={index} className="base-calendar-weekday">{name}</div>)}</div>
          <div className="base-calendar-weeks" style={{ gridTemplateRows: `repeat(${weeks.length}, max-content)` }}>
            {weeks.map((days, index) => weekRow(days, anchor.getMonth(), index))}
          </div>
        </div>
      ) : timeGrid(visibleDays)}
    </div>
  )
}
