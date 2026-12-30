import { beforeAll, describe, expect, it } from 'vitest'
import { createMockValleyApi } from './harness'
import { register } from '../src/index'
import type { IndexEntry } from '@valley/plugin-sdk/types'
import { evaluateBase, rawCellText, serializeValue } from '../src/engine/document'
import { DateValue } from '../src/engine/values'
import type { BaseCell } from '../src/engine/types'
import { formulaProblem } from '../src/FormulaInput'
import { displayDate, formatDate, parseLocalDate } from '../src/cells'
import { parseMoment } from '../src/calendarLayout'

const note = (relPath: string, frontmatter: Record<string, unknown>): IndexEntry => ({
  relPath, title: relPath.replace(/^.*\//, '').replace(/\.md$/, ''), kind: 'note', aliases: [], frontmatter,
  mtimeMs: 1, ctimeMs: 1, size: 1, links: [], linkPaths: [], embedPaths: [], tags: [],
}) as IndexEntry

const ENTRIES = [note('Limits/Probe.md', { text: `${'a'.repeat(40)}!`, n: 2, d1: '0001-01-01', dm13: '2026-13-01' })]

const cells = (formulas: Record<string, string>): Record<string, BaseCell> => {
  const lines = Object.entries(formulas).map(([key, value]) => `  ${key}: ${JSON.stringify(value)}`).join('\n')
  const base = `filters: file.name == "Probe"\nformulas:\n${lines}\nviews:\n  - type: table\n    name: Limits\n    order: [file.name, ${Object.keys(formulas).map((key) => `formula.${key}`).join(', ')}]\n`
  const row = evaluateBase(base, 'Limits/Limits.base', ENTRIES).views[0].rows[0]
  return Object.fromEntries(Object.keys(formulas).map((key) => [key, row.cells[`formula.${key}`]]))
}

const message = (cell: BaseCell): string => (cell && typeof cell === 'object' && cell.__baseValue === 'error' ? cell.message : '')
const numberText = (cell: BaseCell): string => (cell && typeof cell === 'object' && cell.__baseValue === 'number' ? cell.text : String(cell))

describe('formula engine limits', () => {
  beforeAll(() => { register(createMockValleyApi({ manifest: { id: 'valley.bases' } }).api) })

  it('adds up a chain of twenty thousand terms without running out of stack', () => {
    const { sum, product, mixed } = cells({
      sum: Array.from({ length: 20000 }, () => '1').join(' + '),
      product: Array.from({ length: 5000 }, () => 'n').join(' * ').replace(/^n/, '1') + ' / 1',
      mixed: Array.from({ length: 10000 }, (_, i) => (i % 2 ? '2' : '1')).join(' - ') ,
    })
    expect(numberText(sum)).toBe('20000')
    expect(numberText(product)).not.toBe('')
    expect(message(product)).toBe('')
    expect(numberText(mixed)).toBe(String(1 - 2 * 5000 - 4999))
  })

  it('keeps short-circuit evaluation in long and/or chains', () => {
    const { and, or } = cells({ and: ['false', ...Array.from({ length: 3000 }, () => 'frobnicate(1)')].join(' && '), or: ['true', ...Array.from({ length: 3000 }, () => 'frobnicate(1)')].join(' || ') })
    expect(and).toBe(false)
    expect(or).toBe(true)
  })

  it('reports nesting beyond the limit instead of a blank cell or a crash', () => {
    const deep = `${'('.repeat(5000)}1${')'.repeat(5000)}`
    const negated = `${'-'.repeat(5000)}1`
    const { fine } = cells({ fine: `${'('.repeat(50)}n + 1${')'.repeat(50)}` })
    expect(numberText(fine)).toBe('3')
    expect(formulaProblem(deep)).not.toBeNull()
    expect(formulaProblem(negated)).not.toBeNull()
    expect(() => cells({ deep, negated })).not.toThrow()
  })

  it('evaluates hundreds of nested ifs and parentheses, and a thousand nested ifs, without a nesting error', () => {
    const nestIf = (n: number): string => { let s = '"deep"'; for (let i = n; i >= 1; i--) s = `if(n > ${-i}, ${s}, "n${i}")`; return s }
    const parens = (n: number): string => `${'('.repeat(n)}1${')'.repeat(n)}`
    const started = performance.now()
    const result = cells({ if200: nestIf(200), paren500: parens(500), if1000: nestIf(1000), paren1400: parens(1400), negated: `${'-'.repeat(1400)}1`, list: `${'['.repeat(1000)}1${']'.repeat(1000)}.flat().length` })
    expect(performance.now() - started).toBeLessThan(5000)
    expect(result).toEqual({ if200: 'deep', paren500: 1, if1000: 'deep', paren1400: 1, negated: 1, list: 1 })
    expect(formulaProblem(nestIf(1000))).toBeNull()
  })

  it('reads and evaluates deep brackets and signs with almost no stack left', async () => {
    const { evaluateValue, NULL } = await import('../src/engine/values')
    const scope = { realm: { resolve: () => null, backlinks: () => [] }, today: new Date(2026, 0, 1), identifier: () => NULL }
    const sources = [`${'('.repeat(1400)}1${')'.repeat(1400)}`, `${'-'.repeat(1400)}1`, `${'(-'.repeat(700)}1${')'.repeat(700)}`, `(((2 + 3) * -(4)) - +(1)) + if(!(!(true)), 0, 1)`]
    const near = <T,>(depth: number, run: () => T): T => (depth <= 0 ? run() : near(depth - 1, run))
    const fits = (depth: number): boolean => { try { near(depth, () => 0); return true } catch { return false } }
    let low = 0, high = 1 << 22
    while (high - low > 1) { const mid = (low + high) >> 1; if (fits(mid)) low = mid; else high = mid }
    // A thousand small frames short of this worker's limit: far less than one frame per bracket.
    expect(near(low - 1000, () => sources.map((source) => evaluateValue(source, scope).toString()))).toEqual(['1', '1', '1', '-21'])
  })

  it('reports absurd nesting as a clear error without a crash', () => {
    const formulas = { parens: `${'('.repeat(100000)}1${')'.repeat(100000)}`, negated: `${'-'.repeat(100000)}1`, calls: `${'abs('.repeat(100000)}1${')'.repeat(100000)}`, list: `${'['.repeat(100000)}1${']'.repeat(100000)}` }
    const result = cells(formulas)
    for (const key of Object.keys(formulas) as Array<keyof typeof formulas>) {
      expect(message(result[key])).toBe('Expression is nested too deeply')
      expect(formulaProblem(formulas[key])).toBe('Expression is nested too deeply')
    }
  })

  it('names the circular reference when a formula refers to itself or through another formula', () => {
    const { self, a, b, user } = cells({ self: 'formula.self + 1', a: 'formula.b * 2', b: 'formula.a + 1', user: 'formula.self * 3' })
    expect(message(self)).toBe('Circular reference in formula "self"')
    expect(message(a)).toMatch(/^Circular reference in formula "(a|b)"$/)
    expect(message(b)).toMatch(/^Circular reference in formula "(a|b)"$/)
    expect(message(user)).toBe('Circular reference in formula "self"')
  })

  it('evaluates a formula once per row however often other formulas use it', () => {
    const { same, sum } = cells({ r: 'random()', same: 'formula.r == formula.R', sum: 'formula.r + formula.r == 2 * formula.r' })
    expect(same).toBe(true)
    expect(sum).toBe(true)
  })

  it('passes the failure of a formula on to every formula that uses it', () => {
    const { broken, uses, chained } = cells({ broken: 'frobnicate(1)', uses: 'formula.broken + 1', chained: 'formula.uses.toString()' })
    expect(message(broken)).toBe('Cannot find function "frobnicate"')
    expect(message(uses)).toBe('Cannot find function "frobnicate"')
    expect(message(chained)).toBe('Cannot find function "frobnicate"')
  })

  it('shows an invalid regular expression as an error, in the cell and in the formula editor', () => {
    const { bad, good } = cells({ bad: '/(unclosed/.matches(text)', good: '/^a+!$/.matches(text)' })
    expect(message(bad)).toMatch(/Invalid regular expression/)
    expect(good).toBe(true)
    expect(formulaProblem('/(unclosed/.matches(text)')).toMatch(/Invalid regular expression/)
    expect(formulaProblem('/^a+!$/.matches(text)')).toBeNull()
  })

  it('answers a regular expression that repeats a repeating group in linear time, so a near match cannot freeze the base', () => {
    const started = performance.now()
    const result = cells({ nested: '/^(a+)+$/.matches(text)', starred: '/(x*)*y/.matches(text)', counted: '/(a{1,})+$/.matches(text)', classed: '/([a-z]+)*$/.matches(text)' })
    expect(performance.now() - started).toBeLessThan(2000)
    expect(result).toEqual({ nested: false, starred: false, counted: false, classed: true })
    expect(formulaProblem('/^(a+)+$/.matches(text)')).toBeNull()
  })

  it('answers catastrophic backtracking patterns quickly on near matches of 21, 25 and 28 characters', () => {
    const near = (n: number): string => `"${'a'.repeat(n)}!"`
    for (const [formula, expected] of [
      [`/(a+)+$/.matches(${near(20)})`, false], [`/(a+)+$/.matches(${near(24)})`, false], [`/(a+)+$/.matches(${near(27)})`, false],
      [`/((a+)+)+$/.matches(${near(27)})`, false], [`/(\\w+\\s?)+$/.matches(${near(27)})`, false], [`/(a*)*$/.matches(${near(27)})`, true],
      [`/^(a+)+$/.matches("${'a'.repeat(27)}")`, true], [`/(a+)+$/.matches("${'a'.repeat(100000)}!")`, false],
    ] as const) {
      // The fastest of three runs, so a busy machine cannot fail it; a backtracking matcher would take seconds every time.
      let fastest = Infinity
      for (let attempt = 0; attempt < 3 && fastest >= 500; attempt++) {
        const started = performance.now()
        expect(cells({ value: formula }).value, formula).toBe(expected)
        fastest = Math.min(fastest, performance.now() - started)
      }
      expect(fastest, formula).toBeLessThan(500)
    }
  })

  it('replaces and splits with a nested repetition like the native matcher, without freezing', () => {
    const cases: Array<[string, string, string]> = [
      ['(a+)+', 'g', 'xaaybaaaz'], ['(a+)+b', '', 'aab'], ['(\\w+\\s?)+', 'g', 'one two, three'], ['((ab)+c?)+', 'g', 'ababcabx ab'],
      ['(?<w>[a-z]+\\d?)+', 'gi', 'Ab1 cd'], ['(x*)*', 'g', 'axxb'], ['(a+?)+?', 'g', 'aaa'], ['(?:(a)|b)+', '', 'ab'], ['([😀a]+)+', 'gu', '😀a😀!'], ['^(a+)+$', 'm', 'b\naa'],
    ]
    for (const [pattern, flags, subject] of cases) {
      const native = new RegExp(pattern, flags)
      const literal = `/${pattern}/${flags}`
      const { replaced, split, limited, matched } = cells({
        replaced: `${JSON.stringify(subject)}.replace(${literal}, "[$&|$1|$$]")`,
        split: `${JSON.stringify(subject)}.split(${literal})`,
        limited: `${JSON.stringify(subject)}.split(${literal}, 2)`,
        matched: `${literal}.matches(${JSON.stringify(subject)})`,
      })
      const listOf = (items: Array<string | undefined>): BaseCell => ({ __baseValue: 'list', items: items.map((item) => item ?? null) })
      expect(replaced, pattern).toBe(subject.replace(native, '[$&|$1|$$]'))
      expect(split, pattern).toEqual(listOf(subject.split(native)))
      expect(limited, pattern).toEqual(listOf(subject.split(native, 2)))
      native.lastIndex = 0
      expect(matched, pattern).toBe(native.test(subject))
    }
    const started = performance.now()
    const { replaced, split } = cells({ replaced: `"${'a'.repeat(5000)}!".replace(/(a+)+$/, "x")`, split: `"${'a'.repeat(5000)}!".split(/(a+)+b/)` })
    expect(performance.now() - started).toBeLessThan(500)
    expect(replaced).toBe(`${'a'.repeat(5000)}!`)
    expect(split).toEqual({ __baseValue: 'list', items: [`${'a'.repeat(5000)}!`] })
  })

  it('refuses a nested repetition only when it also needs a back-reference or lookaround', () => {
    const { backref, lookahead } = cells({ backref: '/(a+)+\\1/.matches(text)', lookahead: '/(?=(a+)+)x/.matches(text)' })
    expect(message(backref)).toMatch(/repeats a group that already repeats and also uses a back-reference/)
    expect(message(lookahead)).toMatch(/repeats a group that already repeats and also uses a back-reference/)
    expect(formulaProblem('/(a+)+\\1/.matches(text)')).toMatch(/back-reference/)
  })

  it('keeps ordinary repeated groups and bounded repetition working', () => {
    const { group, optional, exact, escaped, inClass } = cells({
      group: '/^(ab)+$/.matches("ababab")',
      optional: '/^(?:a+)?!$/.matches("aaa!")',
      exact: '/^(a{2})+$/.matches("aaaa")',
      escaped: '/^\\(a+\\)$/.matches("(aaa)")',
      inClass: '/^[(+)]+$/.matches("(+)")',
    })
    expect([group, optional, exact, escaped, inClass]).toEqual([true, true, true, true, true])
  })
})

const dateText = (cell: BaseCell): string => (cell && typeof cell === 'object' && cell.__baseValue === 'date' ? cell.value : `not a date: ${JSON.stringify(cell)}`)

describe('dates at the edges of the calendar', () => {
  beforeAll(() => { register(createMockValleyApi({ manifest: { id: 'valley.bases' } }).api) })

  it('keeps year 1 as year 1 in formulas, compact dates and the calendar', () => {
    const { property, literal, compact, year, stamp } = cells({ property: 'd1', literal: 'date("0001-01-01")', compact: 'date("00010101")', year: 'date("00010101").year', stamp: 'date("000101010830").hour' })
    expect([dateText(property), dateText(literal), dateText(compact)]).toEqual(['0001-01-01', '0001-01-01', '0001-01-01'])
    expect(year).toBe(1)
    expect(stamp).toBe(8)
    expect(parseMoment(null, '0001-01-01')!.date.getFullYear()).toBe(1)
  })

  it('displays year 1 with four digits in every date format', () => {
    const date = parseLocalDate('0001-01-01')!
    expect(date.getFullYear()).toBe(1)
    expect(formatDate(date, 'dd.mm.yyyy')).toBe('01.01.0001')
    expect(formatDate(date, 'yyyy-mm-dd')).toBe('0001-01-01')
    expect(displayDate('0099-12-31', false)).toMatch(/0099/)
    expect(parseLocalDate('0045-06-15T08:30')!.getFullYear()).toBe(45)
  })

  it('shows an invalid date as an error instead of NaN digits', () => {
    const result = cells({ month13: 'date(dm13)', far: 'date("2026-01-01") + "300000y"', back: 'date("2026-01-01") - "300000y"', raw: 'dm13', joined: '"due " + (date("2026-01-01") + "300000y")', fine: 'date("2026-01-01") + "1y"' })
    expect(message(result.month13)).toBe('Invalid argument in "date": expected a valid date such as "2026-05-14", given "2026-13-01".')
    expect(message(result.far)).toBe('Invalid date: the result is out of range.')
    expect(message(result.back)).toBe('Invalid date: the result is out of range.')
    expect(message(result.joined)).toBe('Invalid date: the result is out of range.')
    expect(result.raw).toBe('2026-13-01')
    expect(dateText(result.fine)).toBe('2027-01-01')
    for (const cell of Object.values(result)) expect(JSON.stringify(cell)).not.toMatch(/NaN/)
    expect(serializeValue(new DateValue(new Date(Number.NaN), false))).toEqual({ __baseValue: 'error', message: 'Invalid date' })
    expect(new DateValue(new Date(Number.NaN)).toString()).toBe('Invalid date')
  })
})

describe('formula texts, operators and references at their limits', () => {
  beforeAll(() => { register(createMockValleyApi({ manifest: { id: 'valley.bases' } }).api) })

  it('repeats text to its full length and refuses absurd counts with a clear error', () => {
    const started = performance.now()
    const { long, limit, absurd, negative, fraction, empty } = cells({ long: '"a".repeat(100000).length', limit: '"ab".repeat(500000).length', absurd: '"abc".repeat(1000000000)', negative: '"a".repeat(-1)', fraction: '"a".repeat(1.5)', empty: '"".repeat(1000000000)' })
    expect(performance.now() - started).toBeLessThan(2000)
    expect(long).toBe(100000)
    expect(limit).toBe(1000000)
    expect(message(absurd)).toBe('Invalid argument in "repeat": the result has 3000000000 characters, more than the limit of 1000000.')
    expect(message(negative)).toBe('Invalid argument in "repeat": expected a whole number ≥ 0, given -1.')
    expect(fraction).toBe('a')
    expect(empty).toBe('')
  })

  it('truncates a fractional repeat count toward zero and refuses counts that are not finite', () => {
    const { frac, small, nan, infinite, negative } = cells({ frac: '"ab".repeat(2.7)', small: '"ab".repeat(0.9)', nan: '"ab".repeat(0 / 0)', infinite: '"ab".repeat(1 / 0)', negative: '"ab".repeat(-0.5)' })
    expect([frac, small]).toEqual(['abab', ''])
    expect(message(nan)).toBe('Invalid argument in "repeat": expected a whole number ≥ 0, given NaN.')
    expect(message(infinite)).toBe('Invalid argument in "repeat": expected a whole number ≥ 0, given ∞.')
    expect(message(negative)).toBe('Invalid argument in "repeat": expected a whole number ≥ 0, given -0.5.')
  })

  it('reads \\u escapes in texts, with four digits or in braces', () => {
    const { nul, umlaut, braced, astral, mixed, plain } = cells({
      nul: '"a\\u0000b".length', umlaut: '"Gr\\u00fc\\u00DFe"', braced: '"\\u{48}\\u{49}"', astral: "'\\u{1F33F}'.length", mixed: '"tab\\there\\u0021"', plain: '"back\\\\u0041"',
    })
    expect(nul).toBe(3)
    expect(umlaut).toBe('Grüße')
    expect(braced).toBe('HI')
    expect(astral).toBe(2)
    expect(mixed).toBe('tab\there!')
    expect(plain).toBe('back\\u0041')
  })

  it('names an unknown formula instead of leaving the cell empty', () => {
    const { unknown, bracket, used, good, cased } = cells({ unknown: 'formula.does_not_exist + 1', bracket: 'formula["nope"] * 2', used: 'formula.unknown.toString()', good: 'n * 2', cased: 'formula.GOOD + 1' })
    expect(message(unknown)).toBe('Cannot find formula "does_not_exist"')
    expect(message(bracket)).toBe('Cannot find formula "nope"')
    expect(message(used)).toBe('Cannot find formula "does_not_exist"')
    expect([good, cased]).toEqual([4, 5])
    const row = evaluateBase('views:\n  - type: table\n    name: Gone\n    order: [file.name, formula.removed]\n', 'Limits/Gone.base', ENTRIES).views[0].rows[0]
    expect(message(row.cells['formula.removed'])).toBe('Cannot find formula "removed"')
  })

  it('keeps the sign of negative infinity', () => {
    const { overflow, divided, positive, nan } = cells({ overflow: '-1e308 * 10', divided: '-1 / 0', positive: '1e308 * 10', nan: '0 / 0' })
    expect([numberText(overflow), numberText(divided), numberText(positive), numberText(nan)]).toEqual(['-∞', '-∞', '∞', 'NaN'])
  })

  it('shows specific syntax failures as errors and keeps other syntax errors empty', () => {
    const formulas = {
      flag: '/a/z.matches("a")', group: '/(/.matches("a")', klass: '/[/.matches("a")', unclosed: 'text.matches(/abc)', power: '2 ** 10', hex: '0x10 + 1',
      strict: 'n === 2', deep: `${'('.repeat(5000)}1${')'.repeat(5000)}`, escape: '"\\u12" + text', syntax: '1 +', trailing: 'n n',
    }
    const result = cells(formulas)
    expect(message(result.flag)).toMatch(/Invalid flags/)
    expect(message(result.group)).toMatch(/Invalid regular expression/)
    expect(message(result.klass)).toBe('Unclosed regular expression')
    expect(message(result.unclosed)).toBe('Unclosed regular expression')
    expect(message(result.power)).toBe('Unsupported operator **: use pow(), as in 2.pow(10)')
    expect(message(result.hex)).toBe('Invalid number "0x10"')
    expect(message(result.strict)).toBe('Unsupported operator ===: use ==')
    expect(message(result.deep)).toBe('Expression is nested too deeply')
    expect(message(result.escape)).toMatch(/^Invalid Unicode escape in a text/)
    expect(result.syntax).toBeNull()
    expect(result.trailing).toBeNull()
    for (const key of ['flag', 'group', 'power', 'hex', 'strict', 'deep', 'escape'] as const) expect(formulaProblem(formulas[key])).toBe(message(result[key]))
    expect(formulaProblem('1 +')).not.toBeNull()
    const view = evaluateBase('filters: 2 ** 10\nviews:\n  - type: table\n    name: Filtered\n', 'Limits/Filtered.base', ENTRIES).views[0]
    expect(view.rows).toHaveLength(0)
    expect(view.filterError).toEqual({ expression: '2 ** 10', message: 'Unsupported operator **: use pow(), as in 2.pow(10)' })
  })

  it('upper-cases text with upper(), and the formula editor knows it', () => {
    const { plain, sharp, empty } = cells({ plain: '"Green Heron".upper()', sharp: '"Grüße".upper()', empty: 'missing.upper()' })
    expect([plain, sharp, empty]).toEqual(['GREEN HERON', 'GRÜSSE', null])
    expect(formulaProblem('text.upper()')).toBeNull()
    expect(formulaProblem('upper(text)')).not.toBeNull()
  })

  it('clamps month and year steps to the last day of the month', () => {
    const result = cells({
      jan: 'date("2026-01-31") + "1M"', leapJan: 'date("2028-01-31") + "1M"', leap: 'date("2028-02-29") + "1y"', back: 'date("2026-03-31") - "1M"',
      quarter: 'date("2026-08-31") + "3M"', mixed: 'date("2026-01-31") + "P1Y1MT"', timed: 'date("2026-01-31T09:15") + "1M"', days: 'date("2026-01-31") + "1M" + "1d"', invalid: 'date("2026-02-30")',
    })
    expect(dateText(result.jan)).toBe('2026-02-28')
    expect(dateText(result.leapJan)).toBe('2028-02-29')
    expect(dateText(result.leap)).toBe('2029-02-28')
    expect(dateText(result.back)).toBe('2026-02-28')
    expect(dateText(result.quarter)).toBe('2026-11-30')
    expect(dateText(result.mixed)).toBe('2027-02-28')
    expect(dateText(result.timed)).toBe('2026-02-28T09:15:00')
    expect(dateText(result.days)).toBe('2026-03-01')
    expect(message(result.invalid)).toBe('Invalid argument in "date": expected a valid date such as "2026-05-14", given "2026-02-30".')
  })
})

describe('frontmatter values the host marks as encoded', () => {
  beforeAll(() => { register(createMockValleyApi({ manifest: { id: 'valley.bases' } }).api) })

  const coded = (frontmatter: Record<string, unknown>, frontmatterCodec: unknown): IndexEntry => ({ ...note('Coded/Probe.md', frontmatter), frontmatterCodec }) as IndexEntry
  const evaluate = (entry: IndexEntry, formulas: Record<string, string>, columns: string[] = []) => {
    const lines = Object.entries(formulas).map(([key, value]) => `  ${key}: ${JSON.stringify(value)}`).join('\n')
    const order = [...columns, ...Object.keys(formulas).map((key) => `formula.${key}`)].join(', ')
    return evaluateBase(`formulas:\n${lines}\nviews:\n  - type: table\n    name: Coded\n    order: [${order}]\n`, 'Coded/Coded.base', [entry]).views[0].rows[0]
  }

  it('turns non-finite numbers sent as text back into numbers', () => {
    const entry = coded(
      { yinf: 'Infinity', yninf: '-Infinity', ynan: 'NaN', list: [1, 'Infinity', 'x'], nested: { deep: ['-Infinity'] }, plain: 'Infinity', wrong: 'text' },
      { numbers: [{ path: ['yinf'], value: 'Infinity' }, { path: ['yninf'], value: '-Infinity' }, { path: ['ynan'], value: 'NaN' }, { path: ['list', 1], value: 'Infinity' }, { path: ['nested', 'deep', 0], value: '-Infinity' }, { path: ['wrong'], value: 'NaN' }, { path: ['missing', 3], value: 'NaN' }, { path: 'yinf', value: 'Infinity' }, null] },
    )
    const row = evaluate(entry, { plus: 'yinf + 1', minus: 'yninf * 2', nan: 'ynan + 1', item: 'list[1] + 1', deep: 'nested.deep[0]', plain: 'plain + 1', wrong: 'wrong' }, ['yinf', 'yninf', 'ynan'])
    const inf = { __baseValue: 'number', value: 'Infinity', text: '∞' }
    const ninf = { __baseValue: 'number', value: '-Infinity', text: '-∞' }
    expect(row.cells['formula.plus']).toEqual(inf)
    expect(row.cells['formula.minus']).toEqual(ninf)
    expect(numberText(row.cells['formula.nan'])).toBe('NaN')
    expect(row.cells['formula.item']).toEqual(inf)
    expect(row.cells['formula.deep']).toEqual(ninf)
    expect(row.cells['formula.plain']).toBe('Infinity1')
    expect(row.cells['formula.wrong']).toBe('text')
    expect([row.cells['note.yinf'], row.cells['note.yninf'], numberText(row.cells['note.ynan'])]).toEqual([inf, ninf, 'NaN'])
    expect(row.raw['note.yinf']).toBe(Infinity)
    expect(row.widgets['note.yinf']).toBe('number')
    expect([rawCellText('number', Infinity), rawCellText('number', -Infinity), rawCellText('number', Number.NaN), rawCellText('number', 1.5)]).toEqual(['∞', '-∞', 'NaN', '1.5'])
    expect(entry.frontmatter).toMatchObject({ yinf: 'Infinity', list: [1, 'Infinity', 'x'] })
  })

  it('keeps the full length of a list the host shortened and marks the cell', () => {
    const entry = coded({ biglist: [0, 7919, 5831], tags: ['a'], short: [1, 2] }, { truncated: [{ path: ['biglist'], length: 10000 }, { path: ['short'], length: 1 }, { path: ['nope'], length: 5 }] })
    const row = evaluate(entry, { length: 'biglist.length', kept: 'biglist.slice(0, 10).length', shown: 'biglist', short: 'short.length' }, ['biglist'])
    expect(row.cells['formula.length']).toBe(10000)
    expect(row.cells['formula.kept']).toBe(3)
    expect(row.cells['formula.short']).toBe(2)
    expect(row.cells['formula.shown']).toEqual({ __baseValue: 'list', items: [0, 7919, 5831], total: 10000 })
    expect(row.cells['note.biglist']).toEqual({ __baseValue: 'list', items: [0, 7919, 5831], total: 10000 })
    expect(row.raw['note.biglist']).toEqual([0, 7919, 5831])
  })

  it('ignores a missing or malformed marker', () => {
    for (const codec of [undefined, null, 'x', { numbers: 'x', truncated: {} }]) {
      const row = evaluate(coded({ yinf: 'Infinity', list: [1] }, codec), { plus: 'yinf + 1', length: 'list.length' })
      expect([row.cells['formula.plus'], row.cells['formula.length']]).toEqual(['Infinity1', 1])
    }
  })
})
