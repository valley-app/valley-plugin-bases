import type { BaseCell, BaseRow } from './engine/types'

/** Built-in summary names → locale keys. */
export const SUMMARY_NAMES: Record<string, string> = {
  Average: 'summaryAverage', Min: 'summaryMin', Max: 'summaryMax', Sum: 'summarySum', Range: 'summaryRange',
  Median: 'summaryMedian', Stddev: 'summaryStddev', Earliest: 'summaryEarliest', Latest: 'summaryLatest',
  Checked: 'summaryChecked', Unchecked: 'summaryUnchecked', Empty: 'summaryEmpty', Filled: 'summaryFilled', Unique: 'summaryUnique',
  Variance: 'summaryVariance', P25: 'summaryP25', P75: 'summaryP75', P90: 'summaryP90', CountDistinct: 'summaryCountDistinct', Mode: 'summaryMode',
}

/** Built-in summary names → menu glyphs; a realm's own summary formulas show the formula glyph. */
export const SUMMARY_ICONS: Record<string, string> = {
  Average: 'equal-approximately', Min: 'arrow-down-to-line', Max: 'arrow-up-to-line', Sum: 'sigma', Range: 'move-horizontal',
  Median: 'align-center-vertical', Stddev: 'activity', Earliest: 'arrow-left-to-line', Latest: 'arrow-right-to-line',
  Checked: 'check-square', Unchecked: 'square', Empty: 'circle-dashed', Filled: 'circle-dot', Unique: 'fingerprint',
  Variance: 'chart-spline', P25: 'percent', P75: 'percent', P90: 'percent', CountDistinct: 'hash', Mode: 'chart-column',
}

const ANY = ['Empty', 'Filled', 'Unique', 'CountDistinct', 'Mode']

/** Summaries offered for a column, chosen by its first non-empty value's type. */
export function summaryNamesFor(values: unknown[]): string[] {
  const sample = values.find((value) => value !== null && value !== undefined) as BaseCell | undefined
  if (typeof sample === 'number' || (sample && typeof sample === 'object' && sample.__baseValue === 'number')) return ['Average', 'Min', 'Max', 'Sum', 'Range', 'Median', 'Stddev', 'Variance', 'P25', 'P75', 'P90', ...ANY]
  if (sample && typeof sample === 'object' && sample.__baseValue === 'date') return ['Earliest', 'Latest', 'Range', ...ANY]
  if (sample && typeof sample === 'object' && sample.__baseValue === 'duration') return ['Sum', 'Average', 'Min', 'Max', 'Median', ...ANY]
  if (typeof sample === 'boolean') return ['Checked', 'Unchecked', ...ANY]
  return ANY
}

const columnChoices = new WeakMap<readonly BaseRow[], Map<string, string[]>>()
/** `summaryNamesFor` over one column of `rows`, reading cells only up to the first value, once per rows array. */
export function columnSummaryNames(rows: readonly BaseRow[], key: string): string[] {
  let byKey = columnChoices.get(rows)
  if (!byKey) columnChoices.set(rows, byKey = new Map())
  let names = byKey.get(key)
  if (!names) {
    // Every row of one view holds the same cell keys, so a key the first row lacks is empty everywhere.
    const found = rows.length && key in rows[0].cells ? rows.find((row) => row.cells[key] !== null && row.cells[key] !== undefined) : undefined
    byKey.set(key, names = summaryNamesFor(found ? [found.cells[key]] : []))
  }
  return names
}
