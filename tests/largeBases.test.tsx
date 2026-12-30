import * as React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, waitFor } from '@testing-library/react'
import { createMockValleyApi } from './harness'
import type { IndexEntry } from '@valley/plugin-sdk/types'
import BaseEditor from '../src/BaseEditor'
import { register } from '../src/index'
import { currentSession } from '../src/runtime'
import * as documentModule from '../src/engine/document'
import { evaluateBase, evaluationSteps } from '../src/engine/document'
import { nextTask, PROGRESSIVE_ENTRIES } from '../src/controller'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

const STATUS = ['Todo', 'Doing', 'Review', 'Blocked', 'Done']
const LABELS = ['alpha', 'beta', 'gamma', 'delta']

/** A folder of `count` task notes with the property mix of a typical tracking base, plus the people they link to. */
function tasks(count: number): IndexEntry[] {
  let seed = 7 + count
  const random = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
  const entries: IndexEntry[] = []
  for (let person = 1; person <= 20; person++) {
    entries.push({ relPath: `people/Person ${person}.md`, title: `Person ${person}`, kind: 'note', aliases: [], mtimeMs: 1, ctimeMs: 1, size: 1, frontmatter: {}, links: [], linkPaths: [], embedPaths: [], tags: [] } as IndexEntry)
  }
  for (let index = 1; index <= count; index++) {
    const owner = 1 + Math.floor(random() * 20)
    entries.push({
      relPath: `tasks/T${String(index).padStart(5, '0')}.md`, title: '', kind: 'note', aliases: [], mtimeMs: index, ctimeMs: index, size: 1,
      frontmatter: {
        title: `Task ${index}`, status: STATUS[Math.floor(random() * 5)], score: Math.floor(random() * 1000), amount: Math.round(random() * 1_000_000) / 100,
        due: new Date(Date.UTC(2025, 0, 1) + Math.floor(random() * 730) * 86_400_000).toISOString().slice(0, 10), done: random() < 0.3,
        owner: `[[Person ${owner}]]`, labels: LABELS.slice(0, 1 + Math.floor(random() * 3)),
      },
      links: [`Person ${owner}`], linkPaths: [`people/Person ${owner}.md`], embedPaths: [], tags: [],
    } as IndexEntry)
  }
  return entries
}

const tracker = (grouped: boolean): string => [
  'filters: file.inFolder("tasks")',
  'formulas:',
  '  total: "score * amount"',
  '  state: \'if(done, "closed", if(date(due) < date("2026-01-01"), "late", "open"))\'',
  '  nlabels: "labels.length"',
  'views:',
  '  - type: table',
  '    name: Tasks',
  '    order: [file.name, title, status, score, amount, due, done, owner, labels, formula.total, formula.state, formula.nlabels]',
  '    sort:',
  '      - property: score',
  '        direction: DESC',
  ...(grouped ? ['    groupBy:', '      property: status', '      direction: ASC'] : []),
  '    summaries:',
  '      score: Average',
  '      amount: Sum',
  '',
].join('\n')

/** Fastest of `runs` cold evaluations (each on a fresh index), in milliseconds; reading every cell is part of it. */
function timed(count: number, grouped: boolean, runs = 2): number {
  let best = Infinity
  for (let run = 0; run < runs; run++) {
    const entries = tasks(count)
    const started = performance.now()
    const doc = evaluateBase(tracker(grouped), 'Tasks.base', entries, undefined, { view: 0 })
    for (const row of doc.views[0].rows) void row.cells
    best = Math.min(best, performance.now() - started)
    expect(doc.views[0].rows).toHaveLength(count)
  }
  return best
}

describe('large bases', () => {
  it('evaluates 10 000 rows with formulas, sorting and grouping well within a second and a half', () => {
    expect(timed(10_000, false, 1)).toBeLessThan(1500)
    expect(timed(10_000, true, 1)).toBeLessThan(1500)
  }, 30_000)

  it('grows linearly with the number of rows', () => {
    timed(2_000, true, 1)
    const small = timed(4_000, true)
    const large = timed(20_000, true)
    // Five times the rows: linear work takes about five times as long, quadratic work twenty-five times.
    expect(large / small).toBeLessThan(12)
  }, 60_000)

  it('evaluates in short steps that end in exactly the single-pass result', () => {
    const entries = tasks(10_000)
    for (const grouped of [false, true]) {
      const steps = evaluationSteps(tracker(grouped), 'Tasks.base', entries, undefined, { view: 0 })
      let pauses = 0
      let longest = 0
      let mark = performance.now()
      let step = steps.next()
      while (!step.done) {
        const now = performance.now()
        longest = Math.max(longest, now - mark)
        pauses++
        mark = performance.now()
        step = steps.next()
      }
      expect(pauses).toBeGreaterThan(50)
      expect(longest).toBeLessThan(250)
      expect(JSON.stringify(step.value)).toBe(JSON.stringify(evaluateBase(tracker(grouped), 'Tasks.base', entries, undefined, { view: 0 })))
    }
  }, 30_000)

  it('reads the cells of a row only when they are asked for and gives the same values either way', () => {
    const entries = tasks(300)
    const doc = evaluateBase(tracker(false), 'Tasks.base', entries)
    const row = doc.views[0].rows[0]
    expect(Object.keys(row)).toEqual(['id', 'cells', 'raw', 'widgets', 'hasFrontmatter'])
    expect(row.cells).toBe(row.cells)
    expect(JSON.parse(JSON.stringify(doc))).toEqual(JSON.parse(JSON.stringify(evaluateBase(tracker(false), 'Tasks.base', entries))))
    expect(row.cells['formula.state']).toMatch(/^(closed|late|open)$/)
  })

  it('keeps loose equality when it puts mixed values into groups', () => {
    const values = [1, '1', true, 'true', null, -0, 0, '2025-01-01', [1], [1], 'a', 'A', 2, false, '', '[[P]]', '[[p]]']
    const entries = values.map((value, index) => ({ relPath: `mix/M${String(index).padStart(2, '0')}.md`, title: '', kind: 'note', aliases: [], mtimeMs: index, ctimeMs: index, size: 1, frontmatter: { value }, links: [], linkPaths: [], embedPaths: [], tags: [] }) as IndexEntry)
    const doc = evaluateBase('views:\n  - type: table\n    name: Mixed\n    groupBy:\n      property: value\n      direction: ASC\n', 'Mixed.base', entries)
    expect(JSON.parse(JSON.stringify(doc.views[0].groups!.map((group) => [group.key, group.rowIds.map((id) => id.slice(5, 7))])))).toEqual([
      [{ __baseValue: 'link', link: 'P', path: null }, ['15']],
      [{ __baseValue: 'link', link: 'p', path: null }, ['16']],
      [0, ['05', '06', '13', '14']],
      [1, ['00', '01', '02', '08', '09']],
      [2, ['12']],
      [{ __baseValue: 'date', value: '2025-01-01', time: false }, ['07']],
      ['a', ['10']],
      ['A', ['11']],
      ['true', ['03']],
      [null, ['04']],
    ])
  })

  it('suggests link targets by name, title and path, best matches first, with the path when a name is taken twice', async () => {
    const people = Array.from({ length: 50_000 }, (_, index) => ({ relPath: `people/P${index}.md`, title: `Person ${index}`, kind: 'note', aliases: [], mtimeMs: 1, frontmatter: {} }) as unknown as IndexEntry)
    const extra = [{ relPath: 'Plan.md', title: 'Plan' }, { relPath: 'work/Plan.md', title: 'Plan' }, { relPath: 'files/P7.pdf', title: '' }, { relPath: 'Deep/Topic.md', title: 'Overview of P7' }]
    const mock = createMockValleyApi({ manifest: { id: 'valley.bases' }, files: {}, indexEntries: [...extra.map((entry) => ({ ...entry, kind: 'note', aliases: [], mtimeMs: 1, frontmatter: {} }) as unknown as IndexEntry), ...people] })
    const dispose = register(mock.api)
    const index = currentSession().index
    await index.ready()
    expect(index.suggest('p7', 4).map((item) => item.path)).toEqual(['people/P7.md', 'files/P7.pdf', 'people/P70.md', 'people/P71.md'])
    expect(index.suggest('p7', 4)[1]).toEqual({ name: 'P7.pdf', folder: 'files', path: 'files/P7.pdf', link: 'P7.pdf' })
    expect(index.suggest('plan').slice(0, 2)).toEqual([
      { name: 'Plan', folder: '', path: 'Plan.md', link: 'Plan' },
      { name: 'Plan', folder: 'work', path: 'work/Plan.md', link: 'work/Plan' },
    ])
    expect(index.suggest('overview').map((item) => item.path)).toEqual(['Deep/Topic.md'])
    expect(index.suggest('nobody at all')).toEqual([])
    const started = performance.now()
    for (let query = 0; query < 20; query++) index.suggest(`p${query}`)
    expect(performance.now() - started).toBeLessThan(1_000)
    dispose()
  })

  it('resolves links by path, file name, title and alias in any case, preferring notes', async () => {
    const people = Array.from({ length: 5_000 }, (_, index) => ({ relPath: `people/P${index}.md`, title: `Person ${index}`, kind: 'note', aliases: [`Alias ${index}`], mtimeMs: 1, frontmatter: {} }) as unknown as IndexEntry)
    const mock = createMockValleyApi({ manifest: { id: 'valley.bases' }, files: {}, indexEntries: [{ relPath: 'files/P7.pdf', title: '', kind: 'other', aliases: [], mtimeMs: 1, frontmatter: {} } as unknown as IndexEntry, ...people] })
    const dispose = register(mock.api)
    const index = currentSession().index
    await index.ready()
    expect(index.resolve('people/P7.md')).toBe('people/P7.md')
    expect(index.resolve('people/p7')).toBe('people/P7.md')
    expect(index.resolve('P7')).toBe('people/P7.md')
    expect(index.resolve('P7.pdf')).toBe('files/P7.pdf')
    expect(index.resolve(' person 4999 ')).toBe('people/P4999.md')
    expect(index.resolve('ALIAS 12')).toBe('people/P12.md')
    expect(index.resolve('Nobody')).toBeNull()
    const started = performance.now()
    for (let link = 0; link < 20_000; link++) index.resolve(`Person ${link % 5_000}`)
    expect(performance.now() - started).toBeLessThan(500)
    dispose()
  })

  it(`shows the loading state first and evaluates a realm above ${PROGRESSIVE_ENTRIES} entries between tasks`, async () => {
    const entries = tasks(PROGRESSIVE_ENTRIES + 1_000)
    const mock = createMockValleyApi({ manifest: { id: 'valley.bases' }, files: { 'Tasks.base': tracker(true) }, indexEntries: entries })
    register(mock.api)
    const single = vi.spyOn(documentModule, 'evaluateBase')
    const stepped = vi.spyOn(documentModule, 'evaluationSteps')
    const { container } = render(<BaseEditor relPath="Tasks.base" />)
    await waitFor(() => expect(stepped).toHaveBeenCalled(), { timeout: 20_000 })
    expect(container.querySelector('.base-row')).toBeNull()
    expect(container.querySelector('.base-empty')).toBeTruthy()
    await waitFor(() => expect(container.querySelector('.base-row')).toBeTruthy(), { timeout: 20_000 })
    expect(single.mock.calls.every((call) => call[2].length === 0)).toBe(true)
    expect(stepped.mock.calls.every((call) => call[2].length === entries.length)).toBe(true)
    const expected = evaluateBase(tracker(true), 'Tasks.base', entries, undefined, { view: 0 }).views[0]
    expect(container.querySelector('.base-empty')).toBeNull()
    expect(container.querySelector('.base-row')).toHaveAttribute('data-row-path', expected.rows[0].id)
    expect(container.querySelector('.base-group-value')?.textContent).toBe(String(expected.groups![0].key))
  }, 30_000)

  it('keeps evaluating a large base when the frame runs its timers once a second', async () => {
    // Plugin frames get their zero-delay timers throttled to one a second; evaluation slices must not wait for them.
    const timeout = globalThis.setTimeout
    let evaluating = false
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, delay?: number, ...rest: unknown[]) => timeout(run, evaluating && !delay ? 1000 : delay, ...rest)) as typeof setTimeout)
    let steps = 0
    const real = documentModule.evaluationSteps
    vi.spyOn(documentModule, 'evaluationSteps').mockImplementation((...args) => {
      evaluating = true
      const inner = real(...args)
      return { next: () => { steps++; const until = performance.now() + 30; while (performance.now() < until); const step = inner.next(); if (step.done) evaluating = false; return step }, [Symbol.iterator]() { return this } } as ReturnType<typeof evaluationSteps>
    })
    const entries = tasks(PROGRESSIVE_ENTRIES + 1_000)
    const mock = createMockValleyApi({ manifest: { id: 'valley.bases' }, files: { 'Tasks.base': tracker(true) }, indexEntries: entries })
    register(mock.api)
    const started = performance.now()
    const { container } = render(<BaseEditor relPath="Tasks.base" />)
    await waitFor(() => expect(container.querySelector('.base-row')).toBeTruthy(), { timeout: 20_000, interval: 20 })
    expect(steps).toBeGreaterThan(5)
    expect(performance.now() - started).toBeLessThan(steps * 30 + 2_500)
  }, 30_000)

  it('runs the next task once and not after it was cancelled', async () => {
    const ran: string[] = []
    nextTask(() => ran.push('a'))
    const cancel = nextTask(() => ran.push('b'))
    cancel()
    await new Promise((resolve) => nextTask(() => resolve(undefined)))
    await new Promise((resolve) => nextTask(() => resolve(undefined)))
    expect(ran).toEqual(['a'])
  })
})
