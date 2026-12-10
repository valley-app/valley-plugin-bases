import { describe, expect, it } from 'vitest'
import {
  BooleanValue, DateValue, DurationValue, ErrorValue, ListValue, NULL, NullValue, NumberValue, ObjectValue, StringValue,
  evaluateValue, fromJS, type BaseRealm, type Scope, type Value,
} from '../src/engine/values'
import { summarizeValues } from '../src/engine/document'
import { SUMMARY_NAMES, summaryNamesFor } from '../src/summaries'
import en from '../locales/en.json'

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
})
