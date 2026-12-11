import type { BaseCell, BaseRow } from './engine/types'
import { calendarDate } from './engine/library'

export const DAY_MS = 86_400_000
export const SNAP_MINUTES = 15
export const DEFAULT_TIMED_MINUTES = 60

export interface CalendarEvent {
  row: BaseRow
  start: Date
  /** Exclusive end: midnight after the last day for all-day events. */
  end: Date
  allDay: boolean
}

export interface WeekSegment {
  event: CalendarEvent
  /** First and last column (0–6) this event covers in the week. */
  from: number
  to: number
  lane: number
  continuesBefore: boolean
  continuesAfter: boolean
}

const pad = (value: number): string => String(value).padStart(2, '0')

export function dayKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, date.getHours(), date.getMinutes(), date.getSeconds())
}

export function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60_000)
}

/** Whole calendar days from `a` to `b`, independent of daylight-saving shifts. */
export function dayDifference(a: Date, b: Date): number {
  return Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / DAY_MS)
}

/** `weekStartDay` values in `Date.getDay()` order. */
export const WEEK_DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const

/** First weekday (0 = Sunday) of a `weekStartDay` value; Monday when unset or unknown. */
export function weekStartIndex(value: unknown): number {
  const index = WEEK_DAYS.indexOf((typeof value === 'string' ? value.toLowerCase() : '') as typeof WEEK_DAYS[number])
  return index < 0 ? 1 : index
}

export function startOfWeek(date: Date, weekStart: number): Date {
  const day = startOfDay(date)
  return addDays(day, -((day.getDay() - weekStart + 7) % 7))
}

/** Weeks (7 days each) that cover the month of `anchor`. */
export function monthWeeks(anchor: Date, weekStart: number): Date[][] {
  // Always six weeks, so the grid keeps its height from month to month and shows the start of the next month.
  const first = startOfWeek(new Date(anchor.getFullYear(), anchor.getMonth(), 1), weekStart)
  return Array.from({ length: 6 }, (_, week) => Array.from({ length: 7 }, (_, index) => addDays(first, week * 7 + index)))
}

export interface ParsedMoment { date: Date; time: boolean }

/** A date or date-time from a cell or raw frontmatter value, read in local time. */
export function parseMoment(cell: BaseCell | undefined, raw: unknown): ParsedMoment | null {
  const text = cell && typeof cell === 'object' && cell.__baseValue === 'date' ? cell.value : typeof raw === 'string' ? raw : raw instanceof Date ? raw.toISOString() : typeof cell === 'string' ? cell : null
  if (!text) return null
  const match = /^(\d{4,})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(text.trim())
  if (!match) return null
  const date = calendarDate(Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4] ?? 0), Number(match[5] ?? 0), Number(match[6] ?? 0))
  return date ? { date, time: match[4] !== undefined } : null
}

export function calendarEvents(rows: BaseRow[], startKey: string, endKey: string | null): CalendarEvent[] {
  const events: CalendarEvent[] = []
  for (const row of rows) {
    const start = parseMoment(row.cells[startKey], row.raw[startKey])
    if (!start) continue
    const finish = endKey ? parseMoment(row.cells[endKey], row.raw[endKey]) : null
    const allDay = !start.time
    let end: Date
    if (allDay) {
      const last = finish && finish.date >= start.date ? startOfDay(finish.date) : start.date
      end = addDays(startOfDay(last), 1)
    } else if (finish && finish.date > start.date) {
      end = finish.time ? finish.date : addDays(startOfDay(finish.date), 1)
    } else {
      end = addMinutes(start.date, DEFAULT_TIMED_MINUTES)
    }
    events.push({ row, start: start.date, end, allDay })
  }
  return events.sort((a, b) => a.start.getTime() - b.start.getTime() || b.end.getTime() - a.end.getTime() || a.row.id.localeCompare(b.row.id))
}

/** Last day an event touches (its exclusive end minus one instant). */
export function lastDay(event: CalendarEvent): Date {
  return startOfDay(new Date(Math.max(event.start.getTime(), event.end.getTime() - 1)))
}

export function spansDays(event: CalendarEvent): boolean {
  return event.allDay || dayDifference(event.start, lastDay(event)) > 0
}

export function eventsOnDay(events: CalendarEvent[], day: Date): CalendarEvent[] {
  const key = startOfDay(day).getTime()
  return events.filter((event) => startOfDay(event.start).getTime() <= key && lastDay(event).getTime() >= key)
}

/** Lay out the events that touch `days` (consecutive) in stacked lanes. */
export function layoutSpans(events: CalendarEvent[], days: Date[]): WeekSegment[] {
  if (!days.length) return []
  const first = startOfDay(days[0])
  const final = startOfDay(days[days.length - 1])
  const lanes: number[] = []
  const segments: WeekSegment[] = []
  for (const event of events) {
    const begin = startOfDay(event.start)
    const finish = lastDay(event)
    if (finish < first || begin > final) continue
    const from = Math.max(0, dayDifference(first, begin))
    const to = Math.min(days.length - 1, dayDifference(first, finish))
    let lane = lanes.findIndex((busyUntil) => busyUntil < from)
    if (lane < 0) { lane = lanes.length; lanes.push(to) } else lanes[lane] = to
    segments.push({ event, from, to, lane, continuesBefore: begin < first, continuesAfter: finish > final })
  }
  return segments
}

export interface TimedPlacement { event: CalendarEvent; top: number; height: number; column: number; columns: number }

/** Minutes-of-day placement of timed events in one day column, with side-by-side columns for overlaps. */
export function layoutTimed(events: CalendarEvent[], day: Date): TimedPlacement[] {
  const dayStart = startOfDay(day).getTime()
  const dayEnd = addDays(startOfDay(day), 1).getTime()
  const items = events
    .filter((event) => !spansDays(event) && event.start.getTime() < dayEnd && event.end.getTime() > dayStart)
    .map((event) => {
      const top = Math.max(0, (event.start.getTime() - dayStart) / 60_000)
      const bottom = Math.min(1440, (event.end.getTime() - dayStart) / 60_000)
      return { event, top, height: Math.max(SNAP_MINUTES, bottom - top), column: 0, columns: 1 }
    })
    .sort((a, b) => a.top - b.top || b.height - a.height)
  let cluster: typeof items = []
  let clusterEnd = -1
  const close = (): void => {
    const ends: number[] = []
    for (const item of cluster) {
      let column = ends.findIndex((end) => end <= item.top)
      if (column < 0) { column = ends.length; ends.push(0) }
      ends[column] = item.top + item.height
      item.column = column
    }
    for (const item of cluster) item.columns = ends.length
  }
  for (const item of items) {
    if (cluster.length && item.top >= clusterEnd) { close(); cluster = []; clusterEnd = -1 }
    cluster.push(item)
    clusterEnd = Math.max(clusterEnd, item.top + item.height)
  }
  if (cluster.length) close()
  return items
}

/** Write `date` in the same shape as `previous` (date only, or date and time with or without seconds). */
export function formatMoment(date: Date, previous: unknown, withTime: boolean): string {
  const day = dayKey(date)
  if (!withTime) return day
  const seconds = typeof previous === 'string' && /T\d{2}:\d{2}:\d{2}/.test(previous) ? `:${pad(date.getSeconds())}` : ''
  const separator = typeof previous === 'string' && /^\d{4,}-\d{2}-\d{2} \d/.test(previous) ? ' ' : 'T'
  return `${day}${separator}${pad(date.getHours())}:${pad(date.getMinutes())}${seconds}`
}

export function hasTime(raw: unknown): boolean {
  return typeof raw === 'string' && /^\d{4,}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(raw.trim())
}

export function snapMinutes(minutes: number): number {
  return Math.min(1440 - SNAP_MINUTES, Math.max(0, Math.round(minutes / SNAP_MINUTES) * SNAP_MINUTES))
}
