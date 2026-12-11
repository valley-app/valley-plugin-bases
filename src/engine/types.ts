/** A rendered cell value: primitives stay plain, richer values are tagged. */
export type BaseCell =
  | null
  | string
  | number
  | boolean
  | { __baseValue: 'error'; message: string }
  | { __baseValue: 'link'; link: string; display?: string; path: string | null }
  | { __baseValue: 'url'; value: string; display?: string }
  | { __baseValue: 'image'; value: string; path: string | null }
  | { __baseValue: 'html'; value: string }
  | { __baseValue: 'icon'; value: string }
  | { __baseValue: 'tag'; value: string }
  | { __baseValue: 'number'; value: string; text: string }
  | { __baseValue: 'list'; items: BaseCell[]; kind?: 'tags'; total?: number }
  | { __baseValue: 'date'; value: string; time: boolean }
  | { __baseValue: 'duration'; text: string; ms: number }
  | { __baseValue: 'relative'; text: string }
  | { __baseValue: 'file'; path: string; name: string }
  | { __baseValue: 'regexp'; value: string }
  | { __baseValue: 'object'; text: string }

export type PropertyKind = 'note' | 'file' | 'formula'

export interface BaseColumn {
  key: string
  label: string
  kind: PropertyKind
  /** Lucide icon name shown in headers and property pickers. */
  icon: string
  /** Realm-wide widget of a note property (text, number, checkbox, date, …). */
  widget?: string
  /** Type a formula column evaluates to in the base's rows, when they agree on one. */
  valueType?: 'text' | 'number' | 'date' | 'checkbox' | 'list'
}

export interface BaseRow {
  id: string
  cells: Record<string, BaseCell>
  /** Raw frontmatter values of note columns, for editing. */
  raw: Record<string, unknown>
  /** Widget each note cell renders with. */
  widgets: Record<string, string>
  hasFrontmatter: boolean
}

export interface BaseSummary { name: string; value: BaseCell }

export interface BaseGroup {
  key: BaseCell
  property: string
  count: number
  rowIds: string[]
  summaries?: Record<string, BaseSummary>
}

export interface BaseSortRule { property: string; direction: 'ASC' | 'DESC' }

export interface BaseEvaluatedView {
  type: 'table' | 'cards' | 'list' | 'map' | 'kanban' | 'calendar' | 'unsupported'
  name: string
  columns: BaseColumn[]
  rows: BaseRow[]
  groups?: BaseGroup[]
  summaries?: Record<string, BaseSummary>
  /** View keys the core parser does not interpret (image, cardSize, …). */
  options: Record<string, unknown>
  sort: BaseSortRule[]
  groupBy?: BaseSortRule
  limit?: number
  filters: unknown
  /** The first filter expression (this view's, then the base's) that could not be evaluated. */
  filterError?: { expression: string; message: string }
  order: string[] | null
  message?: string
  /** Every referenceable property, for pickers. */
  available: BaseColumn[]
  /** The note properties set on at least one note the base's own filters keep (`note.<key>`). */
  baseProperties?: string[]
  /** Only metadata: rows, columns and summaries were not evaluated (`EvaluateOptions.view` chose another view). */
  deferred?: boolean
}

export interface BaseEvaluation {
  name: string
  views: BaseEvaluatedView[]
  issues: string[]
  /** The YAML could not be parsed; `issues[0]` holds the parser message. */
  parseError?: boolean
}
