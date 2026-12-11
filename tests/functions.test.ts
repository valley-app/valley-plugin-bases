import { describe, expect, it } from 'vitest'
import {
  BooleanValue, DateValue, DurationValue, ErrorValue, ListValue, NULL, NullValue, NumberValue, ObjectValue, StringValue,
  evaluateValue, fromJS, functionCatalog, type BaseRealm, type Scope, type Value,
} from '../src/engine/values'
import { summarizeValues } from '../src/engine/document'
import { graphemeCount, truncate, words } from '../src/engine/library'
import { SUMMARY_NAMES, summaryNamesFor } from '../src/summaries'
import en from '../locales/en.json'
import de from '../locales/de.json'
import es from '../locales/es.json'
import fr from '../locales/fr.json'
import zhCN from '../locales/zh-CN.json'

const realm: BaseRealm = { resolve: () => null, backlinks: () => [] }
const TODAY = new Date(2026, 11, 10, 15, 30)
const scope = (bindings: Record<string, unknown> = {}): Scope => ({
  realm, today: TODAY, identifier: (name) => (Object.hasOwn(bindings, name) ? fromJS(bindings[name]) : NULL),
})

const plain = (value: Value): unknown => {
  if (value instanceof NullValue) return null
  if (value instanceof ListValue) return value.values().map(plain)
  if (value instanceof ObjectValue) return Object.fromEntries(value.keys().map((key) => [key, plain(value.get(key))]))
  if (value instanceof DateValue) return value.toString()
  if (value instanceof DurationValue) return { ms: value.getMilliseconds() }
  if (value instanceof NumberValue || value instanceof StringValue || value instanceof BooleanValue) return value.data
  return value.toString()
}

const run = (source: string, bindings?: Record<string, unknown>): Value => evaluateValue(source, scope(bindings))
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

describe('math functions', () => {
  it.each([
    ['(2).pow(10)', 1024],
    ['(2).pow(-1)', 0.5],
    ['(-2).pow(3)', -8],
    ['(9).pow(0.5)', 3],
    ['(16).sqrt()', 4],
    ['(0).sqrt()', 0],
    ['(-27).cbrt()', -3],
    ['(0).exp()', 1],
    ['(1).exp()', Math.E],
    ['(1).ln()', 0],
    ['e().ln()', 1],
    ['(1000).log10()', 3],
    ['(8).log(2)', 3],
    ['(0.001).log10()', -3],
    ['(0).sin()', 0],
    ['(0).cos()', 1],
    ['(pi() / 4).tan().round(10)', 1],
    ['(1).asin()', Math.PI / 2],
    ['(-1).acos()', Math.PI],
    ['(1).atan()', Math.PI / 4],
    ['atan2(1, 1)', Math.PI / 4],
    ['atan2(0, -1)', Math.PI],
    ['pi()', Math.PI],
    ['e()', Math.E],
    ['(15).clamp(0, 10)', 10],
    ['(-5).clamp(0, 10)', 0],
    ['(5).clamp(5, 5)', 5],
    ['(-3.5).sign()', -1],
    ['(0).sign()', 0],
    ['(-0).sign()', 0],
    ['(7).mod(3)', 1],
    ['(-7).mod(3)', 2],
    ['(7).mod(-3)', -2],
    ['(5.5).mod(2)', 1.5],
    ['(12).gcd(18)', 6],
    ['(-12).gcd(18)', 6],
    ['(0).gcd(0)', 0],
    ['(4).lcm(6)', 12],
    ['(0).lcm(6)', 0],
    ['gcd(12, 18, 27)', 3],
    ['gcd(7)', 7],
    ['lcm(2, 3, 4)', 12],
  ])('%s = %s', (source, expected) => expect(value(source)).toBeCloseTo(expected as number, 12))

  it.each([
    ['(2.675).round(2)', 2.68],
    ['(1.005).round(2)', 1.01],
    ['(7.456).round(2)', 7.46],
    ['(1234.5).round(-1)', 1230],
    ['(1250).round(-2)', 1300],
    ['(-1250).round(-2)', -1200],
    ['(5).round(-3)', 0],
    ['(-2.5).round()', -2],
    ['(0.1 + 0.2).round(10)', 0.3],
    ['(1.23e-7).round(9)', 1.23e-7],
    ['(1.5e300).round(2)', 1.5e300],
    ['(123.456).round(400)', 123.456],
    ['(123.456).round(-400)', 0],
    ['(123456).precision(2)', 120000],
    ['(0.000123456).precision(3)', 0.000123],
    ['(2.675).precision(3)', 2.68],
    ['(9.995).precision(3)', 10],
    ['(-9.995).toPrecision(2)', -10],
    ['(0).precision(3)', 0],
  ])('%s = %s exactly', (source, expected) => expect(value(source)).toBe(expected))

  it('rejects input outside the domain with a clear message', () => {
    expect(error('(-4).sqrt()')).toBe('Invalid argument in "sqrt": expected a number ≥ 0, given -4.')
    expect(error('(0).ln()')).toBe('Invalid argument in "ln": expected a number > 0, given 0.')
    expect(error('(-1).log10()')).toBe('Invalid argument in "log10": expected a number > 0, given -1.')
    expect(error('(8).log(1)')).toBe('Invalid argument in "log": expected a base > 0 other than 1, given 1.')
    expect(error('(8).log(-2)')).toBe('Invalid argument in "log": expected a base > 0 other than 1, given -2.')
    expect(error('(2).asin()')).toBe('Invalid argument in "asin": expected a number from -1 to 1, given 2.')
    expect(error('(-1.5).acos()')).toBe('Invalid argument in "acos": expected a number from -1 to 1, given -1.5.')
    expect(error('(0).pow(-1)')).toBe('Invalid argument in "pow": 0 cannot be raised to a negative power.')
    expect(error('(-8).pow(0.5)')).toBe('Invalid argument in "pow": expected an integer exponent for a negative base, given 0.5.')
    expect(error('(10).pow(400)')).toBe('Invalid argument in "pow": the result is too large to represent.')
    expect(error('(1000).exp()')).toBe('Invalid argument in "exp": the result is too large to represent.')
    expect(error('(7).mod(0)')).toBe('Invalid argument in "mod": expected a divisor other than 0, given 0.')
    expect(error('(2.5).gcd(5)')).toBe('Invalid argument in "gcd": expected integers within ±9007199254740991, given 2.5.')
    expect(error('gcd(4, 1e300)')).toBe('Invalid argument in "gcd": expected integers within ±9007199254740991, given 1e+300.')
    expect(error('lcm(9007199254740991, 2)')).toBe('Invalid argument in "lcm": the result is too large to represent exactly.')
    expect(error('(5).clamp(10, 0)')).toBe('Invalid argument in "clamp": min (10) must not be greater than max (0).')
    expect(error('(1.5).round(1.5)')).toBe('Invalid argument in "round": expected an integer number of digits, given 1.5.')
    expect(error('(5).precision(0)')).toBe('Invalid argument in "precision": expected an integer from 1 to 100, given 0.')
    expect(error('(1 / 0).sqrt()')).toBe('Invalid argument in "sqrt": expected a finite number, given ∞.')
    expect(error('(0 / 0).sin()')).toBe('Invalid argument in "sin": expected a finite number, given NaN.')
  })

  it('returns null for a null subject or argument and checks types and arity', () => {
    expect(value('nothing.sqrt()')).toBeNull()
    expect(value('(2).pow(nothing)')).toBeNull()
    expect(value('gcd(4, nothing)')).toBeNull()
    expect(value('(3.14159).round(nothing)')).toBe(3)
    expect(error('"4".sqrt()')).toBe('Cannot find function "sqrt" on type String')
    expect(error('(2).pow("3")')).toBe('Type error in "pow", parameter "exponent". Expected Number, given String.')
    expect(error('atan2(1)')).toBe('Cannot call function "atan2", not enough arguments.')
    expect(error('pi(1)')).toBe('Cannot call function "pi", too many arguments.')
    expect(error('gcd()')).toBe('Cannot call function "gcd", not enough arguments.')
  })

  it('keeps huge and tiny numbers finite and normalises negative zero', () => {
    expect(value('(1e308).sqrt()')).toBeCloseTo(1e154, -140)
    expect(value('(5e-324).sqrt()')).toBeGreaterThan(0)
    expect(Object.is(value('(-0.4).round()'), 0)).toBe(true)
    expect(Object.is(value('(-6).mod(3)'), 0)).toBe(true)
    expect(value('(1e-300).ln()')).toBeCloseTo(-690.7755, 3)
  })
})

describe('statistics on lists', () => {
  it.each([
    ['[3, 1, 2].sum()', 6],
    ['[3, 1, 2].mean()', 2],
    ['[3, 1, 4, 2].median()', 2.5],
    ['[3, 1, 2].min()', 1],
    ['[3, 1, 2].max()', 3],
    ['[2, 4, 4, 4, 5, 5, 7, 9].stddev()', 2],
    ['[2, 4, 4, 4, 5, 5, 7, 9].variance()', 4],
    ['[2, 4, 4, 4, 5, 5, 7, 9].sampleVariance()', 4.57142857142857],
    ['[2, 4, 4, 4, 5, 5, 7, 9].sampleStddev()', 2.13808993529939],
    ['[0.1, 0.2, 0.3].variance()', 0.00666666666666667],
    ['[5].variance()', 0],
    ['[1, 2, 3, 4].percentile(50)', 2.5],
    ['[1, 2, 3, 4].percentile(25)', 1.75],
    ['[1, 2, 3, 4].percentile(0)', 1],
    ['[1, 2, 3, 4].percentile(100)', 4],
    ['[4, 1, 3, 2].quantile(0.75)', 3.25],
    ['[0.1, 0.2].quantile(0.5)', 0.15],
    ['[7].percentile(90)', 7],
    ['[1, 5, 9].range()', 8],
    ['[0.3, 0.1].range()', 0.2],
    ['[2, 3, 4].product()', 24],
    ['[0.1, 3].product()', 0.3],
    ['[1, "a", 1, null, 2, "a", "a"].countDistinct()', 3],
    ['[1, 2, 3, 4].countWhere(value > 2)', 2],
    ['[1, 2, 3].countWhere(index == 0)', 1],
  ])('%s = %s', (source, expected) => expect(value(source)).toBe(expected))

  it('finds the most frequent value, ties going to the first one seen', () => {
    expect(value('[3, 1, 3, 2, 1].mode()')).toBe(3)
    expect(value('["b", "a", "a", "b"].mode()')).toBe('b')
    expect(value('["oak", null, null, "ash", "oak"].mode()')).toBe('oak')
    expect(value('[1, "1", "1"].mode()')).toBe('1')
    expect(value('[[1, 2], [1, 2], [3]].mode()')).toEqual([1, 2])
  })

  it('builds cumulative sums without floating noise, carrying the total over non-numbers', () => {
    expect(value('[1, 2, 3].cumsum()')).toEqual([1, 3, 6])
    expect(value('[0.1, 0.2, 0.3].cumsum()')).toEqual([0.1, 0.3, 0.6])
    expect(value('[1, null, "x", 2].cumsum()')).toEqual([1, 1, 1, 3])
    expect(value('[].cumsum()')).toEqual([])
  })

  it('measures the range of dates as a duration', () => {
    expect(value('[date("2026-01-01"), date("2026-01-11"), date("2026-01-05")].range()')).toEqual({ ms: 10 * 86_400_000 })
    expect(value('[2, date("2026-01-01"), 7].range()')).toBe(5)
  })

  it('returns null for empty lists and for lists without numbers', () => {
    for (const fn of ['mode()', 'range()', 'variance()', 'sampleVariance()', 'sampleStddev()', 'percentile(50)', 'quantile(0.5)', 'product()', 'min()', 'max()', 'sum()', 'median()', 'stddev()']) {
      expect(value(`[].${fn}`)).toBeNull()
    }
    for (const fn of ['range()', 'variance()', 'percentile(50)', 'product()']) expect(value(`["a", null].${fn}`)).toBeNull()
    expect(value('[4].sampleVariance()')).toBeNull()
    expect(value('[].countDistinct()')).toBe(0)
    expect(value('[].countWhere(value > 1)')).toBe(0)
    expect(value('nothing.variance()')).toBeNull()
    expect(value('[1, 2].percentile(nothing)')).toBeNull()
  })

  it('rejects out-of-range percentiles and wrong types', () => {
    expect(error('[1, 2].percentile(120)')).toBe('Invalid argument in "percentile": expected a number from 0 to 100, given 120.')
    expect(error('[1, 2].percentile(-1)')).toBe('Invalid argument in "percentile": expected a number from 0 to 100, given -1.')
    expect(error('[1, 2].quantile(1.5)')).toBe('Invalid argument in "quantile": expected a number from 0 to 1, given 1.5.')
    expect(error('[1, 2].quantile(0 / 0)')).toBe('Invalid argument in "quantile": expected a number from 0 to 1, given NaN.')
    expect(error('[1, 2].percentile("50")')).toBe('Type error in "percentile", parameter "percentile". Expected Number, given String.')
    expect(error('[1, 2].countWhere()')).toBe('Cannot call function "countWhere", not enough arguments.')
    expect(error('(5).variance()')).toBe('Cannot find function "variance" on type Number')
    expect(error('[1e200, 1e200].product()')).toBe('Invalid argument in "product": the result is too large to represent.')
  })

  it('treats an erroring countWhere condition as false, like filter', () => {
    expect(value('[1, "a", 3].countWhere(value.sqrt() > 1)')).toBe(1)
  })

  it('handles large lists without exhausting the stack', () => {
    const many = Array.from({ length: 200_000 }, (_, index) => index)
    expect(value('items.max()', { items: many })).toBe(199_999)
    expect(value('items.min()', { items: many })).toBe(0)
    expect(value('items.range()', { items: many })).toBe(199_999)
    expect(value('items.percentile(50)', { items: many })).toBe(99_999.5)
  })
})

describe('column summaries', () => {
  it('offers the new summaries per column type, each with a locale name', () => {
    expect(summaryNamesFor([null, 3, 4])).toEqual(['Average', 'Min', 'Max', 'Sum', 'Range', 'Median', 'Stddev', 'Variance', 'P25', 'P75', 'P90', 'Empty', 'Filled', 'Unique', 'CountDistinct', 'Mode'])
    expect(summaryNamesFor(['a'])).toEqual(['Empty', 'Filled', 'Unique', 'CountDistinct', 'Mode'])
    expect(summaryNamesFor([true])).toEqual(['Checked', 'Unchecked', 'Empty', 'Filled', 'Unique', 'CountDistinct', 'Mode'])
    for (const key of Object.values(SUMMARY_NAMES)) expect(en).toHaveProperty(`bases.${key}`)
  })

  it('computes the new summaries', () => {
    expect(summarizeValues([2, 4, 4, 4, 5, 5, 7, 9], 'Variance')).toBe(4)
    expect(summarizeValues([1, 2, 3, 4, 5], 'P25')).toBe(2)
    expect(summarizeValues([1, 2, 3, 4, 5], 'P75')).toBe(4)
    expect(summarizeValues([1, 2, 3, 4, 5], 'P90')).toBe(4.6)
    expect(summarizeValues(['oak', 'ash', 'oak', null, ''], 'Mode')).toBe('oak')
    expect(summarizeValues(['oak', 'ash', 'oak', null, ''], 'CountDistinct')).toBe(2)
    expect(summarizeValues([null, null], 'Mode')).toBeNull()
    expect(summarizeValues([1, 1.5, 1], 'Mode')).toBe(1)
    expect(summarizeValues([0.1, 0.2, 0.3], 'Variance')).toBe(0.01)
  })

  it('averages only the numbers of a mixed column and keeps huge values finite', () => {
    const mixed = [5, '7', 'abc', true, '2026-01-01', [1, 2], null, null, 1e308, -3.5]
    expect(summarizeValues(mixed, 'Average')).toBe((5 + 1e308 - 3.5) / 3)
    expect(summarizeValues([1, null, 3, 'x'], 'Average')).toBe(2)
    expect(summarizeValues(mixed, 'Sum')).toBe(1e308)
    expect(summarizeValues(mixed, 'Median')).toBe(5)
    expect((summarizeValues(mixed, 'Stddev') as number) / 1e308).toBeCloseTo(Math.sqrt(2 / 9), 12)
    expect(Number.isFinite(summarizeValues(mixed, 'Stddev'))).toBe(true)
    expect(summarizeValues([1e308, 1e308], 'Average')).toBe(1e308)
    expect(summarizeValues([1e308, -1e308], 'Stddev')).toBe(1e308)
    expect(summarizeValues([1e200, -1e200], 'Variance')).toEqual({ __baseValue: 'number', value: 'Infinity', text: '∞' })
    expect((value('[1e308, -1e308].sampleStddev()') as number) / 1e308).toBeCloseTo(Math.SQRT2, 12)
    expect(summarizeValues([2, 4, 4, 4, 5, 5, 7, 9], 'Stddev')).toBe(2)
  })
})

describe('list functions', () => {
  it('sorts by an expression, stable, with empty keys last in both directions', () => {
    const rows = [{ n: 'oak', h: 3 }, { n: 'ash', h: null }, { n: 'elm', h: 1 }, { n: 'yew', h: 3 }, { n: 'fir' }]
    expect(value('rows.sortBy(value.h).map(value.n)', { rows })).toEqual(['elm', 'oak', 'yew', 'ash', 'fir'])
    expect(value('rows.sortBy(value.h, "desc").map(value.n)', { rows })).toEqual(['oak', 'yew', 'elm', 'ash', 'fir'])
    expect(value('rows.sortBy(value.n, "DESC").map(value.n)', { rows })).toEqual(['yew', 'oak', 'fir', 'elm', 'ash'])
    expect(value('["b", "a", "c"].sortBy(index * -1)')).toEqual(['c', 'a', 'b'])
    expect(value('[3, 1, 2].sortBy(value, nothing)')).toEqual([1, 2, 3])
    expect(value('[date("2026-03-01"), date("2025-01-01")].sortBy(value)')).toEqual(['2025-01-01', '2026-03-01'])
    expect(value('[].sortBy(value)')).toEqual([])
    expect(value('nothing.sortBy(value)')).toBeNull()
  })

  it('reports sortBy misuse', () => {
    expect(error('[1].sortBy()')).toBe('Cannot call function "sortBy", not enough arguments.')
    expect(error('[1].sortBy(value, "asc", 1)')).toBe('Cannot call function "sortBy", too many arguments.')
    expect(error('[1].sortBy(value, "up")')).toBe('Invalid argument in "sortBy": expected "asc" or "desc", given "up".')
    expect(error('[1].sortBy(value, 1)')).toBe('Type error in "sortBy", parameter "direction". Expected String, given Number.')
    expect(error('[1, 2].sortBy(value.sqrt2())')).toBe('Cannot find function "sqrt2" on type Number')
  })

  it('sorts with an optional direction', () => {
    expect(value('[3, 1, 2].sort()')).toEqual([1, 2, 3])
    expect(value('[3, 1, 2].sort("desc")')).toEqual([3, 2, 1])
    expect(value('["b", "A", "c"].sort("descending")')).toEqual(['c', 'b', 'A'])
    expect(error('[3, 1].sort("sideways")')).toBe('Invalid argument in "sort": expected "asc" or "desc", given "sideways".')
  })

  it('flattens to an optional depth without recursion', () => {
    expect(value('[1, [2, [3, [4]]]].flat()')).toEqual([1, 2, 3, 4])
    expect(value('[1, [2, [3, [4]]]].flat(1)')).toEqual([1, 2, [3, [4]]])
    expect(value('[1, [2, [3, [4]]]].flat(2)')).toEqual([1, 2, 3, [4]])
    expect(value('[1, [2]].flat(0)')).toEqual([1, [2]])
    expect(value('[[], [[]]].flat()')).toEqual([])
    expect(error('[1].flat(-1)')).toBe('Invalid argument in "flat": expected a whole number of levels ≥ 0, given -1.')
    expect(error('[1].flat(1.5)')).toBe('Invalid argument in "flat": expected a whole number of levels ≥ 0, given 1.5.')
    let deep: unknown = [1]
    for (let i = 0; i < 50_000; i++) deep = [deep]
    expect(value('deep.flat()', { deep })).toEqual([1])
    expect(error('range(0, 30).reduce([acc, acc], [1]).flat()')).toBe('Invalid argument in "flat": the flattened list has more than 100000 items.')
  })

  it('zips, chunks, compacts and looks up items', () => {
    expect(value('[1, 2, 3].zip(["a", "b"])')).toEqual([[1, 'a'], [2, 'b']])
    expect(value('[].zip([1])')).toEqual([])
    expect(value('[1, 2, 3, 4, 5].chunk(2)')).toEqual([[1, 2], [3, 4], [5]])
    expect(value('[].chunk(3)')).toEqual([])
    expect(value('[1, null, "", [], {}, 0, false, "x"].compact()')).toEqual([1, 0, false, 'x'])
    expect(value('[4, 5, 6].first()')).toBe(4)
    expect(value('[4, 5, 6].last()')).toBe(6)
    expect(value('[].first()')).toBeNull()
    expect(value('[].last()')).toBeNull()
    expect(value('[4, null, 6].count()')).toBe(3)
    expect(value('[].count()')).toBe(0)
    expect(value('["a", "b", "a"].indexOf("a")')).toBe(0)
    expect(value('[1, 2].indexOf("2")')).toBe(1)
    expect(value('[1, 2].indexOf(5)')).toBe(-1)
    expect(value('[1, 2].indexOf(nothing)')).toBe(-1)
    expect(value('[1, nothing].indexOf(nothing)')).toBe(1)
    expect(error('[1, 2].chunk(0)')).toBe('Invalid argument in "chunk": expected a whole number ≥ 1, given 0.')
    expect(error('[1, 2].zip(3)')).toBe('Type error in "zip", parameter "other". Expected List, given Number.')
  })

  it('builds number ranges with an exclusive end and a capped size', () => {
    expect(value('range(0, 5)')).toEqual([0, 1, 2, 3, 4])
    expect(value('range(5, 0)')).toEqual([5, 4, 3, 2, 1])
    expect(value('range(0, 10, 3)')).toEqual([0, 3, 6, 9])
    expect(value('range(10, 0, -4)')).toEqual([10, 6, 2])
    expect(value('range(0, 1, 0.1)')).toEqual([0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9])
    expect(value('range(0, 0.9, 0.3)')).toEqual([0, 0.3, 0.6])
    expect(value('range(3, 3)')).toEqual([])
    expect(value('range(0, 5, -1)')).toEqual([])
    expect((value('range(0, 100000)') as number[]).length).toBe(100_000)
    expect(error('range(0, 100001)')).toBe('Invalid argument in "range": the range has 100001 items, more than the limit of 100000.')
    expect(error('range(0, 1e300)')).toMatch(/^Invalid argument in "range": the range has .* items, more than the limit of 100000\.$/)
    expect(error('range(0, 5, 0)')).toBe('Invalid argument in "range": expected a step other than 0, given 0.')
    expect(error('range(0, 1 / 0)')).toBe('Invalid argument in "range": expected a finite number, given ∞.')
    expect(value('range(nothing, 3)')).toBeNull()
  })
})

describe('method lookup', () => {
  it('resolves methods and globals in any letter case, again and again, per value type', () => {
    for (let round = 0; round < 3; round++) {
      expect(value('[3, 1, 2].SORT()')).toEqual([1, 2, 3])
      expect(value('[3, 1, 2].Sort()')).toEqual([1, 2, 3])
      expect(value('"abc".reverse()')).toBe('cba')
      expect(value('[1, 2].reverse()')).toEqual([2, 1])
      expect(value('[1, 2, 3].FILTER(value > 1)')).toEqual([2, 3])
      expect(value('[1, 2, 3].Map(value * index)')).toEqual([0, 2, 6])
      expect(value('MAX(1, 2) + max(1, 2)')).toBe(4)
      expect(value('"x".isType("string") && [1].isType("list") && !"x".isType("list")')).toBe(true)
    }
  })

  it('keeps the error for a missing method on every evaluation', () => {
    for (let round = 0; round < 3; round++) {
      expect(error('"x".frobnicate()')).toBe('Cannot find function "frobnicate" on type String')
      expect(error('[1].Frobnicate()')).toBe('Cannot find function "Frobnicate" on type List')
      expect(error('IF(true, 1, 2)')).toBe('Cannot find function "IF"')
    }
    expect(value('null.frobnicate()')).toBe(null)
  })
})

describe('string functions', () => {
  it('pads to a length in characters, never splitting a character', () => {
    expect(value('"7".padStart(3, "0")')).toBe('007')
    expect(value('"7".padEnd(3)')).toBe('7  ')
    expect(value('"ab".padStart(7, "xy")')).toBe('xyxyxab')
    expect(value('"long".padStart(2, "0")')).toBe('long')
    expect(value('"a".padStart(4, "")')).toBe('a')
    expect(value('"a".padStart(3, "😀")')).toBe('😀😀a')
    expect(value('"👍🏽".padEnd(3, "-")')).toBe('👍🏽--')
    expect(value('"x".padStart(nothing)')).toBeNull()
    expect(value('nothing.padStart(3)')).toBeNull()
    expect((value('"".padEnd(10000, "ab")') as string).length).toBe(10_000)
    expect(error('"a".padStart(10001)')).toBe('Invalid argument in "padStart": expected a whole number from 0 to 10000, given 10001.')
    expect(error('"a".padEnd(-1)')).toBe('Invalid argument in "padEnd": expected a whole number from 0 to 10000, given -1.')
    expect(error('"a".padEnd(2.5)')).toBe('Invalid argument in "padEnd": expected a whole number from 0 to 10000, given 2.5.')
    expect(error('"a".padEnd(3, 0)')).toBe('Type error in "padEnd", parameter "fill". Expected String, given Number.')
  })

  it('keeps title() and adds titleCase() for hyphens and repeated spaces', () => {
    expect(value('"jean-luc  PICARD".title()')).toBe('Jean-luc  Picard')
    expect(value('"jean-luc  PICARD".titleCase()')).toBe('Jean-Luc  Picard')
    expect(value('"élan vital–über".titleCase()')).toBe('Élan Vital–Über')
    expect(value('"  leading\\ttab".titleCase()')).toBe('  Leading\tTab')
    expect(value('"".titleCase()')).toBe('')
  })

  it('slugifies with diacritics removed and other scripts kept', () => {
    expect(value('"Grüße Welt".slugify()')).toBe('grusse-welt')
    expect(value('"STRASSE ẞ".slugify()')).toBe('strasse-ss')
    expect(value('"  Crème brûlée — 2 Personen!  ".slugify()')).toBe('creme-brulee-2-personen')
    expect(value('"Ærøskøbing Łódź".slugify()')).toBe('aeroskobing-lodz')
    expect(value('"東京 タワー".slugify()')).toBe('東京-タワー')
    expect(value('"ガイド".slugify()')).toBe('ガイド')
    expect(value('"Привет мир".slugify()')).toBe('привет-мир')
    expect(value('"नमस्ते दुनिया".slugify()')).toBe('नमस्ते-दुनिया')
    expect(value('"ﬁle①".slugify()')).toBe('file1')
    expect(value('"!!!".slugify()')).toBe('')
  })

  it('splits words with Unicode segmentation', () => {
    expect(value('"Hello, world! It\'s 2026.".words()')).toEqual(['Hello', 'world', 'It\'s', '2026'])
    expect(value('"Grüße — Welt".words()')).toEqual(['Grüße', 'Welt'])
    expect(value('"   ".words()')).toEqual([])
    expect(value('"".words()')).toEqual([])
  })

  it('truncates by characters with a default ellipsis', () => {
    expect(value('"Hello world".truncate(5)')).toBe('Hell…')
    expect(value('"Hello world".truncate(8, "...")')).toBe('Hello...')
    expect(value('"Hello".truncate(5)')).toBe('Hello')
    expect(value('"Hello".truncate(10)')).toBe('Hello')
    expect(value('"Hello".truncate(2, "...")')).toBe('He')
    expect(value('"Hello".truncate(0)')).toBe('')
    expect(value('"Hello".truncate(3, "")')).toBe('Hel')
    expect(value('"😀😀😀😀".truncate(3)')).toBe('😀😀…')
    expect(value('"👨‍👩‍👧👨‍👩‍👧👨‍👩‍👧".truncate(2)')).toBe('👨‍👩‍👧…')
    expect(value('"ééé".truncate(2)')).toBe('é…')
    expect(error('"Hello".truncate(-2)')).toBe('Invalid argument in "truncate": expected a whole number from 0 to 10000, given -2.')
    expect(value('"Hello".truncate(nothing)')).toBeNull()
  })
})

describe('text segmentation without Intl.Segmenter', () => {
  it('falls back to code points and a Unicode word pattern', () => {
    expect(words('Hello, world! It’s 2026.', null)).toEqual(['Hello', 'world', 'It’s', '2026'])
    expect(words('Grüße — Welt', null)).toEqual(['Grüße', 'Welt'])
    expect(graphemeCount('a😀b', null)).toBe(3)
    expect(truncate('😀😀😀😀', 3, '…', null)).toBe('😀😀…')
    expect(truncate('a😀', 1, '', null)).toBe('a')
  })
})

describe('date functions', () => {
  it('counts and adds business days, Monday to Friday', () => {
    expect(value('date("2026-12-10").businessDaysUntil(date("2026-12-14"))')).toBe(2)
    expect(value('date("2026-12-14").businessDaysUntil(date("2026-12-10"))')).toBe(-2)
    expect(value('date("2026-12-10").businessDaysUntil(date("2026-12-10"))')).toBe(0)
    expect(value('date("2026-12-10").businessDaysUntil(date("2026-12-17"))')).toBe(5)
    expect(value('date("2026-12-12").businessDaysUntil(date("2026-12-13"))')).toBe(0)
    expect(value('date("2026-01-01").businessDaysUntil(date("2027-01-01"))')).toBe(261)
    expect(value('date("1950-01-02").businessDaysUntil(date("1950-01-09"))')).toBe(5)
    expect(value('date("2026-12-10T23:00").businessDaysUntil(date("2026-12-11T01:00"))')).toBe(1)
    expect(value('date("2026-12-10").addBusinessDays(1)')).toBe('2026-12-11')
    expect(value('date("2026-12-10").addBusinessDays(2)')).toBe('2026-12-14')
    expect(value('date("2026-12-10").addBusinessDays(5)')).toBe('2026-12-17')
    expect(value('date("2026-12-10").addBusinessDays(-4)')).toBe('2026-12-04')
    expect(value('date("2026-12-12").addBusinessDays(1)')).toBe('2026-12-14')
    expect(value('date("2026-12-13").addBusinessDays(-1)')).toBe('2026-12-11')
    expect(value('date("2026-12-12").addBusinessDays(0)')).toBe('2026-12-12')
    expect(value('date("2026-12-10T09:30").addBusinessDays(3)')).toBe('2026-12-15T09:30:00')
    expect(value('date("2026-12-10").addBusinessDays(261)')).toBe('2027-12-10')
    expect(error('date("2026-12-10").addBusinessDays(1.5)')).toBe('Invalid argument in "addBusinessDays": expected an integer, given 1.5.')
    expect(error('date("2026-12-10").addBusinessDays(1e9)')).toBe('Invalid argument in "addBusinessDays": expected a whole number from -1000000 to 1000000, given 1000000000.')
    expect(value('date("2026-12-10").businessDaysUntil(nothing)')).toBeNull()
    expect(error('date("2026-12-10").businessDaysUntil("2026-12-14")')).toBe('Type error in "businessDaysUntil", parameter "date". Expected Date, given String.')
  })

  it('numbers weeks by ISO 8601', () => {
    expect(value('date("2026-01-01").weekOfYear()')).toBe(1)
    expect(value('date("2026-12-10").weekOfYear()')).toBe(50)
    expect(value('date("2027-01-01").weekOfYear()')).toBe(53)
    expect(value('date("2027-01-01").isoWeekYear()')).toBe(2026)
    expect(value('date("2024-12-30").weekOfYear()')).toBe(1)
    expect(value('date("2024-12-30").isoWeekYear()')).toBe(2025)
    expect(value('date("2021-01-03").weekOfYear()')).toBe(53)
    expect(value('date("2021-01-03").isoWeekYear()')).toBe(2020)
    expect(value('date("2021-01-04").weekOfYear()')).toBe(1)
    expect(value('nothing.weekOfYear()')).toBeNull()
  })

  it('computes age from the scope\'s today', () => {
    expect(value('date("2000-12-11").age()')).toBe(25)
    expect(value('date("2000-12-10").age()')).toBe(26)
    expect(value('date("2026-12-10").age()')).toBe(0)
    expect(value('date("2030-01-01").age()')).toBe(-3)
    expect(value('date("2000-02-29").age()')).toBe(26)
  })

  it('measures signed whole calendar units', () => {
    expect(value('date("2026-03-31").diff(date("2026-01-31"), "months")')).toBe(2)
    expect(value('date("2026-02-28").diff(date("2026-01-31"), "months")')).toBe(1)
    expect(value('date("2026-02-27").diff(date("2026-01-31"), "months")')).toBe(0)
    expect(value('date("2026-01-01").diff(date("2026-03-15"), "months")')).toBe(-2)
    expect(value('date("2026-12-09").diff(date("2000-12-10"), "years")')).toBe(25)
    expect(value('date("2000-12-10").diff(date("2026-12-09"), "Years")')).toBe(-25)
    expect(value('date("2026-03-30").diff(date("2026-03-28"), "days")')).toBe(2)
    expect(value('date("2026-11-02").diff(date("2026-10-24"), "days")')).toBe(9)
    expect(value('date("2026-03-30").diff(date("2026-03-28"))')).toBe(2)
    expect(value('date("2026-01-16").diff(date("2026-01-01"), "week")')).toBe(2)
    expect(value('date("2026-01-01T08:00").diff(date("2026-01-02T09:00"), "days")')).toBe(-1)
    expect(value('date("2026-01-01T10:00").diff(date("2026-01-02T09:00"), "days")')).toBe(0)
    expect(value('date("2026-01-01T12:00").diff(date("2026-01-01T09:30"), "hours")')).toBe(2)
    expect(value('date("2026-01-01T12:00").diff(date("2026-01-01T09:30"), "minutes")')).toBe(150)
    expect(value('date("2026-01-01T09:30").diff(date("2026-01-01T12:00"), "seconds")')).toBe(-9000)
    expect(error('date("2026-01-01").diff(date("2025-01-01"), "fortnights")')).toBe('Invalid argument in "diff": expected one of years, months, weeks, days, hours, minutes, seconds, given "fortnights".')
    expect(value('date("2026-01-01").diff(nothing, "days")')).toBeNull()
  })

  it('moves to the start or end of a calendar period, keeping date-only values date-only', () => {
    expect(value('date("2026-12-10").startOf("month")')).toBe('2026-12-01')
    expect(value('date("2026-12-10").startOf("week")')).toBe('2026-12-07')
    expect(value('date("2026-12-07").startOf("week")')).toBe('2026-12-07')
    expect(value('date("2026-12-13").startOf("week")')).toBe('2026-12-07')
    expect(value('date("2026-12-10").startOf("quarter")')).toBe('2026-10-01')
    expect(value('date("2026-12-10").startOf("YEAR")')).toBe('2026-01-01')
    expect(value('date("2026-12-10T15:45:12").startOf("hour")')).toBe('2026-12-10T15:00:00')
    expect(value('date("2026-12-10T15:45:12").startOf("days")')).toBe('2026-12-10T00:00:00')
    expect(value('date("2026-12-10").endOf("month")')).toBe('2026-12-31')
    expect(value('date("2028-02-10").endOf("month")')).toBe('2028-02-29')
    expect(value('date("2026-12-10").endOf("week")')).toBe('2026-12-13')
    expect(value('date("2026-12-10T15:45:12").endOf("day")')).toBe('2026-12-10T23:59:59')
    expect(value('date("2026-12-10T15:45:12").endOf("year")')).toBe('2026-12-31T23:59:59')
    expect(value('date("2026-12-10").endOf("hour")')).toBe('2026-12-10T00:59:59')
    expect(value('date("2026-12-10T15:45:12").endOf("minute")')).toBe('2026-12-10T15:45:59')
    expect(error('date("2026-12-10").startOf("decade")')).toBe('Invalid argument in "startOf": expected one of year, quarter, month, week, day, hour, minute, second, given "decade".')
    expect(value('date("2026-12-10").endOf(nothing)')).toBeNull()
  })

  it('keeps the existing duration arithmetic', () => {
    expect(value('date("2026-12-10") + "1d"')).toBe('2026-12-11')
    expect(value('(date("2026-12-10") - date("2026-12-01")).days')).toBe(9)
  })
})

describe('number formatting', () => {
  const shown = (source: string): string => String(value(source)).replace(/[  ]/g, ' ').replace(/’/g, "'")

  it('formats currencies with an English default locale', () => {
    expect(shown('(1234.5).currency("CHF")')).toBe('CHF 1,234.50')
    expect(shown('(1234.5).currency("chf", "de-CH")')).toBe("CHF 1'234.50")
    expect(shown('(1234.5).currency("EUR", "de")')).toBe('1.234,50 €')
    expect(shown('(-3).currency("EUR")')).toBe('-€3.00')
    expect(shown('(1234.5).currency("JPY")')).toBe('¥1,235')
    expect(value('(1).currency(nothing)')).toBeNull()
    expect(value('nothing.currency("EUR")')).toBeNull()
    expect(error('(1).currency("EURO")')).toBe('Invalid argument in "currency": expected a three-letter currency code such as "CHF", given "EURO".')
    expect(error('(1).currency("EUR", "en_US")')).toBe('Invalid argument in "currency": expected a locale such as "en" or "de-CH", given "en_US".')
    expect(error('(1).currency(5)')).toBe('Type error in "currency", parameter "code". Expected String, given Number.')
  })

  it('formats percentages', () => {
    expect(shown('(0.256).percent()')).toBe('25.6%')
    expect(shown('(0.07).percent(1)')).toBe('7.0%')
    expect(shown('(0.12345).percent(0)')).toBe('12%')
    expect(shown('(12.345).percent()')).toBe('1,234.5%')
    expect(shown('(0.1 + 0.2).percent()')).toBe('30%')
    expect(error('(0.5).percent(-1)')).toBe('Invalid argument in "percent": expected a whole number of digits from 0 to 20, given -1.')
    expect(error('(0.5).percent(21)')).toBe('Invalid argument in "percent": expected a whole number of digits from 0 to 20, given 21.')
  })

  it('formats measurement units', () => {
    expect(shown('(12.5).unit("kilometer")')).toBe('12.5 km')
    expect(shown('(21.5).unit("celsius", "de")')).toBe('21,5 °C')
    expect(shown('(80).unit("kilometer-per-hour")')).toBe('80 km/h')
    expect(error('(1).unit("furlong")')).toBe('Invalid argument in "unit": expected a unit such as "kilometer", "celsius" or "kilometer-per-hour", given "furlong".')
  })

  it('groups digits by locale', () => {
    expect(shown('(1234567.891).format()')).toBe('1,234,567.891')
    expect(shown('(1234567.891).format("de-CH")')).toBe("1'234'567.891")
    expect(shown('(1234567.891).format("fr")')).toBe('1 234 567,891')
    expect(shown('(-0.5).format()')).toBe('-0.5')
    expect(shown('(1e21).format()')).toBe('1,000,000,000,000,000,000,000')
    expect(error('(1).format("!!")')).toBe('Invalid argument in "format": expected a locale such as "en" or "de-CH", given "!!".')
  })
})

describe('function descriptions', () => {
  const catalogs: Record<string, Record<string, string>> = { en, de, es, fr, 'zh-CN': zhCN }

  it.each(Object.keys(catalogs))('describes every function in %s', (language) => {
    const missing = functionCatalog()
      .map((entry) => `bases.fn.${(entry.receiver ?? 'global').toLowerCase()}.${entry.name.toLowerCase()}`)
      .filter((key) => !catalogs[language][key]?.trim())
    expect(missing).toEqual([])
  })

  it('keeps German umlauts and every description on one line', () => {
    expect(de['bases.fn.list.max']).toBe('Die größte Zahl der Liste oder die längste Dauer.')
    for (const catalog of Object.values(catalogs)) {
      for (const [key, text] of Object.entries(catalog)) if (key.startsWith('bases.fn.')) expect(text).not.toMatch(/[\n\uFFFD]/)
    }
  })
})
