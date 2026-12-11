process.env.TZ = 'Europe/Zurich'

import { afterEach, describe, expect, it } from 'vitest'
import type { IndexEntry } from '@valley/plugin-sdk/types'
import {
  DateValue, DurationValue, ErrorValue, ListValue, NULL, NullValue, NumberValue, RelativeDateValue, StringValue, BooleanValue,
  evaluateValue, fromJS, type BaseRealm, type Scope, type Value,
} from '../src/engine/values'
import { evaluateBase, serializeValue } from '../src/engine/document'
import {
  durationIso, durationText, formatDate, formatDuration, normalizeParts, parseDatePattern, parseDateText, parseDurationText, relativeText, setDateSettings, wallParts, ZERO_PARTS,
} from '../src/engine/dates'
import { summaryNamesFor } from '../src/summaries'

const realm: BaseRealm = { resolve: () => null, backlinks: () => [] }
/** Thursday 10 December 2026, 15:30 in Zurich. */
const TODAY = new Date(2026, 11, 10, 15, 30)
const scope = (bindings: Record<string, unknown> = {}): Scope => ({
  realm, today: TODAY, identifier: (name) => (Object.hasOwn(bindings, name) ? fromJS(bindings[name]) : NULL),
})

const run = (source: string, bindings?: Record<string, unknown>): Value => evaluateValue(source, scope(bindings))
const plain = (result: Value): unknown => {
  if (result instanceof NullValue) return null
  if (result instanceof ListValue) return result.values().map(plain)
  if (result instanceof NumberValue || result instanceof StringValue || result instanceof BooleanValue) return result.data
  return result.toString()
}
const value = (source: string, bindings?: Record<string, unknown>): unknown => {
  const result = run(source, bindings)
  if (result instanceof ErrorValue) throw new Error(`${source}: ${result.message}`)
  return plain(result)
}
const error = (source: string, bindings?: Record<string, unknown>): string => {
  const result = run(source, bindings)
  if (!(result instanceof ErrorValue)) throw new Error(`${source} did not fail: ${String(plain(result))}`)
  return result.message
}
const ms = (source: string): number => {
  const result = run(source)
  if (!(result instanceof DurationValue)) throw new Error(`${source} is no duration: ${result.toString()}`)
  return result.getMilliseconds()
}
const HOUR = 3_600_000
const DAY = 24 * HOUR

afterEach(() => setDateSettings(() => ({})))

describe('reading dates', () => {
  it.each([
    ['date("2026-05-14")', '2026-05-14'],
    ['date("2026-05-14T08:30")', '2026-05-14T08:30:00'],
    ['date("2026-05-14 08:30")', '2026-05-14T08:30:00'],
    ['date("2026-05-14T08:30:15.250").millisecond', 250],
    ['date("2026-05-14T08:30:00Z")', '2026-05-14T10:30:00'],
    ['date("2026-05-14T08:30:00+09:00")', '2026-05-14T01:30:00'],
    ['date("2026-05-14T08:30+0200")', '2026-05-14T08:30:00'],
    ['date("2026-05-14T08:30:00-05")', '2026-05-14T15:30:00'],
    ['date("20260514")', '2026-05-14'],
    ['date("202605140830")', '2026-05-14T08:30:00'],
    ['date("20260514T083015")', '2026-05-14T08:30:15'],
    ['date("2026-5-4")', '2026-05-04'],
    ['date("2026-5-4 8:05")', '2026-05-04T08:05:00'],
    ['date("2026-W20-4")', '2026-05-14'],
    ['date("2026W204")', '2026-05-14'],
    ['date("2026-W20")', '2026-05-11'],
    ['date("2026-W53-5")', '2027-01-01'],
    ['date("2026-134")', '2026-05-14'],
    ['date("2028-366")', '2028-12-31'],
    ['date("14.05.2026")', '2026-05-14'],
    ['date("4. 5. 2026")', '2026-05-04'],
    ['date("14.05.2026 18:45")', '2026-05-14T18:45:00'],
    ['date("2026/05/14")', '2026-05-14'],
    ['date("14/05/2026")', '2026-05-14'],
    ['date("05/14/2026")', '2026-05-14'],
    ['date("05/05/2026")', '2026-05-05'],
    ['date("May 14, 2026")', '2026-05-14'],
    ['date("14 May 2026")', '2026-05-14'],
    ['date("Thursday, May 14, 2026")', '2026-05-14'],
    ['date("14th of May 2026")', '2026-05-14'],
    ['date("Sept 3, 2026")', '2026-09-03'],
    ['date("May 14, 2026 8:30 pm")', '2026-05-14T20:30:00'],
    ['date("May 14, 2026 12:00 am")', '2026-05-14T00:00:00'],
    ['date("14 May 2026 at 08:30")', '2026-05-14T08:30:00'],
    ['date("May 2026")', '2026-05-01'],
    ['date("today")', '2026-12-10'],
    ['date("Tomorrow")', '2026-12-11'],
    ['date("yesterday")', '2026-12-09'],
    ['date("0001-01-01")', '0001-01-01'],
    ['date("1969-12-31T23:59")', '1969-12-31T23:59:00'],
    ['date("2026-05-14T24:00")', '2026-05-15T00:00:00'],
    ['date(1778740200000)', '2026-05-14T08:30:00'],
    ['date(date("2026-05-14"))', '2026-05-14'],
  ])('%s = %s', (source, expected) => expect(value(source)).toBe(expected))

  it('reads month names in the app language as well as in English', () => {
    setDateSettings(() => ({ language: 'de' }))
    expect(value('date("14. Mai 2026")')).toBe('2026-05-14')
    expect(value('date("3. März 2026")')).toBe('2026-03-03')
    setDateSettings(() => ({ language: 'fr' }))
    expect(value('date("1 août 2026")')).toBe('2026-08-01')
  })

  it('reads text in an explicit pattern', () => {
    expect(value('date("14/05/2026", "DD/MM/YYYY")')).toBe('2026-05-14')
    expect(value('date("05-14-26 8:30 PM", "MM-DD-YY h:mm A")')).toBe('2026-05-14T20:30:00')
    expect(value('date("14 May 2026", "D MMMM YYYY")')).toBe('2026-05-14')
    setDateSettings(() => ({ language: 'de' }))
    expect(value('date("14 Mai 2026", "D MMMM YYYY")')).toBe('2026-05-14')
    expect(value('date("Do., 14. Mai 2026", "ddd, D. MMMM YYYY")')).toBe('2026-05-14')
    setDateSettings(() => ({}))
    expect(value('date("Thu, 14 May 2026 08:30:00 +0000", "ddd, D MMM YYYY HH:mm:ss ZZ")')).toBe('2026-05-14T10:30:00')
    expect(value('date("1778740200", "X")')).toBe('2026-05-14T08:30:00')
    expect(value('date("1778740200000", "x")')).toBe('2026-05-14T08:30:00')
    expect(value('date("2026.134", "YYYY.DDDD")')).toBe('2026-05-14')
    expect(value('date("14th May 2026", "Do MMMM YYYY")')).toBe('2026-05-14')
    expect(value('date("70-01-01", "YY-MM-DD")')).toBe('1970-01-01')
    expect(value('date("68-01-01", "YY-MM-DD")')).toBe('2068-01-01')
    expect(error('date("2026-05-14", "DD/MM/YYYY")')).toBe('Invalid argument in "date": "2026-05-14" does not match the pattern "DD/MM/YYYY".')
    expect(error('date("31/02/2026", "DD/MM/YYYY")')).toBe('Invalid argument in "date": expected a valid date such as "2026-05-14", given "31/02/2026".')
  })

  it('stays empty for empty text and says what is wrong with anything else', () => {
    expect(value('date("")')).toBeNull()
    expect(value('date("   ")')).toBeNull()
    expect(error('date("next Tuesday")')).toBe('Invalid argument in "date": expected a date such as "2026-05-14", "2026-05-14 08:30", "14.05.2026" or "May 14, 2026", given "next Tuesday".')
    expect(error('date("2026-02-30")')).toBe('Invalid argument in "date": expected a valid date such as "2026-05-14", given "2026-02-30".')
    expect(error('date("2026-13-01")')).toBe('Invalid argument in "date": expected a valid date such as "2026-05-14", given "2026-13-01".')
    expect(error('date("2026-05-14T25:00")')).toBe('Invalid argument in "date": expected a valid date such as "2026-05-14", given "2026-05-14T25:00".')
    expect(error('date("2026-W54")')).toBe('Invalid argument in "date": expected a valid date such as "2026-05-14", given "2026-W54".')
    expect(error('date("2026-367")')).toBe('Invalid argument in "date": expected a valid date such as "2026-05-14", given "2026-367".')
    expect(error('date("13:00 pm May 14, 2026")')).toContain('Invalid argument in "date"')
    expect(error('date("03/04/2026")')).toBe('Invalid argument in "date": "03/04/2026" could be day/month or month/day; write it as "2026-04-03" or give the order, such as date("03/04/2026", "DD/MM/YYYY").')
    expect(error('date(8.64e16)')).toBe('Invalid argument in "date": the resulting date is out of range.')
  })

  it('keeps an impossible property date as text instead of rolling it over', () => {
    expect(value('day', { day: '2026-02-30' })).toBe('2026-02-30')
  })
})

describe('adding durations to dates', () => {
  it.each([
    ['date("2026-05-14") + "1d"', '2026-05-15'],
    ['date("2026-05-14") + "1 day"', '2026-05-15'],
    ['date("2026-05-14") + "2 weeks"', '2026-05-28'],
    ['date("2026-05-14") - "1w"', '2026-05-07'],
    ['date("2026-05-14") + "-3h"', '2026-05-13T21:00:00'],
    ['date("2026-05-14") + "1y 2M"', '2027-07-14'],
    ['date("2026-05-14") + "1y2M"', '2027-07-14'],
    ['date("2026-05-14") + "2 weeks and 3 days"', '2026-05-31'],
    ['date("2026-05-14") + "1.5d"', '2026-05-15T12:00:00'],
    ['date("2026-05-14T08:30") + "90m"', '2026-05-14T10:00:00'],
    ['date("2026-05-14T08:30") + "1:30"', '2026-05-14T10:00:00'],
    ['date("2026-05-14T08:30") + "1h 30min 15s"', '2026-05-14T10:00:15'],
    ['date("2026-05-14") + "P1D"', '2026-05-15'],
    ['date("2026-05-14T08:30") + "PT2H"', '2026-05-14T10:30:00'],
    ['date("2026-05-14T08:30") + "P1Y2M3DT4H5M6S"', '2027-07-17T12:35:06'],
    ['date("2026-05-14") + "P2W"', '2026-05-28'],
    ['date("2026-05-14") - "-P1D"', '2026-05-15'],
    ['date("2026-05-14") + duration("2d")', '2026-05-16'],
    ['date("2026-05-14") + duration(86400000)', '2026-05-15T00:00:00'],
    ['date("2026-01-31") + "1M"', '2026-02-28'],
    ['date("2026-01-31") + "1M" + "1M"', '2026-03-28'],
    ['date("2026-01-31") + "2M"', '2026-03-31'],
    ['date("2028-02-29") + "1y"', '2029-02-28'],
    ['date("2028-02-29") - "1y"', '2027-02-28'],
    ['date("2028-02-29") + "4y"', '2032-02-29'],
    ['date("2026-12-31") + "2M"', '2027-02-28'],
    ['date("2026-05-14") + "0.5M"', '2026-05-29T05:14:33'],
  ])('%s = %s', (source, expected) => expect(value(source)).toBe(expected))

  it('keeps the clock time for days and counts real time for hours across daylight saving', () => {
    expect(value('date("2026-03-28T12:00") + "1d"')).toBe('2026-03-29T12:00:00')
    expect(value('date("2026-03-28T12:00") + "24h"')).toBe('2026-03-29T13:00:00')
    expect(value('date("2026-10-24T12:00") + "1d"')).toBe('2026-10-25T12:00:00')
    expect(value('date("2026-10-24T12:00") + "24h"')).toBe('2026-10-25T11:00:00')
    expect(value('date("2026-03-29T01:30") + "1h"')).toBe('2026-03-29T03:30:00')
    expect(value('date("2026-10-25T01:30") + "1h"')).toBe('2026-10-25T02:30:00')
    expect(value('date("2026-10-25T01:30") + "2h"')).toBe('2026-10-25T02:30:00')
  })

  it('says which duration it could not read instead of joining text', () => {
    expect(error('date("2026-05-14") + "1 fortnight"')).toBe('Invalid duration "1 fortnight" after "+": write one such as "2d", "3h 30m", "1y 2M", "1:30" or "P1DT2H"; to join text, start with the text or use .toString().')
    expect(error('date("2026-05-14") - "abc"')).toContain('Invalid duration "abc" after "-"')
    expect(value('"Due " + date("2026-05-14")')).toBe('Due 2026-05-14')
    expect(value('date("2026-05-14").toString() + " (estimate)"')).toBe('2026-05-14 (estimate)')
    expect(error('date("2026-05-14") + 86400000')).toBe('Invalid operator between Date and Number')
  })

  it('subtracts date text from a date', () => {
    expect(value('(date("2026-05-14") - "2026-05-01").days')).toBe(13)
  })
})

describe('differences between dates', () => {
  it('shows calendar months and days, then the exact time', () => {
    expect(value('date("2026-12-24") - date("2026-05-14")')).toBe('7 months 10 days')
    expect(value('date("2026-05-14T08:30") - date("2026-05-14")')).toBe('8 hours 30 minutes')
    expect(value('date("2026-12-21T08:40:00+09:00") - date("2026-12-20T13:05:00+01:00")')).toBe('11 hours 35 minutes')
    expect(value('date("2026-12-20T13:05:00+01:00") - date("2026-12-20T12:05:00Z")')).toBe('0 seconds')
    expect(value('date("2026-05-14") - date("2026-12-24")')).toBe('-7 months 10 days')
    expect(value('date("2027-07-20") - date("2026-05-14")')).toBe('1 year 2 months 6 days')
    expect(value('date("2026-03-01") - date("2026-01-31")')).toBe('1 month 1 day')
    expect(value('date("2026-12-19T02:15") - date("2026-12-18T22:30")')).toBe('3 hours 45 minutes')
  })

  it('counts whole calendar days between dates without a time, also across daylight saving', () => {
    expect(value('(date("2026-12-24") - date("2026-05-14")).days')).toBe(224)
    expect(value('(date("2026-12-24") - date("2026-05-14")).hours')).toBe(224 * 24)
    expect(ms('date("2026-12-24") - date("2026-05-14")')).toBe(224 * DAY)
    expect(value('(date("2026-12-24") - date("2026-05-14")).weeks')).toBe(32)
    expect(value('(date("2026-12-24") - date("2026-05-14")).months')).toBeCloseTo(7 + 10 / 31, 10)
    expect(value('(date("2036-05-14") - date("2026-05-14")).years')).toBe(10)
  })

  it('counts real hours between times across daylight saving and a calendar day for the days', () => {
    expect(value('date("2026-03-29T12:00") - date("2026-03-28T12:00")')).toBe('1 day')
    expect(value('(date("2026-03-29T12:00") - date("2026-03-28T12:00")).hours')).toBe(23)
    expect(value('(date("2026-10-25T12:00") - date("2026-10-24T12:00")).hours')).toBe(25)
    expect(value('(date("2026-03-29T03:30") - date("2026-03-29T01:30")).hours')).toBe(1)
    expect(value('(date("2026-10-25T03:30") - date("2026-10-25T01:30")).hours')).toBe(3)
  })

  it('gives back the second date when added to the first', () => {
    expect(value('date("2026-01-31") + (date("2026-03-01") - date("2026-01-31"))')).toBe('2026-03-01')
    expect(value('date("2026-03-28T12:00") + (date("2026-03-29T12:00") - date("2026-03-28T12:00"))')).toBe('2026-03-29T12:00:00')
    expect(value('date("2026-12-24") - (date("2026-12-24") - date("2026-05-14"))')).toBe('2026-05-14')
    expect(value('date("2026-05-14").until(date("2027-07-20"))')).toBe('1 year 2 months 6 days')
    expect(value('date("2026-05-14").until(date("2026-05-14T06:00"))')).toBe('6 hours')
  })

  it('converts to numbers and compares', () => {
    expect(value('number(date("2026-05-14T08:30") - date("2026-05-14"))')).toBe(8.5 * HOUR)
    expect(value('(date("2026-05-14T08:30") - date("2026-05-14")).isType("duration")')).toBe(true)
    expect(value('date("2026-05-15") - date("2026-05-14") == duration("1d")')).toBe(true)
    expect(value('date("2026-05-15") - date("2026-05-14") > duration("23h")')).toBe(true)
    expect(value('(date("2026-05-14") - date("2026-12-24")).abs()')).toBe('7 months 10 days')
  })
})

describe('durations', () => {
  it.each([
    ['duration("2h") + duration("30m")', '2 hours 30 minutes'],
    ['duration("1d") * 2', '2 days'],
    ['2 * duration("1d")', '2 days'],
    ['duration("1d") / 2', '12 hours'],
    ['duration("2d") - duration("1d")', '1 day'],
    ['duration("1h") + "30m"', '1 hour 30 minutes'],
    ['duration("1h") - "1:30"', '-30 minutes'],
    ['duration("36h")', '1 day 12 hours'],
    ['duration("400d")', '400 days'],
    ['duration("14M")', '1 year 2 months'],
    ['duration("90s")', '1 minute 30 seconds'],
    ['duration("1.25s")', '1 second 250 milliseconds'],
    ['duration("-3h")', '-3 hours'],
    ['duration("-1d 2h")', '-1 day 2 hours'],
    ['duration("2h 30m")', '2 hours 30 minutes'],
    ['duration("1y 2M")', '1 year 2 months'],
    ['duration("1:30")', '1 hour 30 minutes'],
    ['duration("-0:45")', '-45 minutes'],
    ['duration("1:30:15.5")', '1 hour 30 minutes 15 seconds'],
    ['duration("P1D")', '1 day'],
    ['duration("PT0S")', '0 seconds'],
    ['duration("P1.5D")', '1 day 12 hours'],
    ['duration("1,5 h")', '1 hour 30 minutes'],
    ['duration(".5h")', '30 minutes'],
    ['duration("3 hrs, 4 mins")', '3 hours 4 minutes'],
    ['duration("2 Weeks")', '14 days'],
    ['duration(90000)', '1 minute 30 seconds'],
    ['duration(duration("1h"))', '1 hour'],
    ['duration("1h 1s") + duration("0.4s")', '1 hour 1 second'],
  ])('%s = %s', (source, expected) => expect(value(source)).toBe(expected))

  it('gives totals in any unit', () => {
    expect(value('duration("90m").hours')).toBe(1.5)
    expect(value('duration("PT90M").minutes')).toBe(90)
    expect(value('duration("1d").seconds')).toBe(86400)
    expect(value('duration("2w").days')).toBe(14)
    expect(value('duration("1d").weeks')).toBeCloseTo(1 / 7, 12)
    expect(value('duration("1500ms").milliseconds')).toBe(1500)
    expect(value('duration("18M").years')).toBeCloseTo(1.5, 1)
    expect(value('duration("1M").days')).toBeGreaterThanOrEqual(28)
    expect(value('duration("3h") / duration("1h")')).toBe(3)
    expect(value('number(duration("1m"))')).toBe(60000)
  })

  it('compares and sorts by length', () => {
    expect(value('duration("2h") > duration("90m")')).toBe(true)
    expect(value('duration("1d") == duration("24h")')).toBe(true)
    expect(value('duration("1d") == "24h"')).toBe(true)
    expect(value('duration("1h") < "61m"')).toBe(true)
    expect(value('[duration("2d"), duration("10h"), duration("90m")].sort()')).toEqual(['1 hour 30 minutes', '10 hours', '2 days'])
    expect(value('[duration("2d"), duration("10h")].sum()')).toBe('2 days 10 hours')
    expect(value('[duration("2h"), duration("4h")].mean()')).toBe('3 hours')
    expect(value('[duration("2h"), duration("4h"), duration("9h")].median()')).toBe('4 hours')
    expect(value('[duration("2h"), duration("4h")].min()')).toBe('2 hours')
    expect(value('[duration("2h"), duration("4h")].max()')).toBe('4 hours')
  })

  it('formats with clock patterns where the largest unit takes the rest', () => {
    expect(value('duration("26h 30m").format("h:mm")')).toBe('26:30')
    expect(value('duration("26h 30m").format("d [d] hh:mm")')).toBe('1 d 02:30')
    expect(value('duration("90s").format("mm:ss")')).toBe('01:30')
    expect(value('duration("1.5s").format("s.SSS")')).toBe('1.500')
    expect(value('duration("-45m").format("h:mm")')).toBe('-0:45')
    expect(value('duration("1y 2M 3d").format("y [years] M [months] d [days]")')).toBe('1 years 2 months 3 days')
    expect(value('duration("1y 2M").format("M [months]")')).toBe('14 months')
    expect(value('duration("3w 2d").format("w [weeks] d [days]")')).toBe('3 weeks 2 days')
    expect(value('duration("26h 30m").format()')).toBe('1 day 2 hours 30 minutes')
    expect(value('duration("26h 30m").format("", "de")')).toBe('1 Tag 2 Stunden 30 Minuten')
    expect(value('duration("26h 30m").format("", "zh-CN")')).toBe('1天2小时30分钟')
    expect(value('duration("P1Y2M3DT4H5M6.5S").iso()')).toBe('P1Y2M3DT4H5M6.5S')
    expect(value('duration("-90m").iso()')).toBe('-PT1H30M')
    expect(value('duration("0s").iso()')).toBe('PT0S')
    expect(value('duration("0s").isEmpty()')).toBe(true)
    expect(value('duration("-3h").abs()')).toBe('3 hours')
  })

  it('reads the app language for readable durations', () => {
    setDateSettings(() => ({ language: 'de' }))
    expect(value('duration("2d 3h")')).toBe('2 Tage 3 Stunden')
    setDateSettings(() => ({ language: 'fr' }))
    expect(value('duration("2d 3h")')).toBe('2 jours 3 heures')
    setDateSettings(() => ({ language: 'es' }))
    expect(value('duration("2d 3h")')).toBe('2 días 3 horas')
  })

  it('stays empty for empty text and says what is wrong with anything else', () => {
    expect(value('duration("")')).toBeNull()
    expect(error('duration("abc")')).toBe('Invalid argument in "duration": expected a duration such as "2d", "3h 30m", "1y 2M", "1:30" or "P1DT2H", given "abc".')
    expect(error('duration("2 fortnights")')).toContain('given "2 fortnights"')
    expect(error('duration("1:75")')).toContain('given "1:75"')
    expect(error('duration("P")')).toContain('given "P"')
    expect(error('duration("1h") + "soon"')).toContain('Invalid argument in "+"')
    expect(error('duration("1h") / 0')).toBe('Invalid operator: a duration cannot be divided by 0.')
    expect(error('duration("1h") / duration("0s")')).toBe('Invalid operator: a duration cannot be divided by a zero duration.')
    expect(error('duration("1h") + 1')).toBe('Invalid operator between Duration and Number')
  })
})

describe('date fields and calendar functions', () => {
  it.each([
    ['date("2026-05-14T08:30").quarter', 2],
    ['date("2026-12-31").week', 53],
    ['date("2027-01-01").weekYear', 2026],
    ['date("2026-05-14").weekday', 4],
    ['date("2026-05-17").weekday', 7],
    ['date("2026-05-14").dayOfYear', 134],
    ['date("2028-12-31").dayOfYear', 366],
    ['date("2028-02-10").daysInMonth', 29],
    ['date("2026-02-10").daysInMonth', 28],
    ['date("2026-04-10").daysInMonth', 30],
    ['date("2026-05-16").isWeekend()', true],
    ['date("2026-05-15").isWeekend()', false],
    ['date("2026-12-10").isToday()', true],
    ['date("2026-12-10T01:00").isToday()', true],
    ['date("2026-12-11").isToday()', false],
    ['date("2026-12-09").isPast()', true],
    ['date("2026-12-10").isPast()', false],
    ['date("2026-12-10T15:00").isPast()', true],
    ['date("2026-12-10T16:00").isFuture()', true],
    ['date("2026-12-10").isFuture()', false],
    ['date("2026-12-11").isFuture()', true],
    ['date("2026-05-14").isBefore(date("2026-05-14T08:30"))', false],
    ['date("2026-05-14T07:00").isBefore(date("2026-05-14T08:30"))', true],
    ['date("2026-05-14T07:00").isBefore(date("2026-05-14T08:30"), "day")', false],
    ['date("2026-05-31").isBefore(date("2026-06-01"), "month")', true],
    ['date("2026-06-02").isAfter(date("2026-06-01"))', true],
    ['date("2026-06-02").isAfter(date("2026-06-01"), "month")', false],
    ['date("2026-05-11").isSame(date("2026-05-17"), "week")', true],
    ['date("2026-05-10").isSame(date("2026-05-11"), "week")', false],
    ['date("2026-05-14").isSame(date("2026-05-14T00:00"))', true],
    ['date("2026-05-14T08:30").isSame(date("2026-05-14T08:31"))', false],
    ['date("2026-05-14T08:30").isSame(date("2026-05-14T08:31"), "hour")', true],
    ['date("2026-05-14").isBetween(date("2026-05-01"), date("2026-05-14"))', true],
    ['date("2026-05-14").isBetween(date("2026-05-20"), date("2026-05-01"))', true],
    ['date("2026-05-14").isBetween(date("2026-05-15"), date("2026-05-20"))', false],
    ['date("2026-05-14T23:00").isBetween(date("2026-05-01"), date("2026-05-14"))', true],
    ['date("2026-05-14T23:00").isBetween(date("2026-05-01T00:00"), date("2026-05-14T12:00"))', false],
  ])('%s = %s', (source, expected) => expect(value(source)).toBe(expected))

  it('rejects unknown units', () => {
    expect(error('date("2026-05-14").isSame(date("2026-05-15"), "fortnight")')).toBe('Invalid argument in "isSame": expected one of year, quarter, month, week, day, hour, minute, second, given "fortnight".')
  })
})

describe('business days with holidays', () => {
  const holidays = '["2026-12-24", "2026-12-25", "2026-12-26", "2026-12-31", "2027-01-01"]'
  it.each([
    ['date("2026-12-23").addBusinessDays(1)', '2026-12-24'],
    [`date("2026-12-23").addBusinessDays(1, ${holidays})`, '2026-12-28'],
    [`date("2026-12-23").addBusinessDays(3, ${holidays})`, '2026-12-30'],
    [`date("2026-12-23").addBusinessDays(4, ${holidays})`, '2027-01-04'],
    [`date("2027-01-04").addBusinessDays(-1, ${holidays})`, '2026-12-30'],
    [`date("2027-01-04").addBusinessDays(-4, ${holidays})`, '2026-12-23'],
    [`date("2026-12-24").addBusinessDays(0, ${holidays})`, '2026-12-24'],
    [`date("2026-12-23T09:00").addBusinessDays(1, [date("2026-12-24"), "2026-12-25"])`, '2026-12-28T09:00:00'],
    ['date("2026-12-21").businessDaysUntil(date("2027-01-04"))', 10],
    [`date("2026-12-21").businessDaysUntil(date("2027-01-04"), ${holidays})`, 6],
    [`date("2027-01-04").businessDaysUntil(date("2026-12-21"), ${holidays})`, -6],
    [`date("2026-12-21").businessDaysUntil(date("2027-01-04"), ["2026-12-26", "2026-12-26"])`, 10],
    [`date("2026-12-24").isBusinessDay(${holidays})`, false],
    ['date("2026-12-24").isBusinessDay()', true],
    ['date("2026-12-26").isBusinessDay()', false],
    [`date("2026-12-28").isBusinessDay(${holidays})`, true],
  ])('%s = %s', (source, expected) => expect(value(source)).toBe(expected))

  it('names a holiday that is not a date', () => {
    expect(error('date("2026-12-23").addBusinessDays(1, ["Christmas"])')).toBe('Invalid argument in "addBusinessDays": expected a list of dates such as ["2026-12-25", "2026-12-26"], given "Christmas".')
  })
})

describe('formatting dates', () => {
  it.each([
    ['date("2026-05-14T08:30").format("YYYY-MM-DD HH:mm")', '2026-05-14 08:30'],
    ['date("2026-05-14T08:30").format("dddd, MMMM Do YYYY")', 'Thursday, May 14th 2026'],
    ['date("2026-05-14T08:30").format("ddd D MMM YY")', 'Thu 14 May 26'],
    ['date("2026-05-14T08:30").format("dd")', 'Th'],
    ['date("2026-05-14T20:05").format("h:mm a")', '8:05 pm'],
    ['date("2026-05-14T00:05").format("hh:mm A")', '12:05 AM'],
    ['date("2026-05-14T00:05").format("k:mm")', '24:05'],
    ['date("2026-05-14T08:30").format("[Week] W, [Q]Q")', 'Week 20, Q2'],
    ['date("2026-05-14T08:30").format("Qo [quarter]")', '2nd quarter'],
    ['date("2026-05-14T08:30").format("x")', '1778740200000'],
    ['date("2026-05-14T08:30").format("X")', '1778740200'],
    ['date("2026-05-14T08:30").format("Z ZZ")', '+02:00 +0200'],
    ['date("2026-01-14T08:30").format("Z")', '+01:00'],
    ['date("2026-05-14").format("DDD DDDD DDDo")', '134 134 134th'],
    ['date("2026-12-31").format("GGGG-[W]WW-E")', '2026-W53-4'],
    ['date("2026-05-14T08:30:15.250").format("ss.SSS S SS")', '15.250 2 25'],
    ['date("2026-05-14T08:30").format("")', '2026-05-14T08:30:00+02:00'],
    ['date("2026-05-14T08:30").format("LL")', 'May 14, 2026'],
    ['date("2026-05-14T08:30").format("LLLL")', 'Thursday, May 14, 2026 8:30 AM'],
    ['date("2026-05-14T08:30").format("l")', '5/14/2026'],
    ['date("2026-05-14T08:30").format("lll")', 'May 14, 2026 8:30 AM'],
    ['date("2026-05-14T08:30").format("dddd D MMMM", "de")', 'Donnerstag 14 Mai'],
    ['date("2026-05-14T08:30").format("LLLL", "de")', 'Donnerstag, 14. Mai 2026 08:30'],
    ['date("2026-05-14T08:30").format("Do MMMM", "de")', '14. Mai'],
    ['date("2026-05-01T08:30").format("Do MMMM", "fr")', '1er mai'],
    ['date("2026-05-14T08:30").format("LL", "es")', '14 de mayo de 2026'],
    ['date("2026-05-14T08:30").format("LL dddd", "zh-CN")', '2026年5月14日 星期四'],
    ['date("2026-05-14T08:30").format("[YYYY] YYYY")', 'YYYY 2026'],
    ['date("2026-05-14T08:30").format("YYYY-MM-DD HH:mm", "en", "Asia/Tokyo")', '2026-05-14 15:30'],
    ['date("2026-05-14T08:30").format("HH:mm Z", "en", "America/New_York")', '02:30 -04:00'],
    ['date("2026-05-14T08:30").format("HH:mm Z", "en", "UTC")', '06:30 +00:00'],
    ['date("2026-12-31T23:30").format("YYYY-MM-DD ddd", "en", "Asia/Tokyo")', '2027-01-01 Fri'],
    ['date("2026-05-14T08:30").time("Asia/Tokyo")', '15:30:00'],
    ['date("2026-05-14T08:30").format()', '2026-05-14 08:30'],
    ['date("2026-05-14").format()', '2026-05-14'],
  ])('%s = %s', (source, expected) => expect(value(source)).toBe(expected))

  it('formats without a pattern as the cells show dates', () => {
    setDateSettings(() => ({ display: (date, time) => `${date.getDate()}.${date.getMonth() + 1}.${time ? ' with time' : ''}` }))
    expect(value('date("2026-05-14").format()')).toBe('14.5.')
    expect(value('date("2026-05-14T08:30").format()')).toBe('14.5. with time')
  })

  it('uses the app language for names unless the formula gives one', () => {
    setDateSettings(() => ({ language: 'de' }))
    expect(value('date("2026-05-14").format("dddd, D. MMMM")')).toBe('Donnerstag, 14. Mai')
    expect(value('date("2026-05-14").format("dddd", "en")')).toBe('Thursday')
  })

  it('rejects an unknown language or time zone', () => {
    expect(error('date("2026-05-14").format("LL", "!!")')).toBe('Invalid argument in "format": expected a language such as "en", "de" or "fr-CH", given "!!".')
    expect(error('date("2026-05-14").format("LL", "en", "Mars/Olympus")')).toBe('Invalid argument in "format": expected a time zone such as "Europe/Zurich", "America/New_York" or "UTC", given "Mars/Olympus".')
  })
})

describe('relative dates', () => {
  it.each([
    ['today().relative()', 'today'],
    ['(today() + "1d").relative()', 'tomorrow'],
    ['(today() - "1d").relative()', 'yesterday'],
    ['(today() + "10d").relative()', 'in 10 days'],
    ['(today() + "20d").relative()', 'in 2 weeks'],
    ['(today() - "45d").relative()', '1 month ago'],
    ['(today() + "75d").relative()', 'in 2 months'],
    ['date("2020-01-01").relative()', '6 years ago'],
    ['date("2027-12-10").relative()', 'in 1 year'],
    ['(today() - "400d").relative()', '1 year ago'],
    ['(today() - "10d").relative("de")', 'vor 10 Tagen'],
    ['now().relative()', 'now'],
    ['(now() - "45s").relative()', '45 seconds ago'],
    ['(now() - "3h").relative()', '3 hours ago'],
    ['(now() + "90m").relative()', 'in 1 hour'],
    ['(now() + "2d").relative()', 'in 2 days'],
    ['date("2026-12-11T00:30").relative()', 'in 9 hours'],
    ['date("2026-12-10").relative("de")', 'heute'],
    ['(today() + "2d").relative("fr")', 'après-demain'],
  ])('%s = %s', (source, expected) => expect(value(source)).toBe(expected))

  it('uses the app language', () => {
    setDateSettings(() => ({ language: 'de' }))
    expect(value('(today() + "1d").relative()')).toBe('morgen')
    expect(value('(now() - "3h").relative()')).toBe('vor 3 Stunden')
    setDateSettings(() => ({ language: 'zh-CN' }))
    expect(value('(today() - "1d").relative()')).toBe('昨天')
  })

  it('is a relative value that keeps its moment', () => {
    const result = run('date("2026-12-11").relative()')
    expect(result).toBeInstanceOf(RelativeDateValue)
    expect(serializeValue(result)).toEqual({ __baseValue: 'relative', text: 'tomorrow' })
  })
})

describe('now and today', () => {
  it('gives every row the same instant', () => {
    expect(value('now()')).toBe('2026-12-10T15:30:00')
    expect(value('now() - today()')).toBe('15 hours 30 minutes')
    expect(value('today() == now().date()')).toBe(true)
  })
})

describe('the engine helpers', () => {
  it('reads date text without a scope', () => {
    expect(parseDateText('next Tuesday', TODAY)).toBeNull()
    expect(parseDateText('', TODAY)).toBeNull()
    expect(parseDateText('May 14', TODAY)).toBeNull()
    expect(parseDatePattern('nope', 'YYYY')).toBeNull()
    expect(parseDatePattern('', 'YYYY')).toBeNull()
  })

  it('normalizes and prints durations', () => {
    expect(normalizeParts({ ...ZERO_PARTS, hours: 49, minutes: 75 })).toEqual({ ...ZERO_PARTS, days: 2, hours: 2, minutes: 15 })
    expect(normalizeParts({ ...ZERO_PARTS, days: 1, hours: -2 })).toEqual({ ...ZERO_PARTS, hours: 22 })
    expect(normalizeParts({ ...ZERO_PARTS, months: 25 })).toEqual({ ...ZERO_PARTS, years: 2, months: 1 })
    expect(durationText({ ...ZERO_PARTS, minutes: 2, milliseconds: 5 })).toBe('2 minutes')
    expect(durationText({ ...ZERO_PARTS, milliseconds: 5 })).toBe('5 milliseconds')
    expect(durationIso({ ...ZERO_PARTS, days: 1, hours: 2 })).toBe('P1DT2H')
    expect(formatDuration({ ...ZERO_PARTS, months: 1 }, 'd')).toBe('30')
    expect(parseDurationText('P1Y1MT')).toEqual({ ...ZERO_PARTS, years: 1, months: 1 })
    expect(parseDurationText('2h3')).toBeNull()
    expect(parseDurationText('h')).toBeNull()
  })

  it('formats in another time zone across the date line and daylight saving', () => {
    const instant = new Date(Date.UTC(2026, 2, 29, 1, 0))
    expect(formatDate(instant, 'YYYY-MM-DD HH:mm Z', 'en', 'Europe/Zurich')).toBe('2026-03-29 03:00 +02:00')
    expect(formatDate(new Date(Date.UTC(2026, 2, 29, 0, 59)), 'HH:mm Z', 'en', 'Europe/Zurich')).toBe('01:59 +01:00')
    expect(wallParts(new Date(Date.UTC(2026, 0, 1, 12)), 'Pacific/Kiritimati')).toMatchObject({ year: 2026, month: 1, day: 2, hour: 2, offset: 840 })
    expect(relativeText(new Date(2026, 11, 11), false, TODAY, 'en')).toBe('tomorrow')
  })
})

describe('dates and durations in bases', () => {
  const note = (relPath: string, frontmatter: Record<string, unknown>): IndexEntry => ({
    relPath, title: relPath.replace(/^.*\//, '').replace(/\.md$/, ''), kind: 'note', aliases: [], frontmatter,
    mtimeMs: 1, ctimeMs: 1, size: 1, links: [], linkPaths: [], embedPaths: [], tags: [],
  }) as IndexEntry
  const entries = [
    note('T/A.md', { due: '2026-05-14', start: '2026-05-14T09:00', end: '2026-05-14T11:30' }),
    note('T/B.md', { due: '2026-05-14T00:00', start: '2026-05-14T08:00', end: '2026-05-14T08:45' }),
    note('T/C.md', { due: '2026-01-02', start: '2026-01-02T10:00', end: '2026-01-03T12:00' }),
    note('T/D.md', { due: '2025-12-30', start: '2025-12-30T10:00', end: '2025-12-30T10:10' }),
  ]

  it('groups by date in time order and sorts mixed dates with and without a time', () => {
    const base = `formulas:\n  month: date(due).startOf("month")\n  length: date(end) - date(start)\nviews:\n  - type: table\n    name: T\n    groupBy:\n      property: formula.month\n      direction: ASC\n    order: [file.name, due, formula.length]\n    sort:\n      - property: due\n        direction: ASC\n`
    const view = evaluateBase(base, 'T/T.base', entries, undefined, { today: TODAY }).views[0]
    expect(view.groups?.map((group) => group.key)).toEqual([
      { __baseValue: 'date', value: '2025-12-01', time: false },
      { __baseValue: 'date', value: '2026-01-01', time: false },
      { __baseValue: 'date', value: '2026-05-01', time: false },
    ])
    expect(view.rows.map((row) => row.id)).toEqual(['T/D.md', 'T/C.md', 'T/A.md', 'T/B.md'])
    expect(view.rows.map((row) => row.cells['formula.length'])).toEqual([
      { __baseValue: 'duration', text: '10 minutes', ms: 600_000 },
      { __baseValue: 'duration', text: '1 day 2 hours', ms: 26 * HOUR },
      { __baseValue: 'duration', text: '2 hours 30 minutes', ms: 2.5 * HOUR },
      { __baseValue: 'duration', text: '45 minutes', ms: 0.75 * HOUR },
    ])
  })

  it('sorts and groups by duration length', () => {
    const base = `formulas:\n  length: date(end) - date(start)\nviews:\n  - type: table\n    name: T\n    groupBy:\n      property: formula.length\n      direction: DESC\n    order: [file.name, formula.length]\n    sort:\n      - property: formula.length\n        direction: ASC\n    summaries:\n      formula.length: Sum\n`
    const view = evaluateBase(base, 'T/T.base', entries, undefined, { today: TODAY }).views[0]
    expect(view.rows.map((row) => row.id)).toEqual(['T/C.md', 'T/A.md', 'T/B.md', 'T/D.md'])
    expect(view.groups?.map((group) => (group.key as { text: string }).text)).toEqual(['1 day 2 hours', '2 hours 30 minutes', '45 minutes', '10 minutes'])
    expect(view.summaries?.['formula.length']?.value).toEqual({ __baseValue: 'duration', text: '1 day 5 hours 25 minutes', ms: 29 * HOUR + 25 * 60_000 })
  })

  it('sorts and groups unreadable values after the real ones and still sums the rest', () => {
    const broken = [...entries, note('T/E.md', { due: '2026-02-30', start: 'next Tuesday', end: '2026-05-14T09:00' })]
    for (const direction of ['ASC', 'DESC']) {
      const base = `formulas:\n  length: date(end) - date(start)\nviews:\n  - type: table\n    name: T\n    order: [file.name, formula.length]\n    sort:\n      - property: formula.length\n        direction: ${direction}\n    summaries:\n      formula.length: Sum\n`
      const view = evaluateBase(base, 'T/T.base', broken, undefined, { today: TODAY }).views[0]
      expect(view.rows.at(-1)?.id).toBe('T/E.md')
      expect((view.summaries?.['formula.length']?.value as { text: string }).text).toBe('1 day 5 hours 25 minutes')
    }
    const grouped = `formulas:\n  month: date(due).startOf("month")\nviews:\n  - type: table\n    name: T\n    groupBy:\n      property: formula.month\n      direction: DESC\n`
    const keys = evaluateBase(grouped, 'T/T.base', broken, undefined, { today: TODAY }).views[0].groups?.map((group) => group.key as { __baseValue: string; value?: string })
    expect(keys?.map((key) => key.value ?? key.__baseValue)).toEqual(['2026-05-01', '2026-01-01', '2025-12-01', 'error'])
  })

  it('offers duration summaries', () => {
    expect(summaryNamesFor([{ __baseValue: 'duration', text: '1 hour', ms: HOUR }])).toEqual(['Sum', 'Average', 'Min', 'Max', 'Median', 'Empty', 'Filled', 'Unique', 'CountDistinct', 'Mode'])
  })

  it('serializes durations with their exact length', () => {
    expect(serializeValue(run('date("2026-03-29T12:00") - date("2026-03-28T12:00")'))).toEqual({ __baseValue: 'duration', text: '1 day', ms: 23 * HOUR })
    expect(serializeValue(run('date("2026-05-14")'))).toEqual({ __baseValue: 'date', value: '2026-05-14', time: false })
    expect(new DateValue(new Date(2026, 4, 14), false).access('weekday')).toEqual(new NumberValue(4))
  })
})

describe('date cells with a zone', () => {
  it('show a stored instant in local time and edit it from there', async () => {
    const { parseLocalDate, editorDateTime, pickedDateValue } = await import('../src/cells')
    const { widgetAccepts } = await import('../src/engine/document')
    const expected = new Date(Date.UTC(2026, 11, 20, 12, 5))
    for (const text of ['2026-12-20T12:05:00Z', '2026-12-20T13:05:00+01:00', '2026-12-20T13:05+0100', '2026-12-20T07:05:00-05', '2026-12-20 12:05:00.250Z']) {
      expect(parseLocalDate(text)?.getTime(), text).toBe(expected.getTime())
      expect(widgetAccepts('datetime', text), text).toBe(true)
    }
    expect(parseLocalDate('2026-12-20T13:05')?.getHours()).toBe(13)
    expect(parseLocalDate('2026-02-30T13:05Z')).toBeNull()
    const local = `${expected.getFullYear()}-${String(expected.getMonth() + 1).padStart(2, '0')}-${String(expected.getDate()).padStart(2, '0')}T${String(expected.getHours()).padStart(2, '0')}:${String(expected.getMinutes()).padStart(2, '0')}`
    expect(editorDateTime('2026-12-20T12:05:00Z')).toBe(local)
    expect(editorDateTime('2026-12-20 13:05:30')).toBe('2026-12-20T13:05')
    expect(pickedDateValue('2026-12-21', true, editorDateTime('2026-12-20T12:05:00Z'))).toBe(`2026-12-21T${local.slice(11)}`)
    expect(widgetAccepts('datetime', '2026-12-20T13:05 Europe')).toBe(false)
    const { valueWidget } = await import('../src/engine/document')
    for (const text of ['2026-12-20T13:05', '2026-12-20T13:05:30', '2026-12-20T13:05:00.250', '2026-12-20T12:05:00Z', '2026-12-20T13:05:00+01:00']) expect(valueWidget(text), text).toBe('datetime')
    expect(valueWidget('2026-12-20')).toBe('date')
    expect(valueWidget('2026-12-20 13:05')).toBe('text')
    expect(valueWidget('2026-12-20T13:05 Europe')).toBe('text')
    const { cellWidget } = await import('../src/engine/document')
    expect(cellWidget('start', '2026-12-20T13:05:00+01:00', 'datetime')).toBe('datetime')
    expect(cellWidget('recorded', '2026-12-20T13:05:00+01:00', 'text')).toBe('text')
    expect(cellWidget('recorded', 12, 'text')).toBe('number')
    expect(cellWidget('recorded', '2026-12-20T13:05:00+01:00', 'text', 'datetime')).toBe('datetime')
  })
})

describe('earliest and latest', () => {
  it('keep a whole day a whole day', () => {
    expect(value('[date("2026-05-14T08:30"), date("2026-05-14")].earliest()')).toBe('2026-05-14')
    expect(value('[date("2026-05-14T08:30"), date("2026-05-14")].latest()')).toBe('2026-05-14T08:30:00')
    expect(value('[date("2026-05-14T00:00"), date("2026-05-14")].latest()')).toBe('2026-05-14T00:00:00')
    expect(value('["2026-01-02", date("2026-01-01T09:00"), 3].earliest()')).toBe('2026-01-01T09:00:00')
    expect(value('[1, "x"].earliest()')).toBeNull()
  })
})

describe('documented examples', () => {
  it.each([
    ['date(0)', '1970-01-01T01:00:00'],
    ['date("2026-05-14T08:30").date()', '2026-05-14'],
    ['date("2027-01-01").isoWeekYear()', 2026],
    ['today().isPast()', false],
    ['date("2026-05-14").format("d E e")', '4 4 3'],
    ['date("2026-12-24").addBusinessDays(1, ["2026-12-24", "2026-12-25"])', '2026-12-28'],
    ['date("2026-05-14") + "1d" + "1h"', '2026-05-15T01:00:00'],
  ])('%s = %s', (source, expected) => expect(value(source)).toBe(expected))
})
