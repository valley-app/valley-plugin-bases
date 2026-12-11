// Pure helpers behind the formula function library: decimal-safe rounding,
// number theory, quantiles, text segmentation and calendar arithmetic. They
// know nothing about evaluator values; values.ts wraps them as functions.

export class BaseEvalError extends Error {}

/** Largest list or text a single function may produce. */
export const MAX_ITEMS = 100_000
export const MAX_TEXT = 10_000
/** Longest text `repeat` may build. */
export const MAX_REPEAT = 1_000_000

export const showArgument = (value: unknown): string => {
  if (typeof value === 'number') return Number.isNaN(value) ? 'NaN' : Number.isFinite(value) ? String(value) : value > 0 ? '∞' : '-∞'
  return typeof value === 'string' ? `"${value}"` : String(value)
}

export const invalidArgument = (name: string, expected: string, given: unknown): BaseEvalError =>
  new BaseEvalError(`Invalid argument in "${name}": expected ${expected}, given ${showArgument(given)}.`)

// ---- Numbers ------------------------------------------------------------------

/** Multiply by 10^digits through the decimal exponent, avoiding binary error. */
const shift = (value: number, digits: number): number => {
  const [mantissa, exponent = '0'] = String(value).split('e')
  return Number(`${mantissa}e${Number(exponent) + digits}`)
}

/** Round half up at a decimal position; negative digits round to tens, hundreds, … */
export function roundTo(value: number, digits: number): number {
  if (!Number.isFinite(value) || value === 0) return value
  const scaled = shift(value, digits)
  if (!Number.isFinite(scaled)) return value
  const result = shift(Math.round(scaled), -digits)
  return result === 0 ? 0 : result
}

export function roundSignificant(value: number, digits: number): number {
  if (!Number.isFinite(value) || value === 0) return value
  return roundTo(value, digits - 1 - Number(value.toExponential().split('e')[1]))
}

/** Drop binary floating noise from a computed fraction (15 significant digits). */
export const clean = (value: number): number => (Number.isInteger(value) || !Number.isFinite(value) ? value : Number(value.toPrecision(15)))

export function gcd(a: number, b: number): number {
  a = Math.abs(a)
  b = Math.abs(b)
  while (b) [a, b] = [b, a % b]
  return a
}

export const lcm = (a: number, b: number): number => (a === 0 || b === 0 ? 0 : Math.abs((a / gcd(a, b)) * b))

/** Linear interpolation between closest ranks of ascending numbers, q in [0, 1]. */
export function quantile(sorted: number[], q: number): number {
  const rank = q * (sorted.length - 1)
  const low = Math.floor(rank)
  const high = Math.ceil(rank)
  return clean(sorted[low] + (sorted[high] - sorted[low]) * (rank - low))
}

/** Variance as `[v, scale]` meaning v × scale²: finite numbers whose squares overflow are first divided by the largest magnitude. */
function spread(numbers: number[], sample: boolean): [number, number] | null {
  const n = numbers.length
  if (n < (sample ? 2 : 1)) return null
  const plain = (values: number[]): number => {
    const mean = values.reduce((a, b) => a + b, 0) / n
    return values.reduce((total, value) => total + (value - mean) ** 2, 0) / (sample ? n - 1 : n)
  }
  const direct = plain(numbers)
  if (Number.isFinite(direct) || !numbers.every(Number.isFinite)) return [direct, 1]
  const scale = numbers.reduce((most, value) => Math.max(most, Math.abs(value)), 0)
  return [plain(numbers.map((value) => value / scale)), scale]
}

export function variance(numbers: number[], sample: boolean): number | null {
  const result = spread(numbers, sample)
  return result === null ? null : clean(result[0] * result[1] * result[1])
}

export function deviation(numbers: number[], sample: boolean): number | null {
  const result = spread(numbers, sample)
  return result === null ? null : Math.sqrt(result[0]) * result[1]
}

/** Numbers from `start` towards `end` (exclusive) in steps of `step`. */
export function numberRange(start: number, end: number, step: number): number[] {
  const quotient = (end - start) / step
  const count = quotient <= 0 ? 0 : Math.ceil(quotient - 1e-9 * Math.max(1, quotient))
  if (count > MAX_ITEMS) throw new BaseEvalError(`Invalid argument in "range": the range has ${count} items, more than the limit of ${MAX_ITEMS}.`)
  const out: number[] = []
  for (let i = 0; i < count; i++) out.push(clean(start + i * step))
  return out
}

// ---- Text ---------------------------------------------------------------------

type Segmenter = { segment(text: string): Iterable<{ segment: string; isWordLike?: boolean }> }
const segmenterFor = (granularity: 'grapheme' | 'word'): Segmenter | null =>
  typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('en', { granularity }) : null
const graphemeSegmenter = segmenterFor('grapheme')
const wordSegmenter = segmenterFor('word')

/** User-perceived characters; without Intl.Segmenter, code points (never half a surrogate pair). */
export function* graphemes(text: string, segmenter: Segmenter | null = graphemeSegmenter): Generator<string> {
  if (segmenter) for (const part of segmenter.segment(text)) yield part.segment
  else yield* text
}

export function graphemeCount(text: string, segmenter: Segmenter | null = graphemeSegmenter): number {
  const iterator = graphemes(text, segmenter)
  let count = 0
  while (!iterator.next().done) count++
  return count
}

export function words(text: string, segmenter: Segmenter | null = wordSegmenter): string[] {
  if (segmenter) return Array.from(segmenter.segment(text)).filter((part) => part.isWordLike).map((part) => part.segment)
  return text.match(/[\p{L}\p{N}\p{M}_]+(?:['’][\p{L}\p{N}\p{M}_]+)*/gu) ?? []
}

export function pad(text: string, length: number, fill: string, atEnd: boolean): string {
  const missing = length - graphemeCount(text)
  if (missing <= 0 || fill === '') return text
  const unit = [...graphemes(fill)]
  let padding = ''
  for (let i = 0; i < missing; i++) padding += unit[i % unit.length]
  return atEnd ? text + padding : padding + text
}

export function truncate(text: string, length: number, suffix: string, segmenter: Segmenter | null = graphemeSegmenter): string {
  const parts: string[] = []
  for (const part of graphemes(text, segmenter)) {
    parts.push(part)
    if (parts.length > length) break
  }
  if (parts.length <= length) return text
  const suffixLength = graphemeCount(suffix, segmenter)
  return suffixLength > length ? parts.slice(0, length).join('') : parts.slice(0, length - suffixLength).join('') + suffix
}

const DASHES = /[^\s\-‐-―]+/gu
export const titleCase = (text: string): string =>
  text.replace(DASHES, (word) => {
    const first = String.fromCodePoint(word.codePointAt(0)!)
    return first.toUpperCase() + word.slice(first.length).toLowerCase()
  })

const LETTERS: Record<string, string> = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ð: 'd', ł: 'l', þ: 'th', ħ: 'h', ı: 'i' }
/** Lowercase, Latin diacritics removed, every other letter or digit kept, runs of anything else as one hyphen. */
export const slugify = (text: string): string =>
  text.normalize('NFKD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[ßæœøđðłþħı]/g, (letter) => LETTERS[letter])
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, '-')
    .replace(/^-+|-+$/g, '')

// ---- Dates --------------------------------------------------------------------

const DAY = 86_400_000
const utcDay = (year: number, month: number, day: number): number => {
  const date = new Date(0)
  date.setUTCFullYear(year, month, day)
  return date.getTime()
}
/** Calendar day number of a local date (days since 1970-01-01). */
const dayNumber = (date: Date): number => Math.round(utcDay(date.getFullYear(), date.getMonth(), date.getDate()) / DAY)
const msOfDay = (date: Date): number => ((date.getHours() * 60 + date.getMinutes()) * 60 + date.getSeconds()) * 1000 + date.getMilliseconds()

// Weekdays among the first r days of a week that starts on a Thursday (day 0 is Thursday 1970-01-01).
const WEEKDAYS_BEFORE = [0, 1, 2, 2, 2, 3, 4, 5]
const weekdaysBefore = (day: number): number => {
  const weeks = Math.floor(day / 7)
  return weeks * 5 + WEEKDAYS_BEFORE[day - weeks * 7]
}

/** Monday–Friday days from the earlier date (inclusive) to the later one (exclusive), negative when `to` is earlier. */
export function businessDaysBetween(from: Date, to: Date): number {
  const a = dayNumber(from)
  const b = dayNumber(to)
  return b >= a ? weekdaysBefore(b) - weekdaysBefore(a) : -(weekdaysBefore(a) - weekdaysBefore(b))
}

const isWeekend = (date: Date): boolean => date.getDay() === 0 || date.getDay() === 6

export function addBusinessDays(date: Date, count: number): Date {
  const out = new Date(date)
  if (count === 0) return out
  if (isWeekend(out)) out.setDate(out.getDate() + (count > 0 ? (out.getDay() === 6 ? -1 : -2) : (out.getDay() === 6 ? 2 : 1)))
  const weeks = Math.trunc(count / 5)
  let rest = count - weeks * 5
  out.setDate(out.getDate() + weeks * 7)
  const step = Math.sign(rest)
  while (rest !== 0) {
    out.setDate(out.getDate() + step)
    if (!isWeekend(out)) rest -= step
  }
  return out
}

/** ISO 8601 week number and week-numbering year of a local date. */
export function isoWeek(date: Date): { week: number; year: number } {
  const day = dayNumber(date)
  const weekday = (day + 3) % 7 < 0 ? (day + 3) % 7 + 7 : (day + 3) % 7
  const thursday = new Date((day - weekday + 3) * DAY)
  const year = thursday.getUTCFullYear()
  return { week: Math.floor((thursday.getTime() - utcDay(year, 0, 1)) / DAY / 7) + 1, year }
}

/** Days in a month (0 = January). */
export const daysInMonth = (year: number, month: number): number => new Date(utcDay(year, month + 1, 0)).getUTCDate()

/** Whether a year, month (1–12) and day name a real calendar day (no 30 February, no month 13). */
export const isCalendarDay = (year: number, month: number, day: number): boolean => month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month - 1)

/** A local date from calendar parts, with years below 100 kept as written; parts that would roll over give null. */
export function calendarDate(year: number, month: number, day: number, hours = 0, minutes = 0, seconds = 0): Date | null {
  if (!isCalendarDay(year, month, day) || hours > 23 || minutes > 59 || seconds > 59) return null
  const date = new Date(0)
  date.setFullYear(year, month - 1, day)
  date.setHours(hours, minutes, seconds, 0)
  return Number.isNaN(date.getTime()) ? null : date
}

export function addMonths(date: Date, months: number): Date {
  const out = new Date(date)
  const total = out.getFullYear() * 12 + out.getMonth() + months
  const year = Math.floor(total / 12)
  const month = total - year * 12
  out.setFullYear(year, month, Math.min(date.getDate(), daysInMonth(year, month)))
  return out
}

export const DIFF_UNITS = ['years', 'months', 'weeks', 'days', 'hours', 'minutes', 'seconds'] as const
export type DiffUnit = (typeof DIFF_UNITS)[number]

/** Whole units from `b` to `a` (a − b), truncated towards zero; months and years follow the calendar. */
export function dateDiff(a: Date, b: Date, unit: DiffUnit): number {
  const ms = a.getTime() - b.getTime()
  switch (unit) {
    case 'years': case 'months': {
      const sign = ms >= 0 ? 1 : -1
      const [late, early] = sign > 0 ? [a, b] : [b, a]
      let months = (late.getFullYear() - early.getFullYear()) * 12 + late.getMonth() - early.getMonth()
      if (addMonths(early, months).getTime() > late.getTime()) months--
      return (unit === 'years' ? Math.trunc(months / 12) : months) * sign + 0
    }
    case 'weeks': case 'days': {
      let days = dayNumber(a) - dayNumber(b)
      if (days > 0 && msOfDay(a) < msOfDay(b)) days--
      else if (days < 0 && msOfDay(a) > msOfDay(b)) days++
      return (unit === 'weeks' ? Math.trunc(days / 7) : days) + 0
    }
    case 'hours': return Math.trunc(ms / 3_600_000) + 0
    case 'minutes': return Math.trunc(ms / 60_000) + 0
    case 'seconds': return Math.trunc(ms / 1000) + 0
  }
}

export const PERIOD_UNITS = ['year', 'quarter', 'month', 'week', 'day', 'hour', 'minute', 'second'] as const
export type PeriodUnit = (typeof PERIOD_UNITS)[number]

/** First instant of the calendar period containing `date`; weeks start on Monday. */
export function startOf(date: Date, unit: PeriodUnit): Date {
  const out = new Date(date)
  switch (unit) {
    case 'year': out.setMonth(0, 1); break
    case 'quarter': out.setMonth(out.getMonth() - (out.getMonth() % 3), 1); break
    case 'month': out.setDate(1); break
    case 'week': out.setDate(out.getDate() - ((out.getDay() + 6) % 7)); break
  }
  switch (unit) {
    case 'hour': out.setMinutes(0, 0, 0); break
    case 'minute': out.setSeconds(0, 0); break
    case 'second': out.setMilliseconds(0); break
    default: out.setHours(0, 0, 0, 0)
  }
  return out
}

/** Last millisecond of the calendar period containing `date`. */
export function endOf(date: Date, unit: PeriodUnit): Date {
  const out = startOf(date, unit)
  switch (unit) {
    case 'year': out.setFullYear(out.getFullYear() + 1); break
    case 'quarter': out.setMonth(out.getMonth() + 3); break
    case 'month': out.setMonth(out.getMonth() + 1); break
    case 'week': out.setDate(out.getDate() + 7); break
    case 'day': out.setDate(out.getDate() + 1); break
    case 'hour': out.setHours(out.getHours() + 1); break
    case 'minute': out.setMinutes(out.getMinutes() + 1); break
    case 'second': out.setSeconds(out.getSeconds() + 1); break
  }
  return new Date(out.getTime() - 1)
}

/** Match a unit name case-insensitively, singular or plural. */
export function unitName<U extends string>(units: readonly U[], text: string): U | null {
  const lower = text.trim().toLowerCase()
  return units.find((unit) => unit === lower || unit.replace(/s$/, '') === lower.replace(/s$/, '')) ?? null
}
