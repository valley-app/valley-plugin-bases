// Date and duration text for base formulas: reading the many ways people write
// dates and durations, formatting with pattern tokens, readable durations and
// relative times, all in the app's language. Values stay JavaScript dates
// (instants shown in the computer's time zone); text with an offset or `Z`
// keeps its instant.

import { BaseEvalError, calendarDate, dateDiff, invalidArgument, isCalendarDay, isoWeek } from './library'

const DAY = 86_400_000
const HOUR = 3_600_000
const MINUTE = 60_000
/** Average Gregorian month, for fractions of a month only. */
const AVERAGE_MONTH_DAYS = 365.2425 / 12

export interface DateSettings {
  /** The app language, for relative text, month and weekday names and readable durations. */
  language?: string
  /** How a cell shows a date, for `format()` without a pattern. */
  display?: (date: Date, time: boolean) => string
}

let settings: () => DateSettings = () => ({})

/** Where the engine reads the app language and date display from; tests leave it at English and ISO dates. */
export function setDateSettings(provider: () => DateSettings): void { settings = provider }

/** The language used when a formula names none. */
export function dateLanguage(): string {
  const language = settings().language
  return language && isLocale(language) ? language : 'en'
}

/** A date as its cell shows it. */
export function displayDateText(date: Date, time: boolean): string {
  const display = settings().display
  return display ? display(date, time) : formatDate(date, time ? 'YYYY-MM-DD HH:mm' : 'YYYY-MM-DD', 'en')
}

const localeCache = new Map<string, boolean>()
function isLocale(locale: string): boolean {
  let known = localeCache.get(locale)
  if (known === undefined) {
    try { known = Intl.DateTimeFormat.supportedLocalesOf([locale]).length > 0 } catch { known = false }
    localeCache.set(locale, known)
  }
  return known
}

/** A locale argument, or the app language; an unknown one is an error naming the function. */
export function localeArgument(name: string, locale: string | null | undefined): string {
  if (locale === null || locale === undefined || locale === '') return dateLanguage()
  if (!isLocale(locale)) throw invalidArgument(name, 'a language such as "en", "de" or "fr-CH"', locale)
  return locale
}

const zoneCache = new Map<string, boolean>()
/** A time zone argument such as "Europe/Zurich" or "UTC"; null keeps the computer's zone. */
export function zoneArgument(name: string, zone: string | null | undefined): string | null {
  if (zone === null || zone === undefined || zone === '') return null
  let known = zoneCache.get(zone)
  if (known === undefined) {
    try { new Intl.DateTimeFormat('en', { timeZone: zone }); known = true } catch { known = false }
    zoneCache.set(zone, known)
  }
  if (!known) throw invalidArgument(name, 'a time zone such as "Europe/Zurich", "America/New_York" or "UTC"', zone)
  return zone
}

// ---- Wall-clock parts ----------------------------------------------------------

export interface WallParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
  millisecond: number
  /** 0 = Sunday … 6 = Saturday. */
  weekday: number
  /** Minutes east of UTC. */
  offset: number
}

const zoneFormatters = new Map<string, Intl.DateTimeFormat>()
/** The calendar and clock parts of an instant, in the computer's zone or the given one. */
export function wallParts(date: Date, zone: string | null = null): WallParts {
  if (!zone) {
    return {
      year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate(), hour: date.getHours(), minute: date.getMinutes(),
      second: date.getSeconds(), millisecond: date.getMilliseconds(), weekday: date.getDay(), offset: -date.getTimezoneOffset(),
    }
  }
  let format = zoneFormatters.get(zone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', era: 'short', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
    zoneFormatters.set(zone, format)
  }
  const parts: Record<string, string> = {}
  for (const part of format.formatToParts(date)) parts[part.type] = part.value
  const year = parts.era === 'BC' || parts.era === 'B' ? 1 - Number(parts.year) : Number(parts.year)
  const millisecond = ((date.getTime() % 1000) + 1000) % 1000
  const wall = utcFromParts(year, Number(parts.month), Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second), millisecond)
  return {
    year, month: Number(parts.month), day: Number(parts.day), hour: Number(parts.hour), minute: Number(parts.minute), second: Number(parts.second),
    millisecond, weekday: new Date(wall).getUTCDay(), offset: Math.round((wall - date.getTime()) / MINUTE),
  }
}

function utcFromParts(year: number, month: number, day: number, hour = 0, minute = 0, second = 0, millisecond = 0): number {
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  date.setUTCHours(hour, minute, second, millisecond)
  return date.getTime()
}

const dayOfYear = (p: WallParts): number => Math.round((utcFromParts(p.year, p.month, p.day) - utcFromParts(p.year, 1, 1)) / DAY) + 1
const isoWeekOf = (p: WallParts): { week: number; year: number } => isoWeek(calendarDate(p.year, p.month, p.day) ?? new Date(utcFromParts(p.year, p.month, p.day)))

// ---- Names -------------------------------------------------------------------------

interface Names { months: string[]; monthsShort: string[]; weekdays: string[]; weekdaysShort: string[]; weekdaysMin: string[]; am: string; pm: string }
const namesCache = new Map<string, Names>()

function names(locale: string): Names {
  let out = namesCache.get(locale)
  if (out) return out
  const month = (style: 'long' | 'short', index: number): string => new Intl.DateTimeFormat(locale, { month: style, timeZone: 'UTC' }).format(Date.UTC(2026, index, 15))
  // 4 January 2026 is a Sunday.
  const weekday = (style: 'long' | 'short', index: number): string => new Intl.DateTimeFormat(locale, { weekday: style, timeZone: 'UTC' }).format(Date.UTC(2026, 0, 4 + index))
  const period = (hour: number): string => {
    const part = new Intl.DateTimeFormat(locale, { hour: 'numeric', hour12: true, timeZone: 'UTC' }).formatToParts(Date.UTC(2026, 0, 1, hour)).find((item) => item.type === 'dayPeriod')
    return part?.value ?? (hour < 12 ? 'AM' : 'PM')
  }
  const range = (count: number): number[] => Array.from({ length: count }, (_, index) => index)
  const weekdaysShort = range(7).map((index) => weekday('short', index))
  out = {
    months: range(12).map((index) => month('long', index)),
    monthsShort: range(12).map((index) => month('short', index)),
    weekdays: range(7).map((index) => weekday('long', index)),
    weekdaysShort,
    weekdaysMin: weekdaysShort.map((name) => (/^zh/i.test(locale) ? name.slice(-1) : name.replace(/\.$/, '').slice(0, 2))),
    am: period(9),
    pm: period(15),
  }
  namesCache.set(locale, out)
  return out
}

const language = (locale: string): string => locale.toLowerCase().split(/[-_]/)[0]

function ordinal(n: number, locale: string, unit: 'day' | 'other'): string {
  switch (language(locale)) {
    case 'en': {
      const tens = n % 100
      if (tens >= 11 && tens <= 13) return `${n}th`
      return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
    }
    case 'de': return `${n}.`
    case 'fr': return n === 1 ? '1er' : unit === 'day' ? String(n) : `${n}e`
    case 'es': return `${n}º`
    case 'zh': return unit === 'day' ? `${n}日` : `第${n}`
  }
  return `${n}.`
}

/** Locale date patterns for the `L…` tokens. */
function longPatterns(locale: string): Record<string, string> {
  switch (language(locale)) {
    case 'de': return { LT: 'HH:mm', LTS: 'HH:mm:ss', L: 'DD.MM.YYYY', LL: 'D. MMMM YYYY', LLL: 'D. MMMM YYYY HH:mm', LLLL: 'dddd, D. MMMM YYYY HH:mm' }
    case 'fr': return { LT: 'HH:mm', LTS: 'HH:mm:ss', L: 'DD/MM/YYYY', LL: 'D MMMM YYYY', LLL: 'D MMMM YYYY HH:mm', LLLL: 'dddd D MMMM YYYY HH:mm' }
    case 'es': return { LT: 'H:mm', LTS: 'H:mm:ss', L: 'DD/MM/YYYY', LL: 'D [de] MMMM [de] YYYY', LLL: 'D [de] MMMM [de] YYYY H:mm', LLLL: 'dddd, D [de] MMMM [de] YYYY H:mm' }
    case 'zh': return { LT: 'HH:mm', LTS: 'HH:mm:ss', L: 'YYYY/MM/DD', LL: 'YYYY年M月D日', LLL: 'YYYY年M月D日 HH:mm', LLLL: 'YYYY年M月D日dddd HH:mm' }
  }
  return { LT: 'h:mm A', LTS: 'h:mm:ss A', L: 'MM/DD/YYYY', LL: 'MMMM D, YYYY', LLL: 'MMMM D, YYYY h:mm A', LLLL: 'dddd, MMMM D, YYYY h:mm A' }
}

function expandLongTokens(pattern: string, locale: string): string {
  const long = longPatterns(locale)
  const short = (value: string): string => value.replace(/MMMM/g, 'MMM').replace(/dddd/g, 'ddd')
  return pattern.replace(/\[[^\]]*\]|LTS|LT|LLLL|LLL|LL|L|llll|lll|ll|l/g, (token) => {
    if (token.startsWith('[')) return token
    if (token in long) return long[token]
    const upper = token.toUpperCase()
    return upper === 'L' ? long.L.replace(/MM/, 'M').replace(/DD/, 'D') : short(long[upper])
  })
}

// ---- Formatting ------------------------------------------------------------------

const TOKENS = /\[[^\]]*\]|YYYYYY|YYYY|YY|Y|Qo|Q|MMMM|MMM|Mo|MM|M|DDDD|DDDo|DDD|Do|DD|D|dddd|ddd|dd|do|d|E|e|GGGG|GG|gggg|gg|Wo|WW|W|wo|ww|w|HH|H|hh|h|kk|k|mm|m|ss|s|SSS|SS|S|A|a|ZZ|Z|X|x/g
const two = (value: number): string => String(value).padStart(2, '0')

function offsetText(minutes: number, colon: boolean): string {
  const sign = minutes < 0 ? '-' : '+'
  const abs = Math.abs(minutes)
  return `${sign}${two(Math.floor(abs / 60))}${colon ? ':' : ''}${two(abs % 60)}`
}

function year(value: number, width: number): string {
  const text = String(Math.abs(value)).padStart(width, '0')
  return value < 0 ? `-${text}` : text
}

/** Pattern tokens as in common date libraries: YYYY, MM, DD, HH, mm, ss, dddd, MMMM, Do, Q, W, E, A, Z, X, x, L…, [literal]. */
export function formatDate(date: Date, pattern: string, locale: string, zone: string | null = null): string {
  const p = wallParts(date, zone)
  const n = names(locale)
  const iso = (): { week: number; year: number } => isoWeekOf(p)
  const isoWeekday = p.weekday === 0 ? 7 : p.weekday
  const quarter = Math.floor((p.month - 1) / 3) + 1
  return expandLongTokens(pattern, locale).replace(TOKENS, (token) => {
    switch (token) {
      case 'YYYYYY': return (p.year < 0 ? '-' : '+') + String(Math.abs(p.year)).padStart(6, '0')
      case 'YYYY': return year(p.year, 4)
      case 'YY': return two(((p.year % 100) + 100) % 100)
      case 'Y': return String(p.year)
      case 'Q': return String(quarter)
      case 'Qo': return ordinal(quarter, locale, 'other')
      case 'M': return String(p.month)
      case 'MM': return two(p.month)
      case 'Mo': return ordinal(p.month, locale, 'other')
      case 'MMM': return n.monthsShort[p.month - 1]
      case 'MMMM': return n.months[p.month - 1]
      case 'D': return String(p.day)
      case 'DD': return two(p.day)
      case 'Do': return ordinal(p.day, locale, 'day')
      case 'DDD': return String(dayOfYear(p))
      case 'DDDD': return String(dayOfYear(p)).padStart(3, '0')
      case 'DDDo': return ordinal(dayOfYear(p), locale, 'other')
      case 'd': return String(p.weekday)
      case 'do': return ordinal(p.weekday, locale, 'other')
      case 'dd': return n.weekdaysMin[p.weekday]
      case 'ddd': return n.weekdaysShort[p.weekday]
      case 'dddd': return n.weekdays[p.weekday]
      case 'E': case 'e': return String(token === 'E' ? isoWeekday : isoWeekday - 1)
      case 'GGGG': case 'gggg': return year(iso().year, 4)
      case 'GG': case 'gg': return two(iso().year % 100)
      case 'W': case 'w': return String(iso().week)
      case 'WW': case 'ww': return two(iso().week)
      case 'Wo': case 'wo': return ordinal(iso().week, locale, 'other')
      case 'H': return String(p.hour)
      case 'HH': return two(p.hour)
      case 'h': return String(p.hour % 12 || 12)
      case 'hh': return two(p.hour % 12 || 12)
      case 'k': return String(p.hour || 24)
      case 'kk': return two(p.hour || 24)
      case 'm': return String(p.minute)
      case 'mm': return two(p.minute)
      case 's': return String(p.second)
      case 'ss': return two(p.second)
      case 'S': return String(Math.floor(p.millisecond / 100))
      case 'SS': return two(Math.floor(p.millisecond / 10))
      case 'SSS': return String(p.millisecond).padStart(3, '0')
      case 'A': return p.hour < 12 ? n.am : n.pm
      case 'a': return (p.hour < 12 ? n.am : n.pm).toLowerCase()
      case 'Z': return offsetText(p.offset, true)
      case 'ZZ': return offsetText(p.offset, false)
      case 'X': return String(Math.floor(date.getTime() / 1000))
      case 'x': return String(date.getTime())
    }
    return token.slice(1, -1)
  })
}

/** ISO 8601 with the offset, as an empty pattern gives. */
export const ISO_PATTERN = 'YYYY-MM-DDTHH:mm:ssZ'

// ---- Reading date text -------------------------------------------------------------

export interface ParsedDate { date: Date; time: boolean }

const MONTH_WORDS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const WEEKDAY_WORDS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

const fold = (text: string): string => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\.$/, '')

/** Month number (1–12) for an English or app-language month name or its abbreviation. */
function monthFromWord(word: string, locale: string): number | null {
  const lower = fold(word)
  if (lower.length < 3) return null
  const english = MONTH_WORDS.findIndex((name) => name === lower || (lower.length >= 3 && name.startsWith(lower)) || (lower === 'sept' && name === 'september'))
  if (english >= 0) return english + 1
  const n = names(locale)
  const local = [...n.months, ...n.monthsShort].map(fold).findIndex((name) => name === lower)
  return local >= 0 ? (local % 12) + 1 : null
}

const isWeekdayWord = (word: string, locale: string): boolean => {
  const lower = fold(word)
  if (WEEKDAY_WORDS.some((name) => name === lower || (lower.length >= 3 && name.startsWith(lower)))) return true
  const n = names(locale)
  return [...n.weekdays, ...n.weekdaysShort].map(fold).includes(lower)
}

function impossible(text: string): never {
  throw invalidArgument('date', 'a valid date such as "2026-05-14"', text)
}

function fromParts(text: string, y: number, mo: number, d: number, time: { h: number; m: number; s: number; ms: number } | null, offset: number | null): ParsedDate {
  if (!isCalendarDay(y, mo, d)) impossible(text)
  if (!time) {
    const date = calendarDate(y, mo, d)
    if (!date) impossible(text)
    return { date, time: false }
  }
  const endOfDay = time.h === 24 && time.m === 0 && time.s === 0 && time.ms === 0
  if ((time.h > 23 && !endOfDay) || time.m > 59 || time.s > 59) impossible(text)
  if (offset !== null) return { date: new Date(utcFromParts(y, mo, d, time.h, time.m, time.s, time.ms) - offset * MINUTE), time: true }
  const date = calendarDate(y, mo, d)
  if (!date) impossible(text)
  date.setHours(time.h, time.m, time.s, time.ms)
  return { date, time: true }
}

const fraction = (digits: string | undefined): number => (digits ? Math.round(Number(`0.${digits}`) * 1000) : 0)

function zoneOffset(text: string | undefined): number | null {
  if (!text) return null
  if (/^z$/i.test(text)) return 0
  const match = /^([+-])(\d{2}):?(\d{2})?$/.exec(text)!
  return (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3] ?? 0))
}

const TIME_TAIL = /(?:^|[\sT,]+|\s*(?:at|um|à|a las|a la)\s+)(\d{1,2})(?::|h)(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?\s*([ap])?\.?\s*(?:m\.?)?\s*(z|[+-]\d{2}:?\d{2})?$/i

function splitTime(text: string): { rest: string; time: { h: number; m: number; s: number; ms: number } | null; offset: number | null } {
  const match = TIME_TAIL.exec(text)
  if (!match) return { rest: text, time: null, offset: null }
  let h = Number(match[1])
  if (match[5]) {
    if (h < 1 || h > 12) impossible(text)
    h = (h % 12) + (match[5].toLowerCase() === 'p' ? 12 : 0)
  }
  return { rest: text.slice(0, match.index).trim(), time: { h, m: Number(match[2]), s: Number(match[3] ?? 0), ms: fraction(match[4]) }, offset: zoneOffset(match[6]) }
}

/**
 * Reads a date written as ISO 8601 (with or without time, seconds, fractions, `Z` or an offset;
 * `T` or a space), compact (`20260514`, `20260514T0830`), an ISO week (`2026-W20-4`) or ordinal
 * date (`2026-134`), day-first with dots (`14.05.2026`), with slashes when the order is clear,
 * with a month name in English or the app language (`May 14, 2026`, `14 May 2026`, `14. Mai 2026`),
 * optionally followed by a time (`08:30`, `8:30 pm`), or the words today, tomorrow, yesterday, now.
 * Returns null for text that is no date at all; throws for a date that does not exist or an order that is unclear.
 */
export function parseDateText(raw: string, now: Date, locale = dateLanguage()): ParsedDate | null {
  const text = raw.trim()
  if (!text) return null
  const word = text.toLowerCase()
  if (word === 'now') return { date: new Date(), time: true }
  if (word === 'today' || word === 'tomorrow' || word === 'yesterday') {
    const shift = word === 'tomorrow' ? 1 : word === 'yesterday' ? -1 : 0
    const date = calendarDate(now.getFullYear(), now.getMonth() + 1, now.getDate())!
    date.setDate(date.getDate() + shift)
    return { date, time: false }
  }

  let match = /^([+-]?\d{4,6})-(\d{1,2})-(\d{1,2})(?:(?:T|\s+)(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?\s*(z|[+-]\d{2}(?::?\d{2})?)?)?$/i.exec(text)
  if (match) {
    const time = match[4] === undefined ? null : { h: Number(match[4]), m: Number(match[5]), s: Number(match[6] ?? 0), ms: fraction(match[7]) }
    return fromParts(text, Number(match[1]), Number(match[2]), Number(match[3]), time, time ? zoneOffset(match[8]) : null)
  }
  match = /^(\d{4})(\d{2})(\d{2})(?:T?(\d{2})(\d{2})(\d{2})?)?$/.exec(text)
  if (match) {
    const time = match[4] === undefined ? null : { h: Number(match[4]), m: Number(match[5]), s: Number(match[6] ?? 0), ms: 0 }
    return fromParts(text, Number(match[1]), Number(match[2]), Number(match[3]), time, null)
  }
  match = /^(\d{4})-?W(\d{2})(?:-?([1-7]))?$/i.exec(text)
  if (match) {
    const y = Number(match[1])
    const week = Number(match[2])
    const jan4 = new Date(utcFromParts(y, 1, 4))
    const monday = utcFromParts(y, 1, 4) - ((jan4.getUTCDay() + 6) % 7) * DAY
    const lastWeek = isoWeek(calendarDate(y, 12, 28)!).week
    if (week < 1 || week > lastWeek) impossible(text)
    const day = new Date(monday + ((week - 1) * 7 + Number(match[3] ?? 1) - 1) * DAY)
    return fromParts(text, day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), null, null)
  }
  match = /^(\d{4})-(\d{3})$/.exec(text)
  if (match) {
    const y = Number(match[1])
    const ordinalDay = Number(match[2])
    const days = isCalendarDay(y, 2, 29) ? 366 : 365
    if (ordinalDay < 1 || ordinalDay > days) impossible(text)
    const day = new Date(utcFromParts(y, 1, 1) + (ordinalDay - 1) * DAY)
    return fromParts(text, y, day.getUTCMonth() + 1, day.getUTCDate(), null, null)
  }

  const { rest, time, offset } = splitTime(text)
  match = /^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})$/.exec(rest)
  if (match) return fromParts(text, Number(match[3]), Number(match[2]), Number(match[1]), time, offset)
  match = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(rest)
  if (match) return fromParts(text, Number(match[1]), Number(match[2]), Number(match[3]), time, offset)
  match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(rest)
  if (match) {
    const [a, b] = [Number(match[1]), Number(match[2])]
    if (a > 12 && b <= 12) return fromParts(text, Number(match[3]), b, a, time, offset)
    if (b > 12 && a <= 12) return fromParts(text, Number(match[3]), a, b, time, offset)
    if (a === b) return fromParts(text, Number(match[3]), a, b, time, offset)
    throw new BaseEvalError(`Invalid argument in "date": "${text}" could be day/month or month/day; write it as "${match[3]}-${two(b)}-${two(a)}" or give the order, such as date("${text}", "DD/MM/YYYY").`)
  }

  const tokens = rest.replace(/,/g, ' ').split(/\s+/).filter(Boolean)
  let month: number | null = null
  const numbers: string[] = []
  for (const token of tokens) {
    const bare = token.replace(/\.$/, '')
    if (/^\d{1,2}(st|nd|rd|th|er|e|º|o)?$/i.test(bare) || /^\d{4}$/.test(bare)) { numbers.push(bare.replace(/\D+$/, '')); continue }
    if (/^(de|of|the|le)$/i.test(bare)) continue
    const fromWord = monthFromWord(bare, locale)
    if (fromWord !== null && month === null) { month = fromWord; continue }
    if (isWeekdayWord(bare, locale)) continue
    return null
  }
  if (month !== null && numbers.length === 2) {
    const yearIndex = numbers.findIndex((value) => value.length === 4)
    if (yearIndex < 0) return null
    return fromParts(text, Number(numbers[yearIndex]), month, Number(numbers[1 - yearIndex]), time, offset)
  }
  if (month !== null && numbers.length === 1 && numbers[0].length === 4) return fromParts(text, Number(numbers[0]), month, 1, time, offset)
  return null
}

const PATTERN_TOKENS = /\[[^\]]*\]|YYYY|YY|MMMM|MMM|MM|M|Do|DDDD|DD|D|dddd|ddd|HH|H|hh|h|mm|m|ss|s|SSS|SS|S|A|a|ZZ|Z|X|x/g
const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Reads text written in the given pattern (the format() tokens for years, months, days, hours, minutes, seconds, AM/PM and offsets). */
export function parseDatePattern(raw: string, pattern: string, locale = dateLanguage()): ParsedDate | null {
  const text = raw.trim()
  if (!text) return null
  const fields: string[] = []
  let source = '^'
  let last = 0
  const n = names(locale)
  const monthNames = [...MONTH_WORDS, ...MONTH_WORDS.map((name) => name.slice(0, 3)), 'sept', ...n.months, ...n.monthsShort].map((name) => escape(name.replace(/\.$/, ''))).sort((a, b) => b.length - a.length)
  const weekdayNames = [...WEEKDAY_WORDS, ...WEEKDAY_WORDS.map((name) => name.slice(0, 3)), ...n.weekdays, ...n.weekdaysShort].map((name) => escape(name.replace(/\.$/, ''))).sort((a, b) => b.length - a.length)
  const groups: Record<string, string> = {
    YYYY: '([+-]?\\d{4,6})', YY: '(\\d{2})', MMMM: `(${monthNames.join('|')})\\.?`, MMM: `(${monthNames.join('|')})\\.?`, MM: '(\\d{2})', M: '(\\d{1,2})',
    Do: '(\\d{1,2})(?:st|nd|rd|th|er|e|º|\\.|日)?', DDDD: '(\\d{3})', DD: '(\\d{2})', D: '(\\d{1,2})', dddd: `(?:${weekdayNames.join('|')})\\.?`, ddd: `(?:${weekdayNames.join('|')})\\.?`,
    HH: '(\\d{2})', H: '(\\d{1,2})', hh: '(\\d{2})', h: '(\\d{1,2})', mm: '(\\d{2})', m: '(\\d{1,2})', ss: '(\\d{2})', s: '(\\d{1,2})',
    SSS: '(\\d{1,9})', SS: '(\\d{1,9})', S: '(\\d{1,9})', A: '([ap])\\.?\\s?m?\\.?', a: '([ap])\\.?\\s?m?\\.?', ZZ: '(z|[+-]\\d{2}:?\\d{2})', Z: '(z|[+-]\\d{2}:?\\d{2})', X: '(-?\\d+(?:\\.\\d+)?)', x: '(-?\\d+)',
  }
  for (const match of pattern.matchAll(PATTERN_TOKENS)) {
    source += escape(pattern.slice(last, match.index)).replace(/\s+/g, '\\s+')
    last = match.index! + match[0].length
    const token = match[0]
    if (token.startsWith('[')) { source += escape(token.slice(1, -1)); continue }
    source += groups[token]
    if (!token.startsWith('ddd')) fields.push(token)
  }
  source += escape(pattern.slice(last)).replace(/\s+/g, '\\s+') + '$'
  const match = new RegExp(source, 'i').exec(text)
  if (!match) return null
  let y = 1970
  let mo = 1
  let d = 1
  let h = 0
  let mi = 0
  let s = 0
  let ms = 0
  let meridiem: string | null = null
  let offset: number | null = null
  let hasTime = false
  for (const [index, token] of fields.entries()) {
    const value = match[index + 1]
    switch (token) {
      case 'YYYY': y = Number(value); break
      case 'YY': y = Number(value) + (Number(value) > 68 ? 1900 : 2000); break
      case 'MMMM': case 'MMM': mo = monthFromWord(value, locale) ?? 0; break
      case 'MM': case 'M': mo = Number(value); break
      case 'Do': case 'DD': case 'D': d = Number(value); break
      case 'DDDD': { const day = new Date(utcFromParts(y, 1, 1) + (Number(value) - 1) * DAY); mo = day.getUTCMonth() + 1; d = day.getUTCDate(); break }
      case 'HH': case 'H': case 'hh': case 'h': h = Number(value); hasTime = true; break
      case 'mm': case 'm': mi = Number(value); hasTime = true; break
      case 'ss': case 's': s = Number(value); hasTime = true; break
      case 'SSS': case 'SS': case 'S': ms = fraction(value); hasTime = true; break
      case 'A': case 'a': meridiem = value.toLowerCase(); break
      case 'ZZ': case 'Z': offset = zoneOffset(value.toUpperCase() === 'Z' ? 'Z' : value); hasTime = true; break
      case 'X': return { date: new Date(Math.round(Number(value) * 1000)), time: true }
      case 'x': return { date: new Date(Number(value)), time: true }
    }
  }
  if (meridiem) {
    if (h < 1 || h > 12) impossible(text)
    h = (h % 12) + (meridiem === 'p' ? 12 : 0)
  }
  return fromParts(text, y, mo, d, hasTime ? { h, m: mi, s, ms } : null, offset)
}

// ---- Durations ------------------------------------------------------------------

export interface DurationParts { years: number; months: number; days: number; hours: number; minutes: number; seconds: number; milliseconds: number }
export const ZERO_PARTS: DurationParts = { years: 0, months: 0, days: 0, hours: 0, minutes: 0, seconds: 0, milliseconds: 0 }

const UNIT_WORDS: Array<[RegExp, keyof DurationParts, number]> = [
  [/^(y|yr|yrs|years?)$/i, 'years', 1],
  [/^(M|mo|mos|months?)$/, 'months', 1],
  [/^(mo|mos|months?)$/i, 'months', 1],
  [/^(w|wk|wks|weeks?)$/i, 'days', 7],
  [/^(d|days?)$/i, 'days', 1],
  [/^(h|hr|hrs|hours?)$/i, 'hours', 1],
  [/^(m|min|mins|minutes?)$/, 'minutes', 1],
  [/^(min|mins|minutes?)$/i, 'minutes', 1],
  [/^(s|sec|secs|seconds?)$/i, 'seconds', 1],
  [/^(ms|msecs?|milliseconds?)$/i, 'milliseconds', 1],
]

const decimal = (text: string): number => Number(text.replace(',', '.'))

/**
 * Reads a duration: one or more amounts with units (`2d`, `1y 2M`, `3h 30m`, `1.5 days`,
 * `2 weeks and 3 days`; a leading minus negates the whole), a clock (`1:30`, `-0:45`, `1:30:15`)
 * or ISO 8601 (`P1Y2M3DT4H5M6S`, `PT90M`, `P2W`). Returns null for text that is no duration.
 */
export function parseDurationText(raw: string): DurationParts | null {
  const text = raw.trim()
  if (!text) return null
  const parts: DurationParts = { ...ZERO_PARTS }
  let match = /^([+-])?P(?:(\d+(?:[.,]\d+)?)Y)?(?:(\d+(?:[.,]\d+)?)M)?(?:(\d+(?:[.,]\d+)?)W)?(?:(\d+(?:[.,]\d+)?)D)?(?:T(?:(\d+(?:[.,]\d+)?)H)?(?:(\d+(?:[.,]\d+)?)M)?(?:(\d+(?:[.,]\d+)?)S)?)?$/i.exec(text)
  if (match && match.slice(2).some((part) => part !== undefined)) {
    const [years, months, weeks, days, hours, minutes, seconds] = match.slice(2).map((part) => (part === undefined ? 0 : decimal(part)))
    Object.assign(parts, { years, months, days: weeks * 7 + days, hours, minutes, seconds })
    return match[1] === '-' ? negateParts(parts) : parts
  }
  match = /^([+-])?(\d+):([0-5]\d)(?::([0-5]\d)(?:[.,](\d{1,3}))?)?$/.exec(text)
  if (match) {
    Object.assign(parts, { hours: Number(match[2]), minutes: Number(match[3]), seconds: Number(match[4] ?? 0), milliseconds: fraction(match[5]) })
    return match[1] === '-' ? negateParts(parts) : parts
  }
  match = /^([+-])?\s*(.+)$/.exec(text)!
  const sign = match[1] === '-' ? -1 : 1
  const body = match[2]
  const piece = /(\d+(?:[.,]\d+)?|[.,]\d+)\s*([a-zA-Z]+)(?:\s*,\s*|\s+and\s+|\s+|$|(?=\d))/gy
  let consumed = 0
  let found = false
  for (let item = piece.exec(body); item; item = piece.exec(body)) {
    const unit = UNIT_WORDS.find(([pattern]) => pattern.test(item![2]))
    if (!unit) return null
    parts[unit[1]] += decimal(item[1].startsWith('.') || item[1].startsWith(',') ? `0${item[1]}` : item[1]) * unit[2]
    consumed = piece.lastIndex
    found = true
  }
  if (!found || consumed !== body.length) return null
  return sign < 0 ? negateParts(parts) : parts
}

export function negateParts(parts: DurationParts): DurationParts {
  const out = { ...ZERO_PARTS }
  for (const key of Object.keys(parts) as Array<keyof DurationParts>) out[key] = parts[key] === 0 ? 0 : -parts[key]
  return out
}

/**
 * Parts for display and the `format` tokens: fractions moved to the next smaller unit,
 * twelve months to a year, time to whole days of 24 hours, minutes and seconds below 60.
 * Days are never turned into months: how long a month is depends on the month.
 */
export function normalizeParts(input: DurationParts): DurationParts {
  const totalMonths = input.years * 12 + input.months
  const wholeMonths = Math.trunc(totalMonths)
  let days = input.days + (totalMonths - wholeMonths) * AVERAGE_MONTH_DAYS
  const wholeDays = Math.trunc(days)
  let time = Math.round((days - wholeDays) * DAY + input.hours * HOUR + input.minutes * MINUTE + input.seconds * 1000 + input.milliseconds)
  days = wholeDays + Math.trunc(time / DAY)
  time -= Math.trunc(time / DAY) * DAY
  if (days > 0 && time < 0) { days--; time += DAY } else if (days < 0 && time > 0) { days++; time -= DAY }
  const z = (value: number): number => value + 0
  return {
    years: z(Math.trunc(wholeMonths / 12)), months: z(wholeMonths % 12), days: z(days),
    hours: z(Math.trunc(time / HOUR)), minutes: z(Math.trunc((time % HOUR) / MINUTE)), seconds: z(Math.trunc((time % MINUTE) / 1000)), milliseconds: z(time % 1000),
  }
}

const UNIT_NAMES: Array<[keyof DurationParts, string]> = [['years', 'year'], ['months', 'month'], ['days', 'day'], ['hours', 'hour'], ['minutes', 'minute'], ['seconds', 'second'], ['milliseconds', 'millisecond']]
const unitFormats = new Map<string, Intl.NumberFormat>()
const unitText = (value: number, unit: string, locale: string): string => {
  const key = `${locale}:${unit}`
  let format = unitFormats.get(key)
  if (!format) { format = new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'long', maximumFractionDigits: 3 }); unitFormats.set(key, format) }
  return format.format(value)
}

/** "2 days 3 hours", "-1 hour 30 minutes", "0 seconds", in the given language. */
export function durationText(input: DurationParts, locale = dateLanguage()): string {
  const parts = normalizeParts(input)
  const values = UNIT_NAMES.map(([key]) => parts[key])
  const negative = values.some((value) => value < 0) && values.every((value) => value <= 0)
  const long = Math.abs(parts.years) + Math.abs(parts.months) + Math.abs(parts.days) + Math.abs(parts.hours) + Math.abs(parts.minutes) > 0
  // Milliseconds only matter below a minute.
  const shown = UNIT_NAMES.filter(([key]) => parts[key] !== 0 && !(long && key === 'milliseconds'))
  const separator = language(locale) === 'zh' ? '' : ' '
  if (!shown.length) return unitText(0, long ? 'minute' : 'second', locale)
  const text = shown.map(([key, unit]) => unitText(negative ? -parts[key] : parts[key], unit, locale)).join(separator).replace(/[\u00a0\u202f]/g, ' ')
  return negative ? `-${text}` : text
}

/** ISO 8601 text of a duration (`P1Y2M3DT4H5M6.5S`), negative with a leading minus. */
export function durationIso(input: DurationParts): string {
  const parts = normalizeParts(input)
  const values = UNIT_NAMES.map(([key]) => parts[key])
  const negative = values.some((value) => value < 0) && values.every((value) => value <= 0)
  const abs = (value: number): number => (negative ? -value : value)
  const seconds = abs(parts.seconds) + abs(parts.milliseconds) / 1000
  const date = `${parts.years ? `${abs(parts.years)}Y` : ''}${parts.months ? `${abs(parts.months)}M` : ''}${parts.days ? `${abs(parts.days)}D` : ''}`
  const time = `${parts.hours ? `${abs(parts.hours)}H` : ''}${parts.minutes ? `${abs(parts.minutes)}M` : ''}${seconds ? `${seconds}S` : ''}`
  const body = `P${date}${time ? `T${time}` : ''}`
  return `${negative ? '-' : ''}${body === 'P' ? 'PT0S' : body}`
}

const DURATION_TOKENS = /\[[^\]]*\]|y+|M+|w+|d+|h+|m+|s+|S+/g
const UNIT_MS: Record<string, number> = { w: 7 * DAY, d: DAY, h: HOUR, m: MINUTE, s: 1000, S: 1 }

/**
 * Duration pattern: y years, M months, w weeks, d days, h hours, m minutes, s seconds, S milliseconds;
 * a doubled letter pads to two digits (SSS to three). The largest time unit in the pattern takes
 * everything above it, so "h:mm" of 1 day 2 hours 30 minutes is "26:30".
 */
export function formatDuration(input: DurationParts, pattern: string): string {
  const parts = normalizeParts(input)
  const values = UNIT_NAMES.map(([key]) => parts[key])
  const negative = values.some((value) => value < 0) && values.every((value) => value <= 0)
  const abs = negative ? normalizeParts(negateParts(parts)) : parts
  const units = new Set<string>()
  for (const match of pattern.matchAll(DURATION_TOKENS)) if (!match[0].startsWith('[')) units.add(match[0][0])
  let months = abs.years * 12 + abs.months
  let rest = abs.days * DAY + abs.hours * HOUR + abs.minutes * MINUTE + abs.seconds * 1000 + abs.milliseconds
  const take: Record<string, number> = {}
  if (units.has('y')) { take.y = Math.trunc(months / 12); months -= take.y * 12 }
  if (units.has('M')) take.M = months
  else rest += months * AVERAGE_MONTH_DAYS * DAY
  for (const unit of ['w', 'd', 'h', 'm', 's', 'S']) {
    if (!units.has(unit)) continue
    take[unit] = Math.trunc(Math.round(rest) / UNIT_MS[unit])
    rest -= take[unit] * UNIT_MS[unit]
  }
  const text = pattern.replace(DURATION_TOKENS, (token) => {
    if (token.startsWith('[')) return token.slice(1, -1)
    const value = take[token[0]] ?? 0
    return String(value).padStart(token[0] === 'S' ? token.length : Math.min(token.length, 2), '0')
  })
  return negative ? `-${text}` : text
}

// ---- Relative time -----------------------------------------------------------------

const relativeFormats = new Map<string, Intl.RelativeTimeFormat>()
const relativeFormat = (locale: string, numeric: 'auto' | 'always'): Intl.RelativeTimeFormat => {
  const key = `${locale}|${numeric}`
  let format = relativeFormats.get(key)
  if (!format) { format = new Intl.RelativeTimeFormat(locale, { numeric }); relativeFormats.set(key, format) }
  return format
}

/**
 * "today", "tomorrow", "in 3 days", "2 weeks ago", "1 month ago", "now": calendar days for dates without a time,
 * elapsed time below a day for dates with one, then calendar weeks, months and years. Only seconds and days use
 * words such as "now" and "tomorrow"; "last month" would be ambiguous for a date 45 days back.
 */
export function relativeText(date: Date, time: boolean, now: Date, locale = dateLanguage()): string {
  const words = relativeFormat(locale, 'auto')
  const format = relativeFormat(locale, 'always')
  const elapsed = date.getTime() - now.getTime()
  if (time && Math.abs(elapsed) < DAY) {
    if (Math.abs(elapsed) < MINUTE) return words.format(Math.trunc(elapsed / 1000) + 0, 'second')
    if (Math.abs(elapsed) < HOUR) return format.format(Math.trunc(elapsed / MINUTE) + 0, 'minute')
    return format.format(Math.trunc(elapsed / HOUR) + 0, 'hour')
  }
  const dayIndex = (value: Date): number => Math.round(utcFromParts(value.getFullYear(), value.getMonth() + 1, value.getDate()) / DAY)
  const days = dayIndex(date) - dayIndex(now)
  if (Math.abs(days) < 14) return words.format(days, 'day')
  const midnight = (value: Date): Date => calendarDate(value.getFullYear(), value.getMonth() + 1, value.getDate()) ?? value
  const months = dateDiff(midnight(date), midnight(now), 'months')
  if (Math.abs(months) >= 12) return format.format(Math.trunc(months / 12) + 0, 'year')
  if (Math.abs(months) >= 1) return format.format(months, 'month')
  return format.format(Math.trunc(days / 7) + 0, 'week')
}
