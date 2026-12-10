import { beforeAll, describe, expect, it } from 'vitest'
import { createMockValleyApi } from '@valley/plugin-testkit'
import { register } from '../src/index'
import type { IndexEntry } from '@valley/plugin-sdk/types'
import { evaluateBase } from '../src/engine/document'
import type { BaseCell } from '../src/engine/types'
import { formulaProblem } from '../src/FormulaInput'

const note = (relPath: string, frontmatter: Record<string, unknown>): IndexEntry => ({
  relPath, title: relPath.replace(/^.*\//, '').replace(/\.md$/, ''), kind: 'note', aliases: [], frontmatter,
  mtimeMs: 1, ctimeMs: 1, size: 1, links: [], linkPaths: [], embedPaths: [], tags: [],
}) as IndexEntry

const ENTRIES = [note('Limits/Probe.md', { text: `${'a'.repeat(40)}!`, n: 2 })]

const cells = (formulas: Record<string, string>): Record<string, BaseCell> => {
  const lines = Object.entries(formulas).map(([key, value]) => `  ${key}: ${JSON.stringify(value)}`).join('\n')
  const base = `filters: file.name == "Probe"\nformulas:\n${lines}\nviews:\n  - type: table\n    name: Limits\n    order: [file.name, ${Object.keys(formulas).map((key) => `formula.${key}`).join(', ')}]\n`
  const row = evaluateBase(base, 'Limits/Limits.base', ENTRIES).views[0].rows[0]
  return Object.fromEntries(Object.keys(formulas).map((key) => [key, row.cells[`formula.${key}`]]))
}

const message = (cell: BaseCell): string => (cell && typeof cell === 'object' && cell.__baseValue === 'error' ? cell.message : '')
const numberText = (cell: BaseCell): string => (cell && typeof cell === 'object' && cell.__baseValue === 'number' ? cell.text : String(cell))

describe('formula engine limits', () => {
  beforeAll(() => { register(createMockValleyApi({ manifest: { id: 'bases' } }).api) })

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

  it('names the circular reference when a formula refers to itself or through another formula', () => {
    const { self, a, b, user } = cells({ self: 'formula.self + 1', a: 'formula.b * 2', b: 'formula.a + 1', user: 'formula.self * 3' })
    expect(message(self)).toBe('Circular reference in formula "self"')
    expect(message(a)).toMatch(/^Circular reference in formula "(a|b)"$/)
    expect(message(b)).toMatch(/^Circular reference in formula "(a|b)"$/)
    expect(message(user)).toBe('Circular reference in formula "self"')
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

  it('refuses a regular expression that repeats a repeating group, so a near match cannot freeze the base', () => {
    const started = performance.now()
    const result = cells({ nested: '/^(a+)+$/.matches(text)', starred: '/(x*)*y/.matches(text)', counted: '/(a{1,})+$/.matches(text)', classed: '/([a-z]+)*$/.matches(text)' })
    expect(performance.now() - started).toBeLessThan(2000)
    for (const cell of Object.values(result)) expect(message(cell)).toMatch(/repeats a group that already repeats/)
    expect(formulaProblem('/^(a+)+$/.matches(text)')).toMatch(/repeats a group that already repeats/)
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
