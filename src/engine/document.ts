import { parseDocument } from 'yaml'
import type { IndexEntry } from '@valley/plugin-sdk/types'
import {
  BooleanValue,
  compareForSort,
  compareGroupKeys,
  DateValue,
  DurationValue,
  ErrorValue,
  evaluateValue,
  FileValue,
  fromJS,
  listTotals,
  HtmlValue,
  IconValue,
  ImageValue,
  LinkValue,
  ListValue,
  looseEquals,
  NULL,
  NullValue,
  NumberValue,
  ObjectValue,
  RegExpValue,
  RelativeDateValue,
  rowScope,
  shortName,
  StringValue,
  strictEquals,
  summaryFormulasFor,
  summaryScope,
  TagsValue,
  TagValue,
  checkExpression,
  UrlValue,
  Value,
  type BaseFileSource,
  type BaseRealm,
  type Scope,
} from './values'
import type { BaseCell, BaseColumn, BaseEvaluatedView, BaseEvaluation, BaseGroup, BaseRow, BaseSortRule, BaseSummary, PropertyKind } from './types'
import { uiText } from '../localization'

/** Display names of the implicit file properties. */
export const FILE_LABELS: Record<string, string> = {
  'file.file': 'file',
  'file.name': 'name',
  'file.basename': 'file base name',
  'file.fullname': 'file full name',
  'file.path': 'path',
  'file.folder': 'folder',
  'file.ext': 'extension',
  'file.ctime': 'created time',
  'file.mtime': 'modified time',
  'file.size': 'file size',
  'file.links': 'file links',
  'file.backlinks': 'file backlinks',
  'file.embeds': 'file embeds',
  'file.tags': 'file tags',
}
export const FILE_PROPERTIES = Object.keys(FILE_LABELS)

export const WIDGET_ICONS: Record<string, string> = {
  text: 'text', number: 'binary', checkbox: 'check-square', date: 'calendar', datetime: 'clock',
  multitext: 'list', tags: 'tags', aliases: 'forward', file: 'file', folder: 'folder', unknown: 'file-question',
}

const DATETIME = /^\d{4}-[01]\d-[0-3]\dT[0-2]\d:[0-5]\d(:[0-5]\d(\.\d{1,9})?)?(Z|[+-]\d{2}(:?\d{2})?)?$/
const DATE = /^\d{4}-[01]\d-[0-3]\d$/

/** Type inferred from one raw frontmatter value. */
export function valueWidget(value: unknown): string {
  if (value === null || value === undefined) return 'text'
  if (typeof value === 'string') return DATETIME.test(value) ? 'datetime' : DATE.test(value) ? 'date' : 'text'
  if (typeof value === 'number') return 'number'
  if (typeof value === 'boolean') return 'checkbox'
  if (Array.isArray(value) && value.filter((item) => item !== null && item !== undefined).every((item) => typeof item === 'string')) return 'multitext'
  return 'unknown'
}

export const RESERVED_WIDGETS: Record<string, string> = { tags: 'tags', aliases: 'aliases', cssclasses: 'multitext' }

/** Whether `value` fits an explicitly assigned widget. */
export function widgetAccepts(widget: string, value: unknown): boolean {
  switch (widget) {
    case 'checkbox': return typeof value === 'boolean'
    case 'number': return typeof value === 'number'
    case 'date': return !value || (typeof value === 'string' && DATE.test(value))
    case 'datetime': return !value || (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}(:?\d{2})?)?$/.test(value))
    case 'multitext': case 'tags': case 'aliases':
      return typeof value === 'string' || (Array.isArray(value) && value.filter((v) => v != null).every((v) => typeof v === 'string'))
    case 'text': case 'file': case 'folder': return typeof value === 'string'
  }
  return false
}

/** The widget one cell renders with: an assigned type when the value fits it,
 *  the property's widget for empty values, otherwise the value's own type. */
export function cellWidget(property: string, value: unknown, propertyWidget: string, assigned?: string): string {
  const fixed = assigned ?? RESERVED_WIDGETS[property.toLowerCase()]
  if (fixed && (value === null || value === undefined || widgetAccepts(fixed, value))) return fixed
  if (value === null || value === undefined) return propertyWidget
  if (propertyWidget === 'text' && typeof value === 'string') return 'text'
  return valueWidget(value)
}

/** `note.x` → `x`, `file.file` → `file`: the id written back to the file. */
export function displayPropertyId(id: string): string {
  if (id.length > 5 && id.startsWith('note.')) {
    const rest = id.slice(5)
    return ['file', 'formula', 'note'].includes(rest.split('.')[0]) ? id : rest
  }
  return id === 'file.file' ? 'file' : id
}

/** `x` → `note.x`, `file` → `file.file`. */
export function normalizePropertyId(id: string): string {
  if (id.startsWith('note.') || id.startsWith('formula.') || id.startsWith('file.')) return id
  return id === 'file' ? 'file.file' : `note.${id}`
}

export function splitPropertyId(id: string): { type: PropertyKind; name: string } {
  const dot = id.indexOf('.')
  if (dot === -1) return { type: 'note', name: id }
  const head = id.slice(0, dot)
  return head === 'note' || head === 'file' || head === 'formula' ? { type: head, name: id.slice(dot + 1) } : { type: 'note', name: id }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

// ---- Serialisation ------------------------------------------------------------

/** A number as cells show it: infinities as ∞ and -∞. */
export function numberDisplay(value: number): string {
  return Number.isNaN(value) ? 'NaN' : value === Infinity ? '∞' : value === -Infinity ? '-∞' : String(value)
}

export function serializeValue(value: Value, realm?: BaseRealm): BaseCell {
  if (value instanceof NullValue) return null
  if (value instanceof ErrorValue) return { __baseValue: 'error', message: value.message }
  if (value instanceof LinkValue) {
    const target = value.resolve()
    return { __baseValue: 'link', link: value.data, display: value.display ? value.display.toString() : undefined, path: target?.path ?? null }
  }
  if (value instanceof UrlValue) return { __baseValue: 'url', value: value.data, display: value.display ? value.display.toString() : undefined }
  if (value instanceof ImageValue) {
    const realmPath = !/^[a-z][a-z0-9+.-]*:/i.test(value.data)
    const target = realmPath && realm ? realm.resolve(value.data.replace(/^!?\[\[|\]\]$/g, ''), '') : null
    return { __baseValue: 'image', value: value.data, path: target?.path ?? null }
  }
  if (value instanceof HtmlValue) return { __baseValue: 'html', value: value.data }
  if (value instanceof IconValue) return { __baseValue: 'icon', value: value.data }
  if (value instanceof TagValue) return { __baseValue: 'tag', value: value.data }
  if (value instanceof StringValue) return value.data
  if (value instanceof NumberValue) return Number.isFinite(value.data) ? value.data : { __baseValue: 'number', value: String(value.data), text: numberDisplay(value.data) }
  if (value instanceof BooleanValue) return value.data
  if (value instanceof TagsValue) return { __baseValue: 'list', kind: 'tags', items: value.values().map((item) => serializeValue(item, realm)) }
  if (value instanceof ListValue) return { __baseValue: 'list', items: value.values().map((item) => serializeValue(item, realm)), ...(value.total === undefined ? {} : { total: value.total }) }
  if (value instanceof DateValue) return value.isValid() ? { __baseValue: 'date', value: value.toString(), time: value.time } : { __baseValue: 'error', message: 'Invalid date' }
  if (value instanceof DurationValue) return { __baseValue: 'duration', text: value.toString(), ms: value.getMilliseconds() }
  if (value instanceof RelativeDateValue) return { __baseValue: 'relative', text: value.toString() }
  if (value instanceof FileValue) return { __baseValue: 'file', path: value.file.path, name: shortName(value.file.path) }
  if (value instanceof RegExpValue) return { __baseValue: 'regexp', value: value.toString() }
  if (value instanceof ObjectValue) return { __baseValue: 'object', text: value.toString() }
  return value.toString()
}

/** Plain text of a cell, as search and export see it. */
export function cellText(cell: BaseCell | undefined): string {
  if (cell === null || cell === undefined) return ''
  if (typeof cell !== 'object') return String(cell)
  switch (cell.__baseValue) {
    case 'error': return cell.message
    case 'link': return cell.display ?? cell.link
    case 'url': return cell.display ?? cell.value
    case 'list': return cell.items.map(cellText).join(', ')
    case 'date': case 'image': case 'html': case 'icon': case 'tag': case 'regexp': return cell.value
    case 'number': return cell.text
    case 'duration': case 'relative': case 'object': return cell.text
    case 'file': return cell.path
  }
  return ''
}

// ---- Realm ---------------------------------------------------------------------

const basename = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
const dirname = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')

function frontmatterLinks(frontmatter: Record<string, unknown>): Array<{ link: string; display?: string }> {
  const out: Array<{ link: string; display?: string }> = []
  const walk = (value: unknown): void => {
    if (typeof value === 'string') {
      const match = /^\[\[([^\]]+)\]\]$/.exec(value.trim())
      if (match) {
        const pipe = match[1].lastIndexOf('|')
        out.push(pipe === -1 ? { link: match[1] } : { link: match[1].slice(0, pipe), display: match[1].slice(pipe + 1) })
      }
    } else if (Array.isArray(value)) value.forEach(walk)
    else if (isRecord(value)) Object.values(value).forEach(walk)
  }
  Object.values(frontmatter).forEach(walk)
  return out
}

const fileSources = new WeakMap<IndexEntry, BaseFileSource>()

export function fileSource(entry: IndexEntry): BaseFileSource {
  let source = fileSources.get(entry)
  if (!source) fileSources.set(entry, source = readFileSource(entry))
  return source
}

type CodecPath = Array<string | number>
/** Marks a host may add to an index entry for frontmatter values its transport cannot carry as they are. */
interface FrontmatterCodec {
  numbers?: Array<{ path: CodecPath; value: 'Infinity' | '-Infinity' | 'NaN' }>
  truncated?: Array<{ path: CodecPath; length: number }>
}
const NON_FINITE: Record<string, number> = { Infinity, '-Infinity': -Infinity, NaN }

/** The frontmatter with the codec marks applied: non-finite numbers sent as text are numbers again, shortened lists keep their full length. */
function decodeFrontmatter(frontmatter: Record<string, unknown>, codec: FrontmatterCodec | undefined): Record<string, unknown> {
  if (!isRecord(codec)) return frontmatter
  const numbers = Array.isArray(codec.numbers) ? codec.numbers : []
  const truncated = Array.isArray(codec.truncated) ? codec.truncated : []
  if (!numbers.length && !truncated.length) return frontmatter
  const decoded = structuredClone(frontmatter)
  const at = (path: unknown): { parent: Record<string | number, unknown>; key: string | number } | null => {
    if (!Array.isArray(path) || !path.length) return null
    let parent: unknown = decoded
    for (const key of path.slice(0, -1)) {
      if (!parent || typeof parent !== 'object' || (typeof key !== 'string' && typeof key !== 'number')) return null
      parent = (parent as Record<string | number, unknown>)[key]
    }
    const key = path[path.length - 1]
    return parent && typeof parent === 'object' && (typeof key === 'string' || typeof key === 'number') ? { parent: parent as Record<string | number, unknown>, key } : null
  }
  for (const mark of numbers) {
    const place = mark && Object.hasOwn(NON_FINITE, mark.value) ? at(mark.path) : null
    if (place && place.parent[place.key] === mark.value) place.parent[place.key] = NON_FINITE[mark.value]
  }
  for (const mark of truncated) {
    const place = mark && Number.isSafeInteger(mark.length) ? at(mark.path) : null
    const list = place?.parent[place.key]
    if (Array.isArray(list) && list.length < mark.length) listTotals.set(list, mark.length)
  }
  return decoded
}

function readFileSource(entry: IndexEntry): BaseFileSource {
  const frontmatter = decodeFrontmatter(entry.frontmatter ?? {}, (entry as IndexEntry & { frontmatterCodec?: FrontmatterCodec }).frontmatterCodec)
  const fmLinks = frontmatterLinks(frontmatter)
  // Hosts that send link occurrences give every link in document order with repeats; older ones only the distinct paths.
  const occurrences = entry as IndexEntry & { linkOccurrences?: string[]; embedOccurrences?: string[] }
  const embeds = occurrences.embedOccurrences ?? entry.embedPaths ?? []
  // The index lists frontmatter links and embeds among its link paths; take each out once so repeated body links stay.
  const counted = new Map<string, number>()
  for (const target of [...fmLinks.map((ref) => ref.link.split('#')[0]), ...embeds]) counted.set(target, (counted.get(target) ?? 0) + 1)
  const body = (occurrences.linkOccurrences ?? entry.linkPaths ?? []).filter((target) => {
    const left = counted.get(target) ?? 0
    if (left) counted.set(target, left - 1)
    return !left
  })
  const raw = frontmatter.tags
  const fmTags = new Set((Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : []).map((tag) => String(tag).replace(/^#/, '').toLowerCase()))
  return {
    path: entry.relPath,
    ctime: entry.ctimeMs || entry.mtimeMs || 0,
    mtime: entry.mtimeMs || 0,
    size: entry.size ?? 0,
    frontmatter,
    links: [...fmLinks, ...body.map((link) => ({ link }))],
    embeds: embeds.map((link) => ({ link })),
    inlineTags: (entry.tags ?? []).filter((tag) => !fmTags.has(tag.replace(/^#/, '').toLowerCase())).map((tag) => (tag.startsWith('#') ? tag : `#${tag}`)),
  }
}

export function createRealm(sources: BaseFileSource[]): BaseRealm {
  const byPath = new Map<string, BaseFileSource>()
  const byName = new Map<string, BaseFileSource[]>()
  for (const source of sources) {
    byPath.set(source.path.toLowerCase(), source)
    const name = basename(source.path).toLowerCase()
    for (const key of new Set([name, name.replace(/\.md$/i, '')])) {
      const list = byName.get(key)
      if (list) list.push(source)
      else byName.set(key, [source])
    }
  }
  // Shortest path ending in `/<suffix>` or `/<suffix>.md`, for links that name a folder; built at the first such link.
  let suffixes: Map<string, BaseFileSource> | null = null
  const suffixIndex = (): Map<string, BaseFileSource> => {
    if (suffixes) return suffixes
    const bySuffix = suffixes = new Map<string, BaseFileSource>()
    for (const source of byPath.values()) {
      const path = source.path.toLowerCase()
      const md = path.endsWith('.md')
      for (let slash = path.indexOf('/'); slash !== -1 && slash < path.lastIndexOf('/'); slash = path.indexOf('/', slash + 1)) {
        const suffix = path.slice(slash + 1)
        for (const key of md ? [suffix, suffix.slice(0, -3)] : [suffix]) {
          const known = bySuffix.get(key)
          if (!known || source.path.length < known.path.length) bySuffix.set(key, source)
        }
      }
    }
    return bySuffix
  }
  const resolved = new Map<string, BaseFileSource | null>()
  const lookup = (lower: string, folder: string): BaseFileSource | null => {
    const exact = byPath.get(lower) ?? byPath.get(`${lower}.md`)
    if (exact) return exact
    if (lower.includes('/')) {
      const suffix = suffixIndex().get(lower)
      if (suffix) return suffix
    }
    const candidates = byName.get(basename(lower)) ?? []
    if (!candidates.length) return null
    return candidates.find((source) => dirname(source.path).toLowerCase() === folder)
      ?? [...candidates].sort((a, b) => a.path.length - b.path.length || a.path.localeCompare(b.path))[0]
  }
  const resolve = (linktext: string, sourcePath: string): BaseFileSource | null => {
    const text = linktext.trim().replace(/^\.?\//, '')
    if (!text) return null
    const lower = text.toLowerCase()
    const folder = dirname(sourcePath).toLowerCase()
    const key = `${folder}\0${lower}`
    let target = resolved.get(key)
    if (target === undefined) resolved.set(key, target = lookup(lower, folder))
    return target
  }
  let backlinks: Map<BaseFileSource, BaseFileSource[]> | null = null
  return {
    resolve,
    backlinks(file) {
      if (!backlinks) {
        backlinks = new Map()
        for (const source of sources) {
          const seen = new Set<BaseFileSource>()
          for (const ref of [...source.links, ...source.embeds]) {
            const target = resolve(ref.link.split('#')[0], source.path)
            if (target && !seen.has(target)) {
              seen.add(target)
              const list = backlinks.get(target)
              if (list) list.push(source)
              else backlinks.set(target, [source])
            }
          }
        }
      }
      return backlinks.get(file) ?? []
    },
  }
}

// ---- Views ---------------------------------------------------------------------

interface ParsedView {
  type: string
  name: string
  filters?: unknown
  groupBy?: BaseSortRule
  summaries?: Record<string, string>
  order?: string[]
  sort?: BaseSortRule[]
  limit?: number
  options: Record<string, unknown>
}

function parseView(raw: Record<string, unknown>, index: number, issues: string[]): ParsedView | null {
  const name = typeof raw.name === 'string' && raw.name ? raw.name : null
  const type = typeof raw.type === 'string' ? raw.type : null
  if (!name) { issues.push(`View ${index + 1} has an invalid name.`); return null }
  if (!type) { issues.push(`View "${name}" is missing the required key "type".`); return null }
  const view: ParsedView = { type, name, options: {} }
  for (const [key, value] of Object.entries(raw)) {
    switch (key) {
      case 'type': case 'name': break
      case 'filters': view.filters = value; break
      case 'groupBy':
        if (isRecord(value) && typeof value.property === 'string' && value.property && (value.direction === 'ASC' || value.direction === 'DESC'))
          view.groupBy = { property: normalizePropertyId(value.property), direction: value.direction }
        break
      case 'summaries':
        if (isRecord(value)) view.summaries = Object.fromEntries(Object.entries(value).filter(([, v]) => typeof v === 'string').map(([k, v]) => [normalizePropertyId(k), v as string]))
        break
      case 'order':
        if (Array.isArray(value)) view.order = value.filter((item): item is string => typeof item === 'string').map(normalizePropertyId)
        break
      case 'sort':
        if (Array.isArray(value)) {
          view.sort = []
          for (const rule of value) {
            if (!isRecord(rule)) continue
            const property = typeof rule.property === 'string' ? rule.property : typeof rule.column === 'string' ? rule.column : null
            if (property && (rule.direction === 'ASC' || rule.direction === 'DESC')) view.sort.push({ property: normalizePropertyId(property), direction: rule.direction })
          }
        }
        break
      case 'limit':
        if (typeof value === 'number' && Number.isFinite(value) && value > 0) view.limit = value
        break
      default: view.options[key] = value
    }
  }
  return view
}

/** The name of the table a base without views shows, and writes when that view is first changed. */
export const DEFAULT_VIEW_NAME = 'View'

export interface BaseFilterError { expression: string; message: string }

export function evalFilter(node: unknown, scope: Scope, errors?: BaseFilterError[]): boolean {
  if (node === undefined || node === null) return true
  if (typeof node === 'string') {
    const result = checkExpression(node, scope)
    if (result.error !== undefined && errors && !errors.length) errors.push({ expression: node, message: result.error })
    return result.matches
  }
  if (Array.isArray(node)) return node.every((child) => evalFilter(child, scope, errors))
  if (isRecord(node)) {
    const keys = Object.keys(node)
    if (keys.length !== 1) return false
    const children = node[keys[0]]
    if (!Array.isArray(children)) return false
    if (keys[0] === 'and') return children.every((child) => evalFilter(child, scope, errors))
    if (keys[0] === 'or') return children.some((child) => evalFilter(child, scope, errors))
    if (keys[0] === 'not') return !children.some((child) => evalFilter(child, scope, errors))
  }
  return false
}

export interface EvaluateOptions {
  /** Explicitly assigned property types. */
  propertyTypes?: Record<string, string>
  today?: Date
  /** Evaluate rows, groups and summaries for this view index only; the others are returned `deferred` without rows. */
  view?: number
}

interface Row {
  source: BaseFileSource
  scope: Scope
  values: Map<string, Value>
}

/** Rows an evaluation step works through before it offers to pause. */
const STEP = 512

/** Files and folders whose name starts with a dot are hidden and not part of any base. */
const HIDDEN_PATH = /(?:^|\/)\./
const pathOrder = new Intl.Collator().compare

/** What a base derives from the index alone, kept for as long as the same entries array is evaluated again. */
interface Corpus {
  sources: BaseFileSource[]
  realm: BaseRealm
  /** Widget inferred from the first value of each lowercased note property. */
  inferred: Map<string, string>
  noteKeys: string[]
}
const corpora = new WeakMap<readonly IndexEntry[], Corpus>()
function* corpusOf(entries: readonly IndexEntry[]): Generator<void, Corpus, void> {
  const known = corpora.get(entries)
  if (known) return known
  const sources: BaseFileSource[] = []
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index]
    if (!entry.excluded && !HIDDEN_PATH.test(entry.relPath)) sources.push(fileSource(entry))
    if (index % STEP === STEP - 1) yield
  }
  sources.sort((a, b) => pathOrder(a.path, b.path))
  yield
  const inferred = new Map<string, string>()
  const withText = new Set<string>()
  const noteKeys = new Set<string>()
  for (let index = 0; index < sources.length; index++) {
    if (index % STEP === STEP - 1) yield
    for (const [key, value] of Object.entries(sources[index].frontmatter)) {
      noteKeys.add(key)
      const lower = key.toLowerCase()
      if (typeof value === 'string' && value !== '') withText.add(lower)
      if (value !== null && value !== undefined && !inferred.get(lower)) inferred.set(lower, valueWidget(value))
    }
  }
  for (const [key, widget] of inferred) if (widget === 'number' && withText.has(key)) inferred.set(key, 'text')
  const corpus = { sources, realm: createRealm(sources), inferred, noteKeys: [...noteKeys] }
  corpora.set(entries, corpus)
  return corpus
}

const frontmatterKeys = new WeakMap<BaseFileSource, Map<string, string>>()
/** The first frontmatter key of a file that matches `lower` without regard to case. */
function frontmatterKey(source: BaseFileSource, lower: string): string | undefined {
  let keys = frontmatterKeys.get(source)
  if (!keys) {
    keys = new Map()
    for (const key of Object.keys(source.frontmatter)) { const folded = key.toLowerCase(); if (!keys.has(folded)) keys.set(folded, key) }
    frontmatterKeys.set(source, keys)
  }
  return keys.get(lower)
}

/** A text key two group values share only when every comparison treats them alike; other values have none. */
function exactGroupKey(value: Value): string | null {
  switch (value.constructor) {
    case StringValue: return (value as StringValue).data
    case NumberValue: { const data = (value as NumberValue).data; return Object.is(data, -0) ? '-0' : String(data) }
    case BooleanValue: return String((value as BooleanValue).data)
    case NullValue: return ''
    case DateValue: return `${(value as DateValue).date.getTime()}:${(value as DateValue).time}`
  }
  return null
}

const FORMULA_TYPE_ROWS = 1000
const FORMULA_TYPE_SAMPLES = 50

export function evaluateBase(content: string, relPath: string, entries: readonly IndexEntry[], thisPath?: string, options: EvaluateOptions = {}): BaseEvaluation {
  const steps = evaluationSteps(content, relPath, entries, thisPath, options)
  for (;;) {
    const step = steps.next()
    if (step.done) return step.value
  }
}

/**
 * `evaluateBase` in steps: the generator pauses every few hundred rows so a caller can spread a large base over several
 * tasks and keep its frame answering. Running it to the end gives exactly what `evaluateBase` returns.
 */
export function* evaluationSteps(content: string, relPath: string, entries: readonly IndexEntry[], thisPath?: string, options: EvaluateOptions = {}): Generator<void, BaseEvaluation, void> {
  const name = basename(relPath).replace(/\.[^.]+$/, '')
  const issues: string[] = []
  let parsed: unknown
  try {
    const document = parseDocument(content)
    if (document.errors.length) throw document.errors[0]
    parsed = document.toJS({ maxAliasCount: 100 }) as unknown
  } catch (error) {
    return { name, views: [], issues: [(error as Error).message], parseError: true }
  }
  if (parsed === null || parsed === undefined) parsed = {}
  if (!isRecord(parsed)) return { name, views: [], issues: ['Base file must contain a YAML object'] }
  const config = parsed

  const today = options.today ?? new Date()
  const { sources, realm, inferred, noteKeys } = yield* corpusOf(entries)
  const properties = isRecord(config.properties)
    ? Object.fromEntries(Object.entries(config.properties).map(([key, value]) => [normalizePropertyId(key), value]))
    : {}
  const formulaDefs = isRecord(config.formulas) ? Object.fromEntries(Object.entries(config.formulas).filter(([, v]) => typeof v === 'string')) as Record<string, string> : {}
  const summaryDefs = isRecord(config.summaries) ? Object.fromEntries(Object.entries(config.summaries).filter(([, v]) => typeof v === 'string')) as Record<string, string> : {}
  const propertyTypes = options.propertyTypes ?? {}

  const thisTarget = thisPath ?? relPath
  const thisEntry = HIDDEN_PATH.test(thisTarget) ? entries.find((entry) => entry.relPath === thisTarget) : undefined
  const thisSource = (thisEntry ? fileSource(thisEntry) : sources.find((source) => source.path === thisTarget)) ?? { path: thisTarget, ctime: 0, mtime: 0, size: 0, frontmatter: {}, links: [], embeds: [], inlineTags: [] }
  const makeScope = (source: BaseFileSource, thisScope: Scope | null): Scope => {
    // Most rows never evaluate a formula, so the per-row cache is made on first use.
    let cache: Map<string, Value> | undefined
    let evaluating: Set<string> | undefined
    let scope: Scope | null = null
    const formula = (key: string): Value => {
      const match = Object.hasOwn(formulaDefs, key) ? key : Object.keys(formulaDefs).find((candidate) => candidate.toLowerCase() === key.toLowerCase())
      if (!match) return new ErrorValue(`Cannot find formula "${key}"`)
      const cached = cache?.get(match)
      if (cached) return cached
      if (evaluating?.has(match)) return new ErrorValue(`Circular reference in formula "${match}"`)
      ;(evaluating ??= new Set()).add(match)
      const value = evaluateValue(formulaDefs[match], scope!)
      evaluating.delete(match)
      ;(cache ??= new Map()).set(match, value)
      return value
    }
    scope = rowScope(source, realm, today, formula, thisScope)
    return scope
  }
  const thisScope = makeScope(thisSource, null)
  const rows: Row[] = []
  for (const source of sources) {
    rows.push({ source, scope: makeScope(source, thisScope), values: new Map() })
    if (rows.length % STEP === 0) yield
  }
  /** `rows` filtered by `filter`, pausing between steps. */
  function* matching(rows: Row[], filter: unknown, errors: BaseFilterError[]): Generator<void, Row[], void> {
    const out: Row[] = []
    for (let index = 0; index < rows.length; index++) {
      if (evalFilter(filter, rows[index].scope, errors)) out.push(rows[index])
      if (index % STEP === STEP - 1) yield
    }
    return out
  }
  const valueOf = (row: Row, id: string): Value => {
    const cached = row.values.get(id)
    if (cached) return cached
    const { type, name: key } = splitPropertyId(id)
    let value: Value
    try {
      if (type === 'formula') value = row.scope.identifier('formula').access(key) ?? NULL
      else if (type === 'file') value = row.scope.identifier('file').access(key) ?? NULL
      else value = row.scope.identifier('note').access(key) ?? NULL
    } catch (error) {
      value = new ErrorValue((error as Error).message)
    }
    row.values.set(id, value)
    return value
  }

  const assigned = new Map<string, string>()
  for (const [key, widget] of Object.entries(propertyTypes)) assigned.set(key.toLowerCase(), widget === 'list' ? 'multitext' : widget)
  for (const [key, widget] of Object.entries(RESERVED_WIDGETS)) assigned.set(key, widget)
  const widgetOf = (key: string): string => assigned.get(key.toLowerCase()) ?? inferred.get(key.toLowerCase()) ?? 'text'
  const allProperties = new Set<string>([
    ...noteKeys.map((key) => `note.${key}`),
    ...FILE_PROPERTIES,
    ...Object.keys(formulaDefs).map((key) => `formula.${key}`),
  ])

  const labelOf = (id: string): string => {
    const entry = properties[id]
    if (isRecord(entry) && typeof entry.displayName === 'string' && entry.displayName) return entry.displayName
    if (Object.hasOwn(FILE_LABELS, id)) return FILE_LABELS[id]
    return splitPropertyId(id).name
  }
  const valueTypes = new Map<string, BaseColumn['valueType']>()
  const valueTypeOf = (id: string): BaseColumn['valueType'] => {
    if (valueTypes.has(id)) return valueTypes.get(id)
    const seen = new Set<BaseColumn['valueType'] | 'other'>()
    let samples = 0
    for (const row of baseRows.slice(0, FORMULA_TYPE_ROWS)) {
      const value = valueOf(row, id)
      if (value instanceof NullValue || value instanceof ErrorValue) continue
      seen.add(value instanceof NumberValue ? 'number' : value instanceof DateValue ? 'date' : value instanceof BooleanValue ? 'checkbox' : value instanceof ListValue ? 'list' : value instanceof StringValue ? 'text' : 'other')
      if (++samples >= FORMULA_TYPE_SAMPLES) break
    }
    const type = seen.has('other') || !seen.size ? undefined : seen.size === 1 ? [...seen][0] as BaseColumn['valueType'] : 'text'
    valueTypes.set(id, type)
    return type
  }
  const columnOf = (id: string): BaseColumn => {
    const { type, name: key } = splitPropertyId(id)
    if (type === 'note') {
      const widget = widgetOf(key)
      return { key: id, label: labelOf(id), kind: 'note', widget, icon: WIDGET_ICONS[widget] ?? 'text' }
    }
    if (type === 'formula') {
      const valueType = valueTypeOf(id)
      return { key: id, label: labelOf(id), kind: type, icon: 'square-function', ...(valueType ? { valueType } : {}) }
    }
    return { key: id, label: labelOf(id), kind: type, icon: 'info' }
  }

  const rawViews = Array.isArray(config.views) ? config.views : []
  const views: ParsedView[] = []
  rawViews.forEach((raw, index) => {
    if (!isRecord(raw)) { issues.push(`View ${index + 1} has an invalid format.`); return }
    const view = parseView(raw, index, issues)
    if (view) views.push(view)
  })
  if (!views.length && !rawViews.length) views.push({ type: 'table', name: DEFAULT_VIEW_NAME, options: {} })

  const baseErrors: BaseFilterError[] = []
  const baseRows = yield* matching(rows, config.filters, baseErrors)
  let baseProperties: string[] | undefined
  function* propertiesInBase(): Generator<void, string[], void> {
    if (baseProperties) return baseProperties
    const keys = new Set<string>()
    for (let index = 0; index < baseRows.length; index++) {
      if (index % STEP === STEP - 1) yield
      for (const key of Object.keys(baseRows[index].source.frontmatter)) keys.add(`note.${key}`)
    }
    return (baseProperties = [...keys])
  }
  function* summarize(list: Row[], id: string, summaryName: string): Generator<void, BaseCell, void> {
    const values: Value[] = []
    for (const row of list) {
      values.push(valueOf(row, id))
      if (values.length % STEP === 0) yield
    }
    const sample = values.find((value) => !(value instanceof NullValue) && !(value instanceof ErrorValue))
    const formula = Object.hasOwn(summaryDefs, summaryName) ? summaryDefs[summaryName] : summaryFormulasFor(sample)[summaryName]
    if (!formula) return null
    return serializeValue(evaluateValue(formula, summaryScope(values, realm, today)), realm)
  }
  function* summariesFor(list: Row[], view: ParsedView): Generator<void, Record<string, BaseSummary> | undefined, void> {
    if (!view.summaries) return undefined
    const out: Record<string, BaseSummary> = {}
    for (const [id, summaryName] of Object.entries(view.summaries)) out[id] = { name: summaryName, value: yield* summarize(list, id, summaryName) }
    return out
  }

  const focus = options.view === undefined ? -1 : Math.min(Math.max(0, options.view), views.length - 1)
  const evaluated: BaseEvaluatedView[] = []
  for (const [viewIndex, view] of views.entries()) {
    const known = ['table', 'cards', 'list', 'map', 'kanban', 'calendar'].includes(view.type)
    if (focus >= 0 && viewIndex !== focus) {
      evaluated.push({
        type: known ? (view.type as BaseEvaluatedView['type']) : 'unsupported', name: view.name, columns: [], rows: [], options: view.options, sort: view.sort ?? [],
        groupBy: view.groupBy, limit: view.limit, filters: view.filters, order: view.order ?? null, available: [], deferred: true,
      })
      continue
    }
    const viewErrors: BaseFilterError[] = []
    let matched = view.filters === undefined ? baseRows.slice() : yield* matching(baseRows, view.filters, viewErrors)
    let rules = (view.sort ?? []).filter((rule) => allProperties.has(rule.property))
    if (!rules.length) rules = [{ property: 'file.name', direction: 'ASC' }]
    const compareRows = (a: Row, b: Row, index = 0): number => {
      if (index >= rules.length) return 0
      const rule = rules[index]
      const result = compareForSort(valueOf(a, rule.property), valueOf(b, rule.property))
      if (result === 'nullA') return 1
      if (result === 'nullB') return -1
      if (result === 0) return compareRows(a, b, index + 1)
      return rule.direction === 'ASC' ? result : -result
    }
    // The first rule's values are read once per row up front; later rules only break its ties.
    const first = rules[0]
    const keyed: Array<{ row: Row; key: Value }> = []
    for (const row of matched) {
      keyed.push({ row, key: valueOf(row, first.property) })
      if (keyed.length % STEP === 0) yield
    }
    keyed.sort((a, b) => {
      const result = compareForSort(a.key, b.key)
      if (result === 'nullA') return 1
      if (result === 'nullB') return -1
      if (result === 0) return compareRows(a.row, b.row, 1)
      return first.direction === 'ASC' ? result : -result
    })
    yield
    matched = keyed.map((item) => item.row)
    if (view.limit && matched.length > view.limit) matched = matched.slice(0, view.limit)

    const order = (view.order ?? ['file.name']).filter((id) => splitPropertyId(id).type !== 'file' || FILE_PROPERTIES.includes(id))
    const keys = new Set([...order, 'file.name', 'file.path', 'file.ext'])
    if (view.groupBy) keys.add(view.groupBy.property)
    for (const option of ['image', 'coordinates', 'markerIcon', 'markerColor', 'startDate', 'endDate']) if (typeof view.options[option] === 'string' && view.options[option]) keys.add(normalizePropertyId(view.options[option] as string))
    const notes = [...keys].flatMap((key) => {
      const { type, name: property } = splitPropertyId(key)
      return type === 'note' ? [{ key, property, lower: property.toLowerCase(), widget: widgetOf(property), assigned: assigned.get(property.toLowerCase()) }] : []
    })
    // Cells, raw values and widgets are worked out when a row is first shown, searched or exported, not for every row up front.
    const toRow = (row: Row): BaseRow => {
      let cells: Record<string, BaseCell> | undefined
      let meta: { raw: Record<string, unknown>; widgets: Record<string, string> } | undefined
      const describe = (): { raw: Record<string, unknown>; widgets: Record<string, string> } => {
        const raw: Record<string, unknown> = {}
        const widgets: Record<string, string> = {}
        for (const note of notes) {
          const rawKey = frontmatterKey(row.source, note.lower)
          const value = rawKey === undefined ? undefined : row.source.frontmatter[rawKey]
          raw[note.key] = value
          widgets[note.key] = cellWidget(note.property, value, note.widget, note.assigned)
        }
        return { raw, widgets }
      }
      return {
        id: row.source.path,
        get cells() {
          if (!cells) {
            cells = {}
            for (const key of keys) cells[key] = serializeValue(valueOf(row, key), realm)
          }
          return cells
        },
        get raw() { return (meta ??= describe()).raw },
        get widgets() { return (meta ??= describe()).widgets },
        hasFrontmatter: /\.md$/i.test(row.source.path),
      }
    }

    let groups: BaseGroup[] | undefined
    let ordered = matched
    if (view.groupBy) {
      const property = view.groupBy.property
      const buckets: Array<{ key: Value; rows: Row[] }> = []
      // A value equal in type and data to one already placed goes to the same bucket; only other values scan the buckets.
      const placed = new Map<unknown, Map<string, { key: Value; rows: Row[] }>>()
      for (const [index, row] of matched.entries()) {
        if (index % STEP === STEP - 1) yield
        const key = valueOf(row, property)
        const exact = exactGroupKey(key)
        let byData = exact === null ? undefined : placed.get(key.constructor)
        let bucket = exact === null ? undefined : byData?.get(exact)
        if (!bucket || !looseEquals(bucket.key, key)) bucket = buckets.find((candidate) => looseEquals(candidate.key, key))
        if (bucket) bucket.rows.push(row)
        else buckets.push(bucket = { key, rows: [row] })
        if (exact !== null) {
          if (!byData) placed.set(key.constructor, byData = new Map())
          if (!byData.has(exact)) byData.set(exact, bucket)
        }
      }
      const direction = view.groupBy.direction === 'ASC' ? 1 : -1
      buckets.sort((a, b) => compareGroupKeys(a.key, b.key, direction))
      const empty = buckets.findIndex((bucket) => strictEquals(bucket.key, NULL))
      if (empty >= 0 && empty < buckets.length - 1) buckets.push(...buckets.splice(empty, 1))
      if (view.type === 'kanban' && Array.isArray(view.options.groupOrder)) {
        const wanted = [...new Set(view.options.groupOrder.map((value) => (value === null || value === undefined ? '' : String(value))))]
        const label = (key: Value): string => cellText(serializeValue(key, realm))
        const listed = wanted.map((name) => buckets.find((bucket) => label(bucket.key) === name) ?? (name ? { key: new StringValue(name) as Value, rows: [] } : null)).filter((bucket): bucket is { key: Value; rows: Row[] } => bucket !== null)
        buckets.splice(0, buckets.length, ...listed, ...buckets.filter((bucket) => !listed.includes(bucket)))
      }
      ordered = buckets.flatMap((bucket) => bucket.rows)
      groups = []
      for (const bucket of buckets) {
        groups.push({
          key: serializeValue(bucket.key, realm),
          property,
          count: bucket.rows.length,
          rowIds: bucket.rows.map((row) => row.source.path),
          summaries: yield* summariesFor(bucket.rows, view),
        })
      }
    }
    const shown: BaseRow[] = []
    for (const row of ordered) {
      shown.push(toRow(row))
      if (shown.length % STEP === 0) yield
    }

    evaluated.push({
      type: known ? (view.type as BaseEvaluatedView['type']) : 'unsupported',
      name: view.name,
      columns: order.map(columnOf),
      rows: shown,
      groups,
      summaries: yield* summariesFor(matched, view),
      options: view.options,
      sort: view.sort ?? [],
      groupBy: view.groupBy,
      limit: view.limit,
      filters: view.filters,
      filterError: viewErrors[0] ?? baseErrors[0],
      order: view.order ?? null,
      message: known ? undefined : uiText('auto.bcc787f575f5', { p0: view.type }),
      available: [...allProperties].map(columnOf),
      baseProperties: yield* propertiesInBase(),
    })
  }

  return { name, views: evaluated, issues }
}

/** Summarise raw values with a built-in or custom summary formula. */
export function summarizeValues(values: unknown[], kind: string, definitions: Record<string, string> = {}): BaseCell {
  const typed = values.map((value) => (typeof value === 'string' ? DateValue.parse(value) ?? fromJS(value === '' ? null : value) : fromJS(value)))
  const sample = typed.find((value) => !(value instanceof NullValue))
  const formula = Object.hasOwn(definitions, kind) ? definitions[kind] : summaryFormulasFor(sample)[kind]
  if (!formula) return null
  const realm: BaseRealm = { resolve: () => null, backlinks: () => [] }
  return serializeValue(evaluateValue(formula, summaryScope(typed, realm, new Date())), realm)
}

/** Text a note-property cell shows: the raw frontmatter value through its widget. */
export function rawCellText(widget: string, raw: unknown): string | string[] {
  if (raw === null || raw === undefined) return widget === 'multitext' || widget === 'tags' || widget === 'aliases' ? [] : ''
  switch (widget) {
    case 'checkbox': return raw === true ? '[x]' : '[ ]'
    case 'multitext': case 'aliases': return (Array.isArray(raw) ? raw : [raw]).filter((item) => item != null).map(String)
    case 'tags': return (Array.isArray(raw) ? raw : [raw]).filter((item) => item != null).map((tag) => String(tag).replace(/^#/, ''))
    case 'text': case 'number': case 'date': case 'datetime': return typeof raw === 'string' ? raw : typeof raw === 'number' ? numberDisplay(raw) : JSON.stringify(raw)
  }
  return JSON.stringify(raw)
}
