// Typed values and the evaluator for base formulas and filters. Values carry
// their own type (String, Number, Boolean, List, Object, Date, Duration, Link,
// URL, File, Tag, Image, HTML, Icon, RegExp, Null); method lookup walks the type
// chain, arguments are type-checked, and failures surface as error values.

import moment from 'moment'
import { parseExpression as parse, type Node } from './parser'
import { linearRegex, linearReplace, linearSplit, linearTest } from './regex'
import {
  BaseEvalError, DIFF_UNITS, deviation, addMonths, calendarDate, isCalendarDay, MAX_ITEMS, MAX_REPEAT, PERIOD_UNITS, addBusinessDays, businessDaysBetween, dateDiff, endOf, isoWeek, startOf, unitName, MAX_TEXT, clean, gcd, invalidArgument, lcm, numberRange, pad as padText, quantile, roundSignificant, roundTo, showArgument, slugify, titleCase, truncate, variance, words,
} from './library'

export { BaseEvalError }

// ---- Value classes ----------------------------------------------------------

export abstract class Value {
  static typeName = 'Any'
  get typeName(): string { return (this.constructor as typeof Value).typeName }
  abstract toString(): string
  isTruthy(): boolean { return false }
  equals(_other: Value): boolean { return false }
  looseEquals(_other: Value): boolean { return false }
  access(_name: string): Value | null { return null }
}

export class ErrorValue extends Value {
  static typeName = 'Error'
  constructor(readonly message: string) { super() }
  toString(): string { return `Error: ${this.message}` }
}

export class NullValue extends Value {
  static typeName = 'Null'
  static readonly value = new NullValue()
  toString(): string { return 'null' }
  equals(): boolean { return true }
}
export const NULL = NullValue.value

abstract class ObjectLike extends Value {}

abstract class Primitive<T> extends ObjectLike {
  static typeName = 'Primitive'
  constructor(readonly data: T) { super() }
  toString(): string { return String(this.data) }
  isTruthy(): boolean { return Boolean(this.data) }
  equals(other: Value): boolean { return other instanceof Primitive && this.data === other.data }
  // eslint-disable-next-line eqeqeq
  looseEquals(other: Value): boolean { return other instanceof Primitive && this.data == other.data }
}

export class StringValue extends Primitive<string> {
  static typeName = 'String'
  toString(): string { return this.data }
  access(name: string): Value | null { return name.toLowerCase() === 'length' ? new NumberValue(this.data.length) : null }
}

export class NumberValue extends Primitive<number> {
  static typeName = 'Number'
}

export class BooleanValue extends Primitive<boolean> {
  static typeName = 'Boolean'
}

type Lazy = (key: string | number, raw: unknown) => Value

/** Full lengths of frontmatter lists the host shortened before sending them. */
export const listTotals = new WeakMap<unknown[], number>()

export class ListValue extends ObjectLike {
  static typeName = 'List'
  lazy: Lazy = (_key, raw) => fromJS(raw)
  /** The list's full length when only its first items were sent. */
  total?: number
  constructor(readonly data: unknown[]) { super() }
  length(): number { return this.data.length }
  get(index: number): Value {
    const raw = this.data[index]
    if (raw === null || raw === undefined) return NULL
    if (raw instanceof Value) return raw
    const value = this.lazy(index, raw)
    this.data[index] = value
    return value
  }
  values(): Value[] { return this.data.map((_, index) => this.get(index)) }
  numbers(): number[] {
    const out: number[] = []
    for (const item of this.data) {
      if (typeof item === 'number') out.push(item)
      else if (item instanceof NumberValue) out.push(item.data)
    }
    return out
  }
  dates(): Date[] {
    const out: Date[] = []
    for (const item of this.data) {
      const date = typeof item === 'string' ? DateValue.parse(item) : item instanceof StringValue ? DateValue.parse(item.data) : item instanceof DateValue ? item : null
      if (date) out.push(date.date)
    }
    return out
  }
  toString(): string { return this.join(', ').data }
  isTruthy(): boolean { return this.data.length > 0 }
  includes(value: Value): boolean {
    for (let i = 0; i < this.data.length; i++) if (looseEquals(value, this.get(i))) return true
    return false
  }
  private compare(other: ListValue, test: (a: Value, b: Value) => boolean): boolean {
    if (this.data === other.data) return true
    if (this.data.length !== other.data.length) return false
    for (let i = 0; i < this.data.length; i++) if (this.data[i] !== other.data[i] && !test(this.get(i), other.get(i))) return false
    return true
  }
  equals(other: Value): boolean { return other instanceof ListValue && this.compare(other, strictEquals) }
  looseEquals(other: Value): boolean {
    return other instanceof ListValue ? this.compare(other, looseEquals) : this.data.length === 1 && looseEquals(this.get(0), other)
  }
  access(name: string): Value | null { return name.toLowerCase() === 'length' ? new NumberValue(this.total ?? this.data.length) : null }
  derive(items: unknown[]): ListValue {
    const list = new ListValue(items)
    list.lazy = this.lazy
    return list
  }
  join(separator: string): StringValue {
    const parts: string[] = []
    for (let i = 0; i < this.data.length; i++) {
      const raw = this.data[i]
      parts.push(typeof raw === 'string' || typeof raw === 'boolean' || typeof raw === 'number' ? String(raw) : this.get(i).toString())
    }
    return new StringValue(parts.join(separator))
  }
  sum(): Value {
    const numbers = this.numbers()
    return numbers.length ? new NumberValue(numbers.reduce((a, b) => a + b, 0)) : NULL
  }
  mean(): Value {
    const sum = this.sum()
    if (!(sum instanceof NumberValue)) return NULL
    const count = this.length()
    return new NumberValue(Number.isFinite(sum.data) ? sum.data / count : this.numbers().reduce((total, value) => total + value / count, 0))
  }
  median(): Value {
    const numbers = this.numbers().sort((a, b) => a - b)
    const n = numbers.length
    if (!n) return NULL
    return new NumberValue(n % 2 === 0 ? (numbers[n / 2] + numbers[n / 2 - 1]) / 2 : numbers[(n - 1) / 2])
  }
  stddev(): Value {
    const result = deviation(this.numbers(), false)
    return result === null ? NULL : new NumberValue(result)
  }
  /** Inline nested lists up to `depth` levels, without recursion; shared sublists cannot grow it past the item cap. */
  flatten(depth = Infinity): ListValue {
    const out: unknown[] = []
    const stack: Array<{ items: unknown[]; index: number; depth: number }> = [{ items: this.data, index: 0, depth: 0 }]
    const limit = Math.max(MAX_ITEMS, this.data.length)
    let visited = 0
    while (stack.length) {
      const top = stack[stack.length - 1]
      if (top.index >= top.items.length) { stack.pop(); continue }
      if (++visited > 10 * limit || out.length >= limit) throw new BaseEvalError(`Invalid argument in "flat": the flattened list has more than ${limit} items.`)
      const item = top.items[top.index++]
      const inner = item instanceof ListValue ? item.data : Array.isArray(item) ? item : null
      if (inner && top.depth < depth) stack.push({ items: inner, index: 0, depth: top.depth + 1 })
      else out.push(item)
    }
    return this.derive(out)
  }
  unique(): ListValue {
    const buckets = new Map<string, Value[]>()
    for (let i = 0; i < this.data.length; i++) {
      const value = this.get(i)
      const key = value.toString()
      const bucket = buckets.get(key)
      if (!bucket) buckets.set(key, [value])
      else if (!bucket.some((item) => strictEquals(value, item))) bucket.push(value)
    }
    return new ListValue([...buckets.values()].flat())
  }
  sort(direction = 1): ListValue {
    const items = this.data.slice()
    const primitive = (value: unknown): unknown => (value instanceof Primitive ? value.data : value instanceof Value ? value.toString() : value)
    items.sort((a, b) => {
      const l = primitive(a)
      const r = primitive(b)
      return (typeof l === 'number' && typeof r === 'number' ? l - r : collate(String(l), String(r))) * direction
    })
    return this.derive(items)
  }
}

export class TagValue extends StringValue {
  readonly lowerTag: string
  constructor(tag: string) {
    super(tag.startsWith('#') ? tag : `#${tag}`)
    this.lowerTag = this.data.toLowerCase()
  }
  tagMatches(value: Value): boolean {
    if (!(value instanceof StringValue)) return false
    const query = value instanceof TagValue ? value.lowerTag : (value.data.startsWith('#') ? value.data : `#${value.data}`).toLowerCase()
    return this.lowerTag.startsWith(query) && (this.lowerTag.length === query.length || this.lowerTag.charAt(query.length) === '/')
  }
}

export class TagsValue extends ListValue {
  constructor(tags: string[]) { super(tags.map((tag) => new TagValue(tag))) }
  includes(value: Value): boolean { return this.values().some((tag) => tag instanceof TagValue && tag.tagMatches(value)) }
}

export class ObjectValue extends ObjectLike {
  static typeName = 'Object'
  lazy: Lazy = (_key, raw) => fromJS(raw)
  constructor(readonly data: Record<string, unknown>) { super() }
  get(key: string): Value {
    if (!Object.hasOwn(this.data, key)) return NULL
    const raw = this.data[key]
    if (raw instanceof Value) return raw
    const value = this.lazy(key, raw)
    this.data[key] = value
    return value
  }
  getInsensitive(key: string): Value { return this.get(insensitiveKey(this.data, key)) }
  keys(): string[] { return Object.keys(this.data) }
  isEmpty(): boolean { return Object.keys(this.data).length === 0 }
  toString(): string {
    const out: Record<string, string> = {}
    for (const key of Object.keys(this.data)) out[key] = this.get(key).toString()
    return JSON.stringify(out)
  }
  isTruthy(): boolean { return !this.isEmpty() }
  equals(other: Value): boolean {
    if (!(other instanceof ObjectValue)) return false
    const keys = Object.keys(this.data)
    if (keys.length !== Object.keys(other.data).length) return false
    return keys.every((key) => Object.hasOwn(other.data, key) && strictEquals(this.get(key), other.get(key)))
  }
  access(name: string): Value | null { return this.getInsensitive(name) }
}

export class RegExpValue extends ObjectLike {
  static typeName = 'RegExp'
  constructor(readonly regexp: RegExp) { super() }
  toString(): string { return this.regexp.toString() }
  isTruthy(): boolean { return true }
}

const pad = (value: number, size = 2): string => String(value).padStart(size, '0')
export const printDate = (date: Date): string => `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
export const printTime = (date: Date): string => `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`

export class DateValue extends ObjectLike {
  static typeName = 'Date'
  constructor(readonly date: Date, readonly time = true) { super() }
  static parse(text: string): DateValue | null {
    const time = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(?:\.\d{1,9})?)?(Z|[+-]\d{2}(:?\d{2})?)?$/.test(text)
    if (!time && !/^\d{4}-\d{2}-\d{2}$/.test(text)) return null
    if (!isCalendarDay(+text.slice(0, 4), +text.slice(5, 7), +text.slice(8, 10))) return null
    const date = time ? new Date(text) : calendarDate(+text.slice(0, 4), +text.slice(5, 7), +text.slice(8, 10))
    return date && !Number.isNaN(date.getTime()) ? new DateValue(date, time) : null
  }
  isValid(): boolean { return !Number.isNaN(this.date.getTime()) }
  toString(): string {
    if (!this.isValid()) return 'Invalid date'
    return this.time ? `${printDate(this.date)}T${printTime(this.date)}` : printDate(this.date)
  }
  dateOnly(): DateValue { return this.time ? new DateValue(new Date(`${printDate(this.date)}T00:00:00`), false) : this }
  isTruthy(): boolean { return true }
  equals(other: Value): boolean { return other instanceof DateValue && this.time === other.time && this.date.getTime() === other.date.getTime() }
  looseEquals(other: Value): boolean {
    let value = other
    if (value instanceof StringValue) value = DateValue.parse(value.data) ?? value
    if (!(value instanceof DateValue)) return false
    return this.time && value.time ? this.date.getTime() === value.date.getTime() : this.dateOnly().date.getTime() === value.dateOnly().date.getTime()
  }
  access(name: string): Value | null {
    const d = this.date
    switch (name.toLowerCase()) {
      case 'year': return new NumberValue(d.getFullYear())
      case 'month': return new NumberValue(d.getMonth() + 1)
      case 'day': return new NumberValue(d.getDate())
      case 'hour': return new NumberValue(d.getHours())
      case 'minute': return new NumberValue(d.getMinutes())
      case 'second': return new NumberValue(d.getSeconds())
      case 'millisecond': return new NumberValue(d.getMilliseconds())
      case 'timestamp': return new NumberValue(d.getTime())
    }
    return null
  }
}

export class RelativeDateValue extends ObjectLike {
  static typeName = 'Relative'
  constructor(readonly date: Date, readonly time: boolean) { super() }
  toString(): string { return moment(this.date).locale('en').fromNow() }
  isTruthy(): boolean { return true }
}

export class DurationValue extends ObjectLike {
  static typeName = 'Duration'
  constructor(
    readonly years: number, readonly months: number, readonly days: number, readonly hours: number,
    readonly minutes: number, readonly seconds: number, readonly milliseconds: number,
  ) { super() }
  static fromMilliseconds(ms: number): DurationValue { return new DurationValue(0, 0, 0, 0, 0, 0, ms) }
  static parse(text: string): DurationValue | null {
    const iso = /P(?:([.,\d]+)Y)?(?:([.,\d]+)M)?(?:([.,\d]+)W)?(?:([.,\d]+)D)?T(?:([.,\d]+)H)?(?:([.,\d]+)M)?(?:([.,\d]+)S)?/.exec(text)
    if (iso) {
      const int = (part: string | undefined): number => (part === undefined ? 0 : parseInt(part))
      return new DurationValue(int(iso[1]), int(iso[2]), 7 * int(iso[3]) + int(iso[4]), int(iso[5]), int(iso[6]), int(iso[7]), 0)
    }
    const simple = /^(-?\d+) ?([dhmswMy]|ms|(?:second|minute|hour|day|week|month|year)[s]?)$/.exec(text)
    if (!simple) return null
    const n = parseFloat(simple[1])
    const unit = simple[2]
    if (['y', 'year', 'years'].includes(unit)) return new DurationValue(n, 0, 0, 0, 0, 0, 0)
    if (['M', 'month', 'months'].includes(unit)) return new DurationValue(0, n, 0, 0, 0, 0, 0)
    if (['w', 'week', 'weeks'].includes(unit)) return new DurationValue(0, 0, 7 * n, 0, 0, 0, 0)
    if (['d', 'day', 'days'].includes(unit)) return new DurationValue(0, 0, n, 0, 0, 0, 0)
    if (['h', 'hour', 'hours'].includes(unit)) return new DurationValue(0, 0, 0, n, 0, 0, 0)
    if (['m', 'minute', 'minutes'].includes(unit)) return new DurationValue(0, 0, 0, 0, n, 0, 0)
    if (['s', 'second', 'seconds'].includes(unit)) return new DurationValue(0, 0, 0, 0, 0, n, 0)
    if (unit === 'ms') return new DurationValue(0, 0, 0, 0, 0, 0, n)
    return null
  }
  toString(): string {
    return moment.duration({ years: this.years, months: this.months, days: this.days, hours: this.hours, minutes: this.minutes, seconds: this.seconds, milliseconds: this.milliseconds }).locale('en').humanize()
  }
  isTruthy(): boolean { return [this.years, this.months, this.days, this.hours, this.minutes, this.seconds, this.milliseconds].some((part) => part !== 0) }
  equals(other: Value): boolean {
    return other instanceof DurationValue && this.years === other.years && this.months === other.months && this.days === other.days &&
      this.hours === other.hours && this.minutes === other.minutes && this.seconds === other.seconds && this.milliseconds === other.milliseconds
  }
  looseEquals(other: Value): boolean {
    let value = other
    if (value instanceof StringValue) value = DurationValue.parse(value.data) ?? value
    return value instanceof DurationValue && this.getMilliseconds() === value.getMilliseconds()
  }
  addToDate(value: DateValue, subtract = false): DateValue {
    const sign = subtract ? -1 : 1
    const out = new Date(value.date)
    let time = value.time
    const months = Math.trunc(this.years) * 12 + Math.trunc(this.months)
    if (months) out.setTime(addMonths(out, sign * months).getTime())
    if (this.days) out.setDate(out.getDate() + sign * this.days)
    if (this.hours) { out.setHours(out.getHours() + sign * this.hours); time = true }
    if (this.minutes) { out.setMinutes(out.getMinutes() + sign * this.minutes); time = true }
    if (this.seconds) { out.setSeconds(out.getSeconds() + sign * this.seconds); time = true }
    if (this.milliseconds) { out.setMilliseconds(out.getMilliseconds() + sign * this.milliseconds); time = true }
    return new DateValue(out, time)
  }
  getMilliseconds(now = new Date()): number {
    const base = new DateValue(now)
    return this.addToDate(base).date.getTime() - base.date.getTime()
  }
  access(name: string): Value | null {
    const unit = name.toLowerCase()
    if (!['years', 'months', 'weeks', 'days', 'hours', 'minutes', 'seconds', 'milliseconds'].includes(unit)) return null
    const base = new DateValue(new Date())
    return new NumberValue(moment(this.addToDate(base).date).diff(base.date, unit as moment.unitOfTime.Diff, true))
  }
  scale(factor: number): DurationValue {
    return new DurationValue(this.years * factor, this.months * factor, this.days * factor, this.hours * factor, this.minutes * factor, this.seconds * factor, this.milliseconds * factor)
  }
}

export class UrlValue extends StringValue {
  static typeName = 'URL'
  constructor(data: string, readonly display: Value | null = null) { super(data) }
  equals(other: Value): boolean { return other instanceof UrlValue && this.data === other.data && strictEquals(this.display ?? NULL, other.display ?? NULL) }
}

export class ImageValue extends StringValue {
  static typeName = 'Image'
  toString(): string { return isRealmPath(this.data) ? `![[${this.data}]]` : `![](${this.data})` }
}

export class HtmlValue extends StringValue {
  static typeName = 'HTML'
}

export class IconValue extends StringValue {}

// ---- Files and links ----------------------------------------------------------

/** A realm file as the evaluator sees it. Built by the Base document from the
 *  link index; `links`/`embeds` hold raw link text in document order. */
export interface BaseFileSource {
  path: string
  ctime: number
  mtime: number
  size: number
  frontmatter: Record<string, unknown>
  links: Array<{ link: string; display?: string }>
  embeds: Array<{ link: string; display?: string }>
  inlineTags: string[]
}

export interface BaseRealm {
  resolve(linktext: string, sourcePath: string): BaseFileSource | null
  backlinks(file: BaseFileSource): BaseFileSource[]
}

const basenameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
const extOf = (path: string): string => {
  const name = basenameOf(path)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1) : ''
}
export const shortName = (path: string): string => {
  const name = basenameOf(path)
  return extOf(path).toLowerCase() === 'md' ? name.slice(0, -3) : name
}
const folderOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '/')

export class FileValue extends ObjectLike {
  static typeName = 'File'
  private cache: Record<string, Value> = {}
  constructor(readonly file: BaseFileSource, readonly realm: BaseRealm) { super() }
  toString(): string { return this.file.path }
  isTruthy(): boolean { return true }
  equals(other: Value): boolean { return other instanceof FileValue && other.file === this.file }
  looseEquals(other: Value): boolean { return other instanceof StringValue && this.file.path === other.data }
  links(): ListValue {
    return (this.cache.links ??= new ListValue([...this.file.links, ...this.file.embeds].map((ref) => new LinkValue(ref.link, this.file.path, ref.display ? new StringValue(ref.display) : null, this.realm)))) as ListValue
  }
  embeds(): ListValue {
    return (this.cache.embeds ??= new ListValue(this.file.embeds.map((ref) => new LinkValue(ref.link, this.file.path, ref.display ? new StringValue(ref.display) : null, this.realm)))) as ListValue
  }
  backlinks(): ListValue {
    return (this.cache.backlinks ??= new ListValue(this.realm.backlinks(this.file).map((source) => new LinkValue(source.path, '', new StringValue(shortName(source.path)), this.realm)))) as ListValue
  }
  tags(): TagsValue {
    return (this.cache.tags ??= new TagsValue([...new Set([...this.file.inlineTags, ...frontmatterTags(this.file.frontmatter)])])) as TagsValue
  }
  properties(): ObjectValue {
    return (this.cache.properties ??= frontmatterObject(this.file.frontmatter, this.file.path, this.realm)) as ObjectValue
  }
  access(name: string): Value | null {
    const f = this.file
    switch (name.toLowerCase()) {
      case 'file': return this
      case 'name': return new StringValue(shortName(f.path))
      case 'basename': {
        const name = basenameOf(f.path)
        const dot = name.lastIndexOf('.')
        return new StringValue(dot > 0 ? name.slice(0, dot) : name)
      }
      case 'fullname': return new StringValue(basenameOf(f.path))
      case 'path': return new StringValue(f.path)
      case 'folder': return new StringValue(folderOf(f.path))
      case 'ext': return new StringValue(extOf(f.path))
      case 'ctime': return new DateValue(new Date(f.ctime))
      case 'mtime': return new DateValue(new Date(f.mtime))
      case 'size': return new NumberValue(f.size)
      case 'links': return this.links()
      case 'embeds': return this.embeds()
      case 'backlinks': return this.backlinks()
      case 'tags': return this.tags()
      case 'properties': return this.properties()
    }
    return null
  }
}

export class LinkValue extends StringValue {
  static typeName = 'Link'
  constructor(data: string, readonly sourcePath: string, readonly display: Value | null, readonly realm: BaseRealm) { super(data) }
  static parse(text: string, sourcePath: string, realm: BaseRealm): LinkValue | null {
    if (!text.startsWith('[[') || !text.endsWith(']]')) return null
    let inner = text.slice(2, -2)
    let display: Value | null = null
    const pipe = inner.lastIndexOf('|')
    if (pipe !== -1) { display = new StringValue(inner.slice(pipe + 1)); inner = inner.slice(0, pipe) }
    return new LinkValue(inner, sourcePath, display, realm)
  }
  resolve(): BaseFileSource | null { return this.realm.resolve(stripSubpath(this.data), this.sourcePath) }
  toString(): string { return `[[${this.data}${this.display ? `|${this.display.toString()}` : ''}]]` }
  isTruthy(): boolean { return true }
  equals(other: Value): boolean { return other instanceof LinkValue && this.data === other.data && this.sourcePath === other.sourcePath && strictEquals(this.display ?? NULL, other.display ?? NULL) }
  looseEquals(other: Value): boolean {
    if (other instanceof LinkValue) {
      const a = this.resolve()
      const b = other.resolve()
      return a && b ? a === b : this.data === other.data
    }
    if (other instanceof StringValue) {
      const parsed = LinkValue.parse(other.data, '', this.realm)
      if (parsed) return this.looseEquals(parsed)
    }
    return other instanceof FileValue && this.resolve() === other.file
  }
}

const stripSubpath = (link: string): string => (link.includes('#') ? link.slice(0, link.indexOf('#')) : link)
const isRealmPath = (value: string): boolean => !/^[a-z][a-z0-9+.-]*:/i.test(value)
const isUrl = (value: string): boolean => {
  if (!value || value.includes(' ') || !value.includes(':')) return false
  try { new URL(value); return true } catch { return false }
}
const isUrlLike = (value: string): boolean => {
  if (!value || !value.includes(':')) return false
  try { new URL(value); return true } catch { return false }
}

export function frontmatterTags(frontmatter: Record<string, unknown>): string[] {
  const key = Object.keys(frontmatter).find((name) => /^tags$/i.test(name))
  if (!key) return []
  const raw = frontmatter[key]
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,\s]+/) : []
  return list.filter((tag): tag is string => typeof tag === 'string' && Boolean(tag) && !tag.includes(' ')).map((tag) => (tag.startsWith('#') ? tag : `#${tag}`))
}

/** Lazily-typed frontmatter object: `tags` become tags, wikilink
 *  strings become links, URLs become URLs and ISO strings become dates, at any
 *  nesting depth. */
export function frontmatterObject(frontmatter: Record<string, unknown>, sourcePath: string, realm: BaseRealm): ObjectValue {
  const object = new ObjectValue({ ...frontmatter })
  const lazy: Lazy = (key, raw) => {
    if (typeof key === 'string' && key.toLowerCase() === 'tags') {
      if (Array.isArray(raw)) return new TagsValue(raw.filter((tag): tag is string => typeof tag === 'string'))
      if (typeof raw === 'string') return new TagsValue([raw])
    }
    if (typeof raw === 'string') {
      const link = LinkValue.parse(raw, sourcePath, realm)
      if (link) return link
      if (isUrl(raw)) return new UrlValue(raw)
      const date = DateValue.parse(raw)
      if (date) return date
    }
    const value = fromJS(raw)
    if (value instanceof ListValue || value instanceof ObjectValue) value.lazy = lazy
    return value
  }
  object.lazy = lazy
  return object
}

// ---- Conversions and comparison ----------------------------------------------

export function fromJS(raw: unknown): Value {
  if (raw === null || raw === undefined || typeof raw === 'function') return NULL
  if (raw instanceof Value) return raw
  if (typeof raw === 'string') return new StringValue(raw)
  if (typeof raw === 'number') return new NumberValue(raw)
  if (typeof raw === 'boolean') return new BooleanValue(raw)
  if (Array.isArray(raw)) {
    const list = new ListValue(raw.slice())
    list.total = listTotals.get(raw)
    return list
  }
  if (raw instanceof Date) return new DateValue(new Date(raw))
  if (raw instanceof RegExp) return new RegExpValue(raw)
  if (typeof raw === 'object') return new ObjectValue({ ...(raw as Record<string, unknown>) })
  return NULL
}

export function strictEquals(a: Value | null, b: Value | null): boolean {
  return a === b || (Boolean(a) && Boolean(b) && a!.constructor === b!.constructor && a!.equals(b!))
}

export function looseEquals(a: Value | null, b: Value | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  if (a.constructor === b.constructor && a.equals(b)) return true
  return a.looseEquals(b) || b.looseEquals(a)
}

export const collate = new Intl.Collator(undefined, { usage: 'sort', sensitivity: 'base', numeric: true }).compare

export function insensitiveKey(record: Record<string, unknown>, key: string): string {
  if (Object.hasOwn(record, key)) return key
  const lower = key.toLowerCase()
  return Object.keys(record).find((name) => name.toLowerCase() === lower) ?? key
}

/** View sort comparator for one property (nulls always last). */
export function compareForSort(a: Value, b: Value): number | 'nullA' | 'nullB' {
  if (a instanceof NullValue && b instanceof NullValue) return 0
  // A missing value sorts last in both directions, also against checkboxes.
  if (a instanceof NullValue) return 'nullA'
  if (b instanceof NullValue) return 'nullB'
  if (a instanceof BooleanValue || b instanceof BooleanValue) return (a.isTruthy() ? 1 : -1) - (b.isTruthy() ? 1 : -1)
  if (a instanceof NumberValue && b instanceof NumberValue) return a.data - b.data
  if (a instanceof DateValue && b instanceof DateValue) return a.date.getTime() - b.date.getTime()
  if (a instanceof DurationValue && b instanceof DurationValue) return a.getMilliseconds() - b.getMilliseconds()
  const text = (value: Value): string => ((value instanceof LinkValue || value instanceof UrlValue) && value.display ? value.display.toString() : value.toString())
  return collate(text(a), text(b))
}

/** Group-heading order: numbers numerically, everything else by
 *  collated display text; the empty group is always last. */
export function compareGroupKeys(a: Value, b: Value, direction: number): number {
  const hasA = !strictEquals(a, NULL)
  const hasB = !strictEquals(b, NULL)
  if (hasA && hasB) {
    if (strictEquals(a, b)) return 0
    if (a instanceof NumberValue && b instanceof NumberValue) return (a.data - b.data) * direction
    return collate(a.toString(), b.toString()) * direction
  }
  return hasA ? 1 : hasB ? -1 : 0
}

// ---- Function registry --------------------------------------------------------

type TypeRef = abstract new (...args: never[]) => Value
interface Param { name: string; types: TypeRef[]; optional?: boolean; variadic?: boolean }
interface Fn { params: Param[]; apply: (ctx: Scope, ...args: Array<Value | null>) => Value; display?: string }

const p = (name: string, ...types: TypeRef[]): Param => ({ name, types })
const opt = (name: string, ...types: TypeRef[]): Param => ({ name, types, optional: true })
const many = (name: string, ...types: TypeRef[]): Param => ({ name, types, variadic: true })
const bool = (value: boolean): BooleanValue => new BooleanValue(value)
const num = (value: number): NumberValue => new NumberValue(value)
const str = (value: string): StringValue => new StringValue(value)

const Any = Value as unknown as TypeRef
const ValueT = ObjectLike as unknown as TypeRef
const S = StringValue as unknown as TypeRef
const N = NumberValue as unknown as TypeRef
const L = ListValue as unknown as TypeRef
const O = ObjectValue as unknown as TypeRef
const D = DateValue as unknown as TypeRef
const F = FileValue as unknown as TypeRef
const K = LinkValue as unknown as TypeRef
const U = UrlValue as unknown as TypeRef
const R = RegExpValue as unknown as TypeRef
const T = TagValue as unknown as TypeRef
const Nul = NullValue as unknown as TypeRef
const B = BooleanValue as unknown as TypeRef

const methods = new Map<TypeRef, Record<string, Fn>>()
const define = (type: TypeRef, name: string, params: Param[], apply: Fn['apply']): void => {
  const table = methods.get(type) ?? {}
  table[name.toLowerCase()] = { params, apply, display: name }
  methods.set(type, table)
}
const globals: Record<string, Fn> = {}
const defineGlobal = (name: string, params: Param[], apply: Fn['apply']): void => { globals[name.toLowerCase()] = { params, apply, display: name } }

define(Any, 'toString', [p('self', Any)], (_c, v) => str(v!.toString()))
define(Any, 'isTruthy', [p('self', Any)], (_c, v) => bool(v!.isTruthy()))
define(Any, 'isType', [p('self', Any), p('type', S)], (_c, v, t) => {
  const wanted = (t as StringValue).data.toLowerCase()
  for (let type: unknown = v!.constructor; type; type = Object.getPrototypeOf(type)) {
    const name = (type as typeof Value).typeName
    if (name && name.toLowerCase() === wanted) return bool(true)
    if (type === Value) break
  }
  return bool(false)
})
define(Nul, 'isEmpty', [p('self', Nul)], () => bool(true))

define(S, 'startsWith', [p('self', S), p('query', S)], (_c, s, q) => bool((s as StringValue).data.startsWith((q as StringValue).data)))
define(S, 'endsWith', [p('self', S), p('query', S)], (_c, s, q) => bool((s as StringValue).data.endsWith((q as StringValue).data)))
define(S, 'trim', [p('self', S)], (_c, s) => {
  const value = s as StringValue
  const trimmed = value.data.trim()
  return trimmed === value.data ? value : str(trimmed)
})
define(S, 'title', [p('self', S)], (_c, s) => str((s as StringValue).data.split(' ').map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()).join(' ')))
define(S, 'isEmpty', [p('self', S)], (_c, s) => bool((s as StringValue).data.length === 0))
define(S, 'replace', [p('value', S), p('pattern', S, R), p('replacement', S)], (_c, s, pattern, replacement) => {
  const value = s as StringValue
  const to = (replacement as StringValue).data
  if (pattern instanceof RegExpValue) {
    const linear = linearRegex(pattern.regexp)
    if (linear) return str(linearReplace(linear, value.data, to))
    pattern.regexp.lastIndex = 0
    return str(value.data.replace(pattern.regexp, to))
  }
  const from = (pattern as StringValue).data
  return from === '' ? value : str(value.data.split(from).join(to))
})
define(S, 'reverse', [p('self', S)], (_c, s) => str((s as StringValue).data.split('').reverse().join('')))
define(S, 'lower', [p('self', S)], (_c, s) => str((s as StringValue).data.toLowerCase()))
define(S, 'upper', [p('self', S)], (_c, s) => str((s as StringValue).data.toUpperCase()))
define(S, 'split', [p('self', S), p('separator', S, R), opt('n', N)], (_c, s, sep, n) => {
  const value = (s as StringValue).data
  const separator = sep instanceof RegExpValue ? sep.regexp : (sep as StringValue).data
  const linear = separator instanceof RegExp ? linearRegex(separator) : null
  if (linear) return new ListValue(linearSplit(linear, value, n ? (n as NumberValue).data : undefined))
  return new ListValue(n ? value.split(separator, (n as NumberValue).data) : value.split(separator))
})
define(S, 'contains', [p('self', S), p('value', S)], (_c, s, q) => bool((q as StringValue).data !== '' && (s as StringValue).data.toLowerCase().includes((q as StringValue).data.toLowerCase())))
define(S, 'containsAny', [p('self', S), many('values', S)], (_c, s, ...values) => {
  const text = (s as StringValue).data.toLowerCase()
  return bool(values.some((value) => text.includes((value as StringValue).data.toLowerCase())))
})
define(S, 'containsAll', [p('self', S), many('values', S)], (_c, s, ...values) => {
  const text = (s as StringValue).data.toLowerCase()
  return bool(values.every((value) => text.includes((value as StringValue).data.toLowerCase())))
})
define(S, 'slice', [p('self', S), p('start', N), opt('end', N)], (_c, s, start, end) => str((s as StringValue).data.slice((start as NumberValue).data, end ? (end as NumberValue).data : undefined)))
const textLength = (name: string, value: Value | null): number => {
  const length = (value as NumberValue).data
  if (!Number.isInteger(length) || length < 0 || length > MAX_TEXT) throw invalidArgument(name, `a whole number from 0 to ${MAX_TEXT}`, length)
  return length
}
define(S, 'padStart', [p('self', S), p('length', N), opt('fill', S)], (_c, s, length, fill) => str(padText((s as StringValue).data, textLength('padStart', length), fill ? (fill as StringValue).data : ' ', false)))
define(S, 'padEnd', [p('self', S), p('length', N), opt('fill', S)], (_c, s, length, fill) => str(padText((s as StringValue).data, textLength('padEnd', length), fill ? (fill as StringValue).data : ' ', true)))
define(S, 'truncate', [p('self', S), p('length', N), opt('suffix', S)], (_c, s, length, suffix) => {
  const value = s as StringValue
  const text = truncate(value.data, textLength('truncate', length), suffix ? (suffix as StringValue).data : '…')
  return text === value.data ? value : str(text)
})
define(S, 'titleCase', [p('self', S)], (_c, s) => str(titleCase((s as StringValue).data)))
define(S, 'slugify', [p('self', S)], (_c, s) => str(slugify((s as StringValue).data)))
define(S, 'words', [p('self', S)], (_c, s) => new ListValue(words((s as StringValue).data)))
define(S, 'repeat', [p('self', S), p('count', N)], (_c, s, count) => {
  const text = (s as StringValue).data
  const given = (count as NumberValue).data
  if (!Number.isFinite(given) || given < 0) throw invalidArgument('repeat', 'a whole number ≥ 0', given)
  const times = Math.trunc(given)
  if (text.length * times > MAX_REPEAT) throw new BaseEvalError(`Invalid argument in "repeat": the result has ${text.length * times} characters, more than the limit of ${MAX_REPEAT}.`)
  return str(text.repeat(times))
})

const integerArgument = (name: string, value: number, expected = 'an integer'): number => {
  if (!Number.isInteger(value)) throw invalidArgument(name, expected, value)
  return value
}
const finiteArgument = (name: string, ...values: number[]): void => {
  for (const value of values) if (!Number.isFinite(value)) throw invalidArgument(name, 'a finite number', value)
}
const mathResult = (name: string, value: number): NumberValue => {
  if (Number.isNaN(value)) throw new BaseEvalError(`Invalid argument in "${name}": the result is not a real number.`)
  if (!Number.isFinite(value)) throw new BaseEvalError(`Invalid argument in "${name}": the result is too large to represent.`)
  return num(value === 0 ? 0 : value)
}
const defineMath = (name: string, apply: (x: number) => number, domain?: [(x: number) => boolean, string]): void =>
  define(N, name, [p('self', N)], (_c, n) => {
    const x = (n as NumberValue).data
    finiteArgument(name, x)
    if (domain && !domain[0](x)) throw invalidArgument(name, domain[1], x)
    return mathResult(name, apply(x))
  })
const positive: [(x: number) => boolean, string] = [(x) => x > 0, 'a number > 0']
const unitInterval: [(x: number) => boolean, string] = [(x) => x >= -1 && x <= 1, 'a number from -1 to 1']
defineMath('sqrt', Math.sqrt, [(x) => x >= 0, 'a number ≥ 0'])
defineMath('cbrt', Math.cbrt)
defineMath('exp', Math.exp)
defineMath('ln', Math.log, positive)
defineMath('log10', Math.log10, positive)
defineMath('sin', Math.sin)
defineMath('cos', Math.cos)
defineMath('tan', Math.tan)
defineMath('asin', Math.asin, unitInterval)
defineMath('acos', Math.acos, unitInterval)
defineMath('atan', Math.atan)
defineMath('sign', Math.sign)
define(N, 'pow', [p('self', N), p('exponent', N)], (_c, n, e) => {
  const base = (n as NumberValue).data
  const exponent = (e as NumberValue).data
  finiteArgument('pow', base, exponent)
  if (base === 0 && exponent < 0) throw new BaseEvalError('Invalid argument in "pow": 0 cannot be raised to a negative power.')
  if (base < 0 && !Number.isInteger(exponent)) throw invalidArgument('pow', 'an integer exponent for a negative base', exponent)
  return mathResult('pow', base ** exponent)
})
define(N, 'log', [p('self', N), p('base', N)], (_c, n, b) => {
  const value = (n as NumberValue).data
  const base = (b as NumberValue).data
  finiteArgument('log', value, base)
  if (value <= 0) throw invalidArgument('log', 'a number > 0', value)
  if (base <= 0 || base === 1) throw invalidArgument('log', 'a base > 0 other than 1', base)
  return mathResult('log', Math.log(value) / Math.log(base))
})
define(N, 'clamp', [p('self', N), p('min', N), p('max', N)], (_c, n, lo, hi) => {
  const [value, min, max] = [(n as NumberValue).data, (lo as NumberValue).data, (hi as NumberValue).data]
  if (Number.isNaN(min) || Number.isNaN(max) || min > max) throw new BaseEvalError(`Invalid argument in "clamp": min (${showArgument(min)}) must not be greater than max (${showArgument(max)}).`)
  return Number.isNaN(value) ? (n as NumberValue) : num(Math.min(max, Math.max(min, value)))
})
define(N, 'mod', [p('self', N), p('divisor', N)], (_c, n, d) => {
  const value = (n as NumberValue).data
  const divisor = (d as NumberValue).data
  finiteArgument('mod', value, divisor)
  if (divisor === 0) throw invalidArgument('mod', 'a divisor other than 0', divisor)
  return mathResult('mod', ((value % divisor) + divisor) % divisor)
})
const safeIntegers = (name: string, values: number[]): number[] => values.map((value) => {
  if (!Number.isSafeInteger(value)) throw invalidArgument(name, `integers within ±${Number.MAX_SAFE_INTEGER}`, value)
  return value
})
const foldIntegers = (name: string, values: number[], step: (a: number, b: number) => number): NumberValue => num(safeIntegers(name, values).reduce((a, b) => {
  const result = step(a, b)
  if (!Number.isSafeInteger(result)) throw new BaseEvalError(`Invalid argument in "${name}": the result is too large to represent exactly.`)
  return result
}))
define(N, 'gcd', [p('self', N), p('n', N)], (_c, a, b) => foldIntegers('gcd', [(a as NumberValue).data, (b as NumberValue).data], gcd))
define(N, 'lcm', [p('self', N), p('n', N)], (_c, a, b) => foldIntegers('lcm', [(a as NumberValue).data, (b as NumberValue).data], lcm))
define(N, 'round', [p('self', N), opt('digits', N)], (_c, n, digits) => {
  const places = digits ? integerArgument('round', (digits as NumberValue).data, 'an integer number of digits') : 0
  return num(roundTo((n as NumberValue).data, places))
})
const definePrecision = (name: string): void => define(N, name, [p('self', N), p('digits', N)], (_c, n, digits) => {
  const count = (digits as NumberValue).data
  if (!Number.isInteger(count) || count < 1 || count > 100) throw invalidArgument(name, 'an integer from 1 to 100', count)
  return num(roundSignificant((n as NumberValue).data, count))
})
definePrecision('precision')
definePrecision('toPrecision')
define(N, 'ceil', [p('self', N)], (_c, n) => num(Math.ceil((n as NumberValue).data)))
define(N, 'floor', [p('self', N)], (_c, n) => num(Math.floor((n as NumberValue).data)))
define(N, 'abs', [p('self', N)], (_c, n) => num(Math.abs((n as NumberValue).data)))
define(N, 'toFixed', [p('self', N), p('precision', N)], (_c, n, precision) => str((n as NumberValue).data.toFixed(Math.max(0, Math.min(100, (precision as NumberValue).data)))))
define(N, 'isEmpty', [p('self', N)], () => bool(false))
const numberFormats = new Map<string, Intl.NumberFormat>()
const formatNumber = (name: string, value: number, locale: Value | null, options: Intl.NumberFormatOptions, invalid: () => BaseEvalError): StringValue => {
  const tag = locale ? (locale as StringValue).data : 'en'
  try { Intl.getCanonicalLocales(tag) } catch { throw invalidArgument(name, 'a locale such as "en" or "de-CH"', tag) }
  const key = `${tag}\u0000${JSON.stringify(options)}`
  let format = numberFormats.get(key)
  if (!format) {
    try { format = new Intl.NumberFormat(tag, options) } catch { throw invalid() }
    if (numberFormats.size >= 256) numberFormats.clear()
    numberFormats.set(key, format)
  }
  return str(format.format(value))
}
define(N, 'currency', [p('self', N), p('code', S), opt('locale', S)], (_c, n, code, locale) => {
  const currency = (code as StringValue).data
  const invalid = (): BaseEvalError => invalidArgument('currency', 'a three-letter currency code such as "CHF"', currency)
  if (!/^[a-z]{3}$/i.test(currency)) throw invalid()
  return formatNumber('currency', (n as NumberValue).data, locale, { style: 'currency', currency: currency.toUpperCase() }, invalid)
})
define(N, 'percent', [p('self', N), opt('digits', N)], (_c, n, digits) => {
  const places = digits ? (digits as NumberValue).data : null
  if (places !== null && !(Number.isInteger(places) && places >= 0 && places <= 20)) throw invalidArgument('percent', 'a whole number of digits from 0 to 20', places)
  const options: Intl.NumberFormatOptions = { style: 'percent', minimumFractionDigits: places ?? 0, maximumFractionDigits: places ?? 2 }
  return formatNumber('percent', (n as NumberValue).data, null, options, () => invalidArgument('percent', 'a whole number of digits from 0 to 20', places))
})
define(N, 'unit', [p('self', N), p('unit', S), opt('locale', S)], (_c, n, u, locale) => {
  const unit = (u as StringValue).data
  return formatNumber('unit', (n as NumberValue).data, locale, { style: 'unit', unit }, () => invalidArgument('unit', 'a unit such as "kilometer", "celsius" or "kilometer-per-hour"', unit))
})
define(N, 'format', [p('self', N), opt('locale', S)], (_c, n, locale) =>
  formatNumber('format', (n as NumberValue).data, locale, { maximumFractionDigits: 20 }, () => invalidArgument('format', 'a locale such as "en" or "de-CH"', locale?.toString())))

define(L, 'isEmpty', [p('self', L)], (_c, l) => bool((l as ListValue).length() === 0))
define(L, 'earliest', [p('self', L)], (_c, l) => {
  const dates = (l as ListValue).dates()
  return dates.length ? new DateValue(dates.reduce((a, b) => (b < a ? b : a))) : NULL
})
define(L, 'latest', [p('self', L)], (_c, l) => {
  const dates = (l as ListValue).dates()
  return dates.length ? new DateValue(dates.reduce((a, b) => (b > a ? b : a))) : NULL
})
define(L, 'median', [p('self', L)], (_c, l) => (l as ListValue).median())
define(L, 'mean', [p('self', L)], (_c, l) => (l as ListValue).mean())
const extreme = (numbers: number[], pick: (a: number, b: number) => number): Value => (numbers.length ? num(numbers.reduce((a, b) => pick(a, b))) : NULL)
define(L, 'max', [p('self', L)], (_c, l) => extreme((l as ListValue).numbers(), Math.max))
define(L, 'min', [p('self', L)], (_c, l) => extreme((l as ListValue).numbers(), Math.min))
define(L, 'sum', [p('self', L)], (_c, l) => (l as ListValue).sum())
define(L, 'stddev', [p('self', L)], (_c, l) => (l as ListValue).stddev())
const nullable = (value: number | null): Value => (value === null ? NULL : num(value))
define(L, 'variance', [p('self', L)], (_c, l) => nullable(variance((l as ListValue).numbers(), false)))
define(L, 'sampleVariance', [p('self', L)], (_c, l) => nullable(variance((l as ListValue).numbers(), true)))
define(L, 'sampleStddev', [p('self', L)], (_c, l) => {
  const numbers = (l as ListValue).numbers()
  const result = variance(numbers, true)
  return result === null ? NULL : num(clean(Number.isFinite(result) ? Math.sqrt(result) : deviation(numbers, true)!))
})
define(L, 'product', [p('self', L)], (_c, l) => {
  const numbers = (l as ListValue).numbers()
  return numbers.length ? mathResult('product', clean(numbers.reduce((a, b) => a * b, 1))) : NULL
})
define(L, 'cumsum', [p('self', L)], (_c, l) => {
  const list = l as ListValue
  let total = 0
  return new ListValue(list.data.map((_item, index) => {
    const item = list.get(index)
    if (item instanceof NumberValue) total = clean(total + item.data)
    return num(total)
  }))
})
define(L, 'range', [p('self', L)], (_c, l) => {
  const list = l as ListValue
  const numbers = list.numbers()
  if (numbers.length) return num(clean(numbers.reduce((a, b) => Math.max(a, b)) - numbers.reduce((a, b) => Math.min(a, b))))
  const dates = list.dates().map((date) => date.getTime())
  return dates.length ? DurationValue.fromMilliseconds(dates.reduce((a, b) => Math.max(a, b)) - dates.reduce((a, b) => Math.min(a, b))) : NULL
})
const defineQuantile = (name: string, scale: number): void => define(L, name, [p('self', L), p(scale === 100 ? 'percentile' : 'quantile', N)], (_c, l, q) => {
  const wanted = (q as NumberValue).data
  if (!(wanted >= 0 && wanted <= scale)) throw invalidArgument(name, `a number from 0 to ${scale}`, wanted)
  const numbers = (l as ListValue).numbers().sort((a, b) => a - b)
  return numbers.length ? num(quantile(numbers, wanted / scale)) : NULL
})
defineQuantile('percentile', 100)
defineQuantile('quantile', 1)
define(L, 'mode', [p('self', L)], (_c, l) => {
  const list = l as ListValue
  const buckets = new Map<string, Array<{ value: Value; count: number }>>()
  const order: Array<{ value: Value; count: number }> = []
  for (let i = 0; i < list.length(); i++) {
    const value = list.get(i)
    if (value instanceof NullValue) continue
    const key = `${value.typeName}:${value.toString()}`
    const bucket = buckets.get(key) ?? []
    let entry = bucket.find((candidate) => strictEquals(candidate.value, value))
    if (!entry) { entry = { value, count: 0 }; bucket.push(entry); order.push(entry); buckets.set(key, bucket) }
    entry.count++
  }
  return order.reduce<{ value: Value; count: number } | null>((best, entry) => (!best || entry.count > best.count ? entry : best), null)?.value ?? NULL
})
define(L, 'countDistinct', [p('self', L)], (_c, l) => num((l as ListValue).unique().values().filter((value) => !(value instanceof NullValue)).length))
define(L, 'join', [p('self', L), p('separator', S)], (_c, l, sep) => (l as ListValue).join((sep as StringValue).data))
define(L, 'reverse', [p('self', L)], (_c, l) => (l as ListValue).derive((l as ListValue).data.slice().reverse()))
define(L, 'flat', [p('self', L), opt('depth', N)], (_c, l, depth) => {
  if (!depth) return (l as ListValue).flatten()
  const levels = (depth as NumberValue).data
  if (!(levels === Infinity || (Number.isInteger(levels) && levels >= 0))) throw invalidArgument('flat', 'a whole number of levels ≥ 0', levels)
  return (l as ListValue).flatten(levels)
})
define(L, 'unique', [p('self', L)], (_c, l) => (l as ListValue).unique())
const listArgs = (values: Array<Value | null>): Value[] => (values.length === 1 && values[0] instanceof ListValue ? values[0].values() : (values as Value[]))
define(L, 'contains', [p('self', L), p('value', Any)], (_c, l, value) => bool((l as ListValue).includes(value!)))
define(L, 'containsAny', [p('self', L), many('values', Any)], (_c, l, ...values) => bool(listArgs(values).some((value) => (l as ListValue).includes(value))))
define(L, 'containsAll', [p('self', L), many('values', Any)], (_c, l, ...values) => bool(listArgs(values).every((value) => (l as ListValue).includes(value))))
define(L, 'slice', [p('self', L), p('start', N), opt('end', N)], (_c, l, start, end) => (l as ListValue).derive((l as ListValue).data.slice((start as NumberValue).data, end ? (end as NumberValue).data : undefined)))
const sortDirection = (name: string, direction: Value | null): number => {
  if (!direction) return 1
  const text = (direction as StringValue).data.trim().toLowerCase()
  if (text === 'asc' || text === 'ascending') return 1
  if (text === 'desc' || text === 'descending') return -1
  throw invalidArgument(name, '"asc" or "desc"', (direction as StringValue).data)
}
define(L, 'sort', [p('self', L), opt('direction', S)], (_c, l, direction) => (l as ListValue).sort(sortDirection('sort', direction)))
define(L, 'sortBy', [p('self', L), p('value', Any), opt('direction', S)], (_c, l) => l!)
const listSize = (name: string, value: Value | null, expected = 'a whole number ≥ 1'): number => {
  const size = (value as NumberValue).data
  if (!Number.isInteger(size) || size < 1) throw invalidArgument(name, expected, size)
  return size
}
define(L, 'first', [p('self', L)], (_c, l) => ((l as ListValue).length() ? (l as ListValue).get(0) : NULL))
define(L, 'last', [p('self', L)], (_c, l) => ((l as ListValue).length() ? (l as ListValue).get((l as ListValue).length() - 1) : NULL))
define(L, 'count', [p('self', L)], (_c, l) => num((l as ListValue).length()))
define(L, 'indexOf', [p('self', L), p('value', Any)], (_c, l, value) => {
  const list = l as ListValue
  for (let i = 0; i < list.length(); i++) if (looseEquals(value, list.get(i))) return num(i)
  return num(-1)
})
const isBlank = (value: Value): boolean =>
  value instanceof NullValue || (value instanceof StringValue && value.data === '') || (value instanceof ListValue && value.length() === 0) || (value instanceof ObjectValue && value.isEmpty())
define(L, 'compact', [p('self', L)], (_c, l) => new ListValue((l as ListValue).values().filter((value) => !isBlank(value))))
define(L, 'zip', [p('self', L), p('other', L)], (_c, a, b) => {
  const [left, right] = [a as ListValue, b as ListValue]
  const out: ListValue[] = []
  for (let i = 0; i < Math.min(left.length(), right.length()); i++) out.push(new ListValue([left.get(i), right.get(i)]))
  return new ListValue(out)
})
define(L, 'chunk', [p('self', L), p('size', N)], (_c, l, size) => {
  const list = l as ListValue
  const step = listSize('chunk', size)
  const out: ListValue[] = []
  for (let i = 0; i < list.length(); i += step) out.push(list.derive(list.data.slice(i, i + step)))
  return new ListValue(out)
})
define(L, 'map', [p('self', L), p('value', Any)], (_c, l) => l!)
define(L, 'filter', [p('self', L), p('value', B)], (_c, l) => l!)
define(L, 'reduce', [p('self', L), p('value', Any), p('acc', Any)], (_c, l) => l!)
define(L, 'countWhere', [p('self', L), p('value', B)], (_c, l) => l!)

define(O, 'isEmpty', [p('self', O)], (_c, o) => bool((o as ObjectValue).isEmpty()))
define(O, 'keys', [p('self', O)], (_c, o) => new ListValue((o as ObjectValue).keys()))
define(O, 'values', [p('self', O)], (_c, o) => {
  const object = o as ObjectValue
  const list = new ListValue(Object.values(object.data))
  list.lazy = object.lazy
  return list
})
define(O, 'map', [p('self', O), p('value', Any)], (_c, o) => o!)
define(O, 'filter', [p('self', O), p('value', B)], (_c, o) => o!)

define(R, 'matches', [p('self', R), p('value', S)], (_c, r, value) => {
  const regexp = (r as RegExpValue).regexp
  const linear = linearRegex(regexp)
  if (linear) return bool(linearTest(linear, (value as StringValue).data))
  regexp.lastIndex = 0
  return bool(regexp.test((value as StringValue).data))
})
define(T, 'matches', [p('self', T), p('tag', S)], (_c, tag, value) => bool((tag as TagValue).tagMatches(value!)))

define(D, 'format', [p('self', D), p('format', S)], (_c, d, format) => str(moment((d as DateValue).date).locale('en').format((format as StringValue).data)))
define(D, 'date', [p('self', D)], (_c, d) => (d as DateValue).dateOnly())
define(D, 'time', [p('self', D)], (_c, d) => str(printTime((d as DateValue).date)))
define(D, 'relative', [p('self', D)], (_c, d) => new RelativeDateValue((d as DateValue).date, (d as DateValue).time))
define(D, 'isEmpty', [p('self', D)], () => bool(false))
const validDate = (name: string, date: Date, time: boolean): DateValue => {
  if (Number.isNaN(date.getTime())) throw new BaseEvalError(`Invalid argument in "${name}": the resulting date is out of range.`)
  return new DateValue(date, time)
}
define(D, 'businessDaysUntil', [p('self', D), p('date', D)], (_c, a, b) => num(businessDaysBetween((a as DateValue).date, (b as DateValue).date)))
define(D, 'addBusinessDays', [p('self', D), p('days', N)], (_c, d, n) => {
  const date = d as DateValue
  const days = integerArgument('addBusinessDays', (n as NumberValue).data)
  if (Math.abs(days) > 1_000_000) throw invalidArgument('addBusinessDays', 'a whole number from -1000000 to 1000000', days)
  return validDate('addBusinessDays', addBusinessDays(date.date, days), date.time)
})
define(D, 'weekOfYear', [p('self', D)], (_c, d) => num(isoWeek((d as DateValue).date).week))
define(D, 'isoWeekYear', [p('self', D)], (_c, d) => num(isoWeek((d as DateValue).date).year))
define(D, 'age', [p('self', D)], (c, d) => num(dateDiff(c.today, (d as DateValue).date, 'years')))
define(D, 'diff', [p('self', D), p('date', D), opt('unit', S)], (_c, a, b, u) => {
  const text = u ? (u as StringValue).data : 'days'
  const unit = unitName(DIFF_UNITS, text)
  if (!unit) throw invalidArgument('diff', `one of ${DIFF_UNITS.join(', ')}`, text)
  return num(dateDiff((a as DateValue).date, (b as DateValue).date, unit))
})
const definePeriod = (name: 'startOf' | 'endOf', move: typeof startOf): void => define(D, name, [p('self', D), p('unit', S)], (_c, d, u) => {
  const date = d as DateValue
  const text = (u as StringValue).data
  const unit = unitName(PERIOD_UNITS, text)
  if (!unit) throw invalidArgument(name, `one of ${PERIOD_UNITS.join(', ')}`, text)
  const timeUnit = unit === 'hour' || unit === 'minute' || unit === 'second'
  if (!date.time && !timeUnit) return new DateValue(startOf(move(date.date, unit), 'day'), false)
  return validDate(name, move(date.date, unit), date.time || (timeUnit && name === 'endOf'))
})
definePeriod('startOf', startOf)
definePeriod('endOf', endOf)

define(F, 'asLink', [p('self', F), opt('display', Any)], (_c, f, display) => new LinkValue((f as FileValue).file.path, '', display ?? null, (f as FileValue).realm))
define(F, 'hasLink', [p('self', F), p('dest', F, K, S)], (_c, f, dest) => {
  const file = f as FileValue
  let target: BaseFileSource | null
  let path: string
  if (dest instanceof FileValue) { target = dest.file; path = dest.file.path }
  else if (dest instanceof LinkValue) { target = dest.resolve(); path = target ? target.path : dest.data }
  else { target = file.realm.resolve(stripSubpath((dest as StringValue).data), ''); path = (dest as StringValue).data }
  return bool(file.links().values().some((link) => link instanceof LinkValue && (target ? link.resolve() === target : link.data === path)))
})
define(F, 'inFolder', [p('self', F), p('folder', S)], (_c, f, folder) => {
  let target = (folder as StringValue).data.replace(/([\\/])+/g, '/').replace(/(^\/+|\/+$)/g, '')
  if (target === '') target = '/'
  target = target.normalize('NFC')
  return bool(target === '/' || (f as FileValue).file.path.startsWith(`${target}/`))
})
define(F, 'hasTag', [p('self', F), many('values', S)], (_c, f, ...values) => {
  const queries = values.map((value) => new TagValue((value as StringValue).data))
  return bool((f as FileValue).tags().values().some((tag) => queries.some((query) => (tag as TagValue).tagMatches(query))))
})
define(F, 'hasProperty', [p('self', F), p('property', S)], (_c, f, property) => bool((f as FileValue).properties().keys().includes((property as StringValue).data)))

define(K, 'linksTo', [p('self', K), p('file', F)], (_c, l, f) => bool((l as LinkValue).realm.resolve(stripSubpath((l as LinkValue).data), '') === (f as FileValue).file))
define(K, 'asFile', [p('self', K)], (_c, l) => {
  const link = l as LinkValue
  const file = link.resolve()
  return file ? new FileValue(file, link.realm) : NULL
})

defineGlobal('now', [], () => new DateValue(new Date(), true))
defineGlobal('today', [], (c) => new DateValue(new Date(c.today), true).dateOnly())
defineGlobal('date', [p('input', S, D)], (_c, input) => {
  if (input instanceof DateValue) return input
  const text = (input as StringValue).data
  const parsed = DateValue.parse(text)
  if (parsed) return parsed
  if (/^\d{8}(\d{4})?$/.test(text)) {
    const date = calendarDate(+text.slice(0, 4), +text.slice(4, 6), +text.slice(6, 8), +text.slice(8, 10), +text.slice(10, 12))
    if (date) return new DateValue(date, text.length === 12)
  }
  if (/^\d{8}(\d{4})?$|^\d{4}-\d{2}-\d{2}(?:[ T]|$)/.test(text)) throw invalidArgument('date', 'a valid date such as "2026-05-14"', text)
  return NULL
})
defineGlobal('random', [], () => num(Math.random()))
defineGlobal('range', [p('start', N), p('end', N), opt('step', N)], (_c, a, b, c) => {
  const [start, end] = [(a as NumberValue).data, (b as NumberValue).data]
  const step = c ? (c as NumberValue).data : start <= end ? 1 : -1
  finiteArgument('range', start, end, step)
  if (step === 0) throw invalidArgument('range', 'a step other than 0', step)
  return new ListValue(numberRange(start, end, step))
})
defineGlobal('pi', [], () => num(Math.PI))
defineGlobal('e', [], () => num(Math.E))
defineGlobal('atan2', [p('y', N), p('x', N)], (_c, y, x) => {
  finiteArgument('atan2', (y as NumberValue).data, (x as NumberValue).data)
  return mathResult('atan2', Math.atan2((y as NumberValue).data, (x as NumberValue).data))
})
defineGlobal('gcd', [p('value', N), many('values', N)], (_c, ...values) => foldIntegers('gcd', values.map((value) => (value as NumberValue).data), gcd))
defineGlobal('lcm', [p('value', N), many('values', N)], (_c, ...values) => foldIntegers('lcm', values.map((value) => (value as NumberValue).data), lcm))
defineGlobal('min', [many('inputs', N)], (_c, ...inputs) => {
  const numbers = inputs.filter(Boolean).map((value) => (value as NumberValue).data)
  return numbers.length ? num(Math.min(...numbers)) : NULL
})
defineGlobal('max', [many('inputs', N)], (_c, ...inputs) => {
  const numbers = inputs.filter(Boolean).map((value) => (value as NumberValue).data)
  return numbers.length ? num(Math.max(...numbers)) : NULL
})
defineGlobal('list', [p('self', ValueT)], (_c, value) => (value instanceof ListValue ? value : new ListValue([value])))
defineGlobal('link', [p('self', S, F), opt('display', Any)], (c, value, display) => {
  if (value instanceof UrlValue || (value instanceof StringValue && isUrlLike(value.data))) return new UrlValue((value as StringValue).data, display ?? null)
  if (value instanceof FileValue) return new LinkValue(value.file.path, '', display ?? null, c.realm)
  return LinkValue.parse((value as StringValue).data, '', c.realm) ?? new LinkValue((value as StringValue).data, '', display ?? null, c.realm)
})
defineGlobal('number', [p('input', ValueT)], (_c, input) => {
  if (input instanceof NumberValue) return input
  if (input instanceof StringValue) {
    const n = parseFloat(input.data)
    if (Number.isNaN(n)) throw new BaseEvalError(`Unable to parse "${input.data}" as a number.`)
    return num(n)
  }
  if (input instanceof BooleanValue) return num(input.data ? 1 : 0)
  if (input instanceof DateValue) return num(input.date.getTime())
  throw new BaseEvalError(`Unable to convert "${input!.typeName}" to a number.`)
})
defineGlobal('duration', [p('input', S)], (_c, input) => DurationValue.parse((input as StringValue).data) ?? NULL)
defineGlobal('image', [p('input', S, F, K, U)], (_c, input) => {
  if (input instanceof LinkValue) { const file = input.resolve(); return file ? new ImageValue(file.path) : NULL }
  if (input instanceof StringValue) return new ImageValue(input.data)
  if (input instanceof FileValue) return new ImageValue(input.file.path)
  return NULL
})
defineGlobal('icon', [p('input', S)], (_c, input) => new IconValue((input as StringValue).data))
defineGlobal('file', [p('input', S, K, F)], (c, input) => {
  if (input instanceof FileValue) return input
  const file = input instanceof LinkValue ? input.resolve() : c.realm.resolve(stripSubpath((input as StringValue).data), '')
  return file ? new FileValue(file, c.realm) : NULL
})
defineGlobal('html', [p('input', S)], (_c, input) => new HtmlValue((input as StringValue).data))
defineGlobal('escapeHTML', [p('input', S)], (_c, input) => {
  const text = (input as StringValue).data
  return str(/[&<>"']/.test(text) ? text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!) : text)
})

export interface FunctionSignature {
  name: string
  /** Receiver type name for a method (`String`, `List`, …), `null` for a global function. */
  receiver: string | null
  params: Array<{ name: string; types: string[]; optional: boolean; variadic: boolean }>
}

const signatureOf = (name: string, receiver: string | null, fn: Fn): FunctionSignature => ({
  name,
  receiver,
  params: (receiver ? fn.params.slice(1) : fn.params).map((param) => ({ name: param.name, types: param.types.map((type) => (type as unknown as typeof Value).typeName), optional: Boolean(param.optional), variadic: Boolean(param.variadic) })),
})

let catalog: FunctionSignature[] | null = null
/** Every registered function and method, for the formula editor. `if` is a keyword-like global. */
export function functionCatalog(): FunctionSignature[] {
  if (catalog) return catalog
  const out: FunctionSignature[] = [{ name: 'if', receiver: null, params: [{ name: 'condition', types: ['Any'], optional: false, variadic: false }, { name: 'then', types: ['Any'], optional: false, variadic: false }, { name: 'else', types: ['Any'], optional: true, variadic: false }] }]
  for (const [key, fn] of Object.entries(globals)) out.push(signatureOf(fn.display ?? key, null, fn))
  for (const [type, table] of methods) for (const [key, fn] of Object.entries(table)) out.push(signatureOf(fn.display ?? key, (type as unknown as typeof Value).typeName, fn))
  catalog = out.sort((a, b) => (a.receiver ?? '').localeCompare(b.receiver ?? '') || a.name.localeCompare(b.name))
  return catalog
}

function findMethod(value: Value, name: string): Fn | null {
  const key = name.toLowerCase()
  for (let type: unknown = value.constructor; type; type = Object.getPrototypeOf(type)) {
    const table = methods.get(type as TypeRef)
    if (table && Object.hasOwn(table, key)) return table[key]
    if (type === Value) break
  }
  return null
}

// ---- Evaluation ---------------------------------------------------------------

/** Identifier scope: a row, `this`, the summary `values`, or a map/filter item. */
export interface Scope {
  realm: BaseRealm
  today: Date
  identifier(name: string): Value
}

export function rowScope(file: BaseFileSource, realm: BaseRealm, today: Date, formulas: (name: string) => Value, thisScope: Scope | null): Scope {
  let fileValue: FileValue | null = null
  let note: ObjectValue | null = null
  const scope: Scope = {
    realm,
    today,
    identifier(name) {
      switch (name.toLowerCase()) {
        case 'this': return thisScope ? new ThisValue(thisScope) : NULL
        case 'note': return (note ??= frontmatterObject(file.frontmatter, file.path, realm))
        case 'file': return (fileValue ??= new FileValue(file, realm))
        case 'formula': return new FormulaValue(formulas)
      }
      return (note ??= frontmatterObject(file.frontmatter, file.path, realm)).getInsensitive(name)
    },
  }
  return scope
}

class ThisValue extends ObjectLike {
  static typeName = 'Object'
  constructor(readonly scope: Scope) { super() }
  toString(): string { return this.scope.identifier('file').toString() }
  isTruthy(): boolean { return true }
  access(name: string): Value | null { return this.scope.identifier(name) }
}

class FormulaValue extends ObjectLike {
  static typeName = 'Object'
  constructor(readonly formulas: (name: string) => Value) { super() }
  toString(): string { return '{}' }
  access(name: string): Value | null { return this.formulas(name) }
}

const childScope = (parent: Scope, bindings: Record<string, Value>): Scope => ({
  realm: parent.realm,
  today: parent.today,
  identifier: (name) => (Object.hasOwn(bindings, name) ? bindings[name] : parent.identifier(name)),
})

function evalNode(node: Node, scope: Scope): Value {
  switch (node.k) {
    case 'lit': return fromJS(node.v)
    case 'id': {
      if (node.name === 'true') return bool(true)
      if (node.name === 'false') return bool(false)
      return passError(scope.identifier(node.name))
    }
    case 'member': {
      const target = evalNode(node.obj, scope)
      if (target instanceof NullValue) return NULL
      const value = target.access(node.name)
      if (value === null) throw new BaseEvalError(`Cannot find "${node.name}" on type ${target.typeName}`)
      return passError(value)
    }
    case 'fail': throw new BaseEvalError(node.message)
    case 'index': {
      const target = evalNode(node.obj, scope)
      if (target instanceof NullValue) return NULL
      const key = evalNode(node.key, scope)
      if (key instanceof NullValue) return NULL
      if (target instanceof ListValue) {
        if (!(key instanceof NumberValue)) throw new BaseEvalError(`Array index must be an integer. Got ${key.typeName}`)
        const index = key.data < 0 ? key.data + target.length() : key.data
        return target.get(index)
      }
      if (target instanceof ObjectValue) {
        if (!(key instanceof StringValue)) throw new BaseEvalError(`Object access must be an string. Got ${key.typeName}`)
        return target.access(key.data) ?? NULL
      }
      if (target instanceof StringValue && !(target instanceof LinkValue)) {
        if (!(key instanceof NumberValue)) throw new BaseEvalError(`String index must be an integer. Got ${key.typeName}`)
        return str(target.data.charAt(key.data))
      }
      if (key instanceof StringValue) {
        const value = target.access(key.toString())
        if (value === null) throw new BaseEvalError(`Cannot find "${key.data}" on type ${target.typeName}`)
        return passError(value)
      }
      throw new BaseEvalError(`Cannot access index "${key.toString()}" of non-array value`)
    }
    case 'array': return new ListValue(node.items.map((item) => evalNode(item, scope)))
    case 'object': return new ObjectValue(Object.fromEntries(node.entries.map(([key, value]) => [key, evalNode(value, scope)])))
    case 'unary': {
      const value = evalNode(node.arg, scope)
      if (node.op === '!') return value === NULL ? value : bool(!value.isTruthy())
      if (value === NULL) return value
      if (!(value instanceof NumberValue)) throw new BaseEvalError(`Unable to negate ${value.toString()}`)
      return node.op === '-' ? num(-value.data) : value
    }
    case 'bin': {
      const chain: Array<Extract<Node, { k: 'bin' }>> = []
      let first: Node = node
      while (first.k === 'bin') { chain.push(first); first = first.l }
      let value = evalNode(first, scope)
      for (let i = chain.length - 1; i >= 0; i--) value = evalBinary(chain[i].op, value, chain[i].r, scope)
      return value
    }
    case 'call': return evalCall(node, scope)
  }
  return NULL
}

/** A value that is itself a failure, such as a formula that could not be evaluated, fails whatever uses it with the same message. */
function passError(value: Value): Value {
  if (value instanceof ErrorValue) throw new BaseEvalError(value.message)
  return value
}

function evalBinary(op: string, left: Value, rightNode: Node, scope: Scope): Value {
  if (op === '&&') return bool(left.isTruthy() && evalNode(rightNode, scope).isTruthy())
  if (op === '||') return bool(left.isTruthy() || evalNode(rightNode, scope).isTruthy())
  if (op === 'where') throw new BaseEvalError('Unexpected where')
  let l = left
  let r = evalNode(rightNode, scope)
  if (op === '==') return bool(looseEquals(l, r))
  if (op === '!=') return bool(!looseEquals(l, r))
  if (['<', '>', '<=', '>='].includes(op)) {
    if (l instanceof NullValue || r instanceof NullValue) return NULL
    let a: number | string
    let b: number | string
    if (l instanceof DateValue) {
      a = l.date.getTime()
      if (r instanceof StringValue) r = DateValue.parse(r.data) ?? r
    } else if (l instanceof DurationValue) {
      a = l.getMilliseconds()
      if (r instanceof StringValue) r = DurationValue.parse(r.data) ?? r
    } else a = l instanceof NumberValue ? l.data : l.toString()
    b = r instanceof DateValue ? r.date.getTime() : r instanceof DurationValue ? r.getMilliseconds() : r instanceof NumberValue ? r.data : r.toString()
    return bool(op === '<' ? a < b : op === '>' ? a > b : op === '<=' ? a <= b : a >= b)
  }
  if (l instanceof NumberValue && r instanceof NumberValue) {
    switch (op) {
      case '+': return num(l.data + r.data)
      case '-': return num(l.data - r.data)
      case '*': return num(l.data * r.data)
      case '/': return num(l.data / r.data)
      case '%': return num(l.data % r.data)
    }
    throw new BaseEvalError('Invalid operator')
  }
  if (l instanceof DateValue && r instanceof StringValue) r = DurationValue.parse(r.data) ?? r
  if (l instanceof DateValue && r instanceof DurationValue) {
    if (op !== '+' && op !== '-') throw new BaseEvalError('Invalid date operator')
    const moved = r.addToDate(l, op === '-')
    if (!moved.isValid()) throw new BaseEvalError('Invalid date: the result is out of range.')
    return moved
  }
  if (l instanceof DurationValue && r instanceof NumberValue && (op === '*' || op === '/')) return l.scale(op === '*' ? r.data : 1 / r.data)
  if (l instanceof DurationValue && r instanceof DurationValue && (op === '+' || op === '-')) {
    const s = op === '+' ? 1 : -1
    return new DurationValue(l.years + r.years * s, l.months + r.months * s, l.days + r.days * s, l.hours + r.hours * s, l.minutes + r.minutes * s, l.seconds + r.seconds * s, l.milliseconds + r.milliseconds * s)
  }
  if (l instanceof ListValue && r instanceof ListValue && op === '+') return l.derive(l.data.concat(r.data))
  if (op === '+' && (l instanceof StringValue || r instanceof StringValue)) return str((l === NULL ? '' : l.toString()) + (r === NULL ? '' : r.toString()))
  if (op === '-' && l instanceof DateValue && r instanceof DateValue) return DurationValue.fromMilliseconds(l.date.getTime() - r.date.getTime())
  if (l === NULL || r === NULL) return NULL
  throw new BaseEvalError(`Invalid operator between ${l.typeName} and ${r.typeName}`)
}

function evalCall(node: Extract<Node, { k: 'call' }>, scope: Scope): Value {
  let name: string
  let subjectNode: Node | null = null
  if (node.callee.k === 'id') name = node.callee.name
  else if (node.callee.k === 'member') { name = node.callee.name; subjectNode = node.callee.obj }
  else throw new BaseEvalError('Invalid function name')
  let args = node.args
  if (name === 'if' && !subjectNode) {
    const count = args.length
    if (count < 2) throw new BaseEvalError(`Cannot call function "${name}", not enough arguments.`)
    if (count > 3) throw new BaseEvalError(`Cannot call function "${name}", too many arguments.`)
    return evalNode(args[0], scope).isTruthy() ? evalNode(args[1], scope) : args.length === 3 ? evalNode(args[2], scope) : NULL
  }
  let subject: Value | null = null
  let fn: Fn | null
  if (subjectNode) {
    subject = evalNode(subjectNode, scope)
    fn = findMethod(subject, name)
    if (!fn && subject === NULL) return NULL
  } else fn = Object.hasOwn(globals, name.toLowerCase()) ? globals[name.toLowerCase()] : null
  if (subject instanceof ListValue && ['reduce', 'filter', 'map', 'countwhere', 'sortby'].includes(name.toLowerCase()) && fn) {
    const lower = name.toLowerCase()
    if (lower === 'sortby') {
      if (args.length < 1) throw new BaseEvalError(`Cannot call function "${name}", not enough arguments.`)
      if (args.length > 2) throw new BaseEvalError(`Cannot call function "${name}", too many arguments.`)
      const direction = args[1] ? evalNode(args[1], scope) : NULL
      if (!(direction instanceof NullValue) && !(direction instanceof StringValue)) throw new BaseEvalError(`Type error in "${name}", parameter "direction". Expected String, given ${direction.typeName}.`)
      const sign = sortDirection(name, direction instanceof NullValue ? null : direction)
      const keyed: Array<{ item: Value; key: Value; index: number }> = []
      for (let i = 0; i < subject.length(); i++) {
        const item = subject.get(i)
        keyed.push({ item, key: evalNode(args[0], childScope(scope, { index: num(i), value: item })), index: i })
      }
      keyed.sort((a, b) => {
        const nullA = a.key instanceof NullValue
        const nullB = b.key instanceof NullValue
        if (nullA || nullB) return nullA && nullB ? a.index - b.index : nullA ? 1 : -1
        const order = compareForSort(a.key, b.key) as number
        return (Number.isNaN(order) || order === 0 ? 0 : order * sign) || a.index - b.index
      })
      return new ListValue(keyed.map((entry) => entry.item))
    }
    if (lower === 'reduce') {
      if (args.length < 2) throw new BaseEvalError(`Cannot call function "${name}", not enough arguments.`)
      if (args.length > 2) throw new BaseEvalError(`Cannot call function "${name}", too many arguments.`)
      let acc = evalNode(args[1], scope)
      for (let i = 0; i < subject.length(); i++) acc = evalNode(args[0], childScope(scope, { index: num(i), value: subject.get(i), acc }))
      return acc
    }
    if (args.length < 1) throw new BaseEvalError(`Cannot call function "${name}", not enough arguments.`)
    if (args.length > 1) throw new BaseEvalError(`Cannot call function "${name}", too many arguments.`)
    if (lower === 'countwhere') {
      let count = 0
      for (let i = 0; i < subject.length(); i++) if (testValue(args[0], childScope(scope, { index: num(i), value: subject.get(i) }))) count++
      return num(count)
    }
    const out: Value[] = []
    for (let i = 0; i < subject.length(); i++) {
      const item = subject.get(i)
      const inner = childScope(scope, { index: num(i), value: item })
      if (lower === 'filter') { if (testValue(args[0], inner)) out.push(item) } else out.push(evalNode(args[0], inner))
    }
    return new ListValue(out)
  }
  if (subject instanceof ObjectValue && ['filter', 'map'].includes(name.toLowerCase()) && fn) {
    if (args.length < 1) throw new BaseEvalError(`Cannot call function "${name}", not enough arguments.`)
    if (args.length > 1) throw new BaseEvalError(`Cannot call function "${name}", too many arguments.`)
    if (name.toLowerCase() === 'filter') {
      const out: Record<string, Value> = {}
      for (const key of subject.keys()) { const item = subject.get(key); if (testValue(args[0], childScope(scope, { key: str(key), value: item }))) out[key] = item }
      return new ObjectValue(out)
    }
    return new ListValue(subject.keys().map((key) => evalNode(args[0], childScope(scope, { key: str(key), value: subject!.get(key) }))))
  }
  if (!fn) throw new BaseEvalError(subject ? `Cannot find function "${name}" on type ${subject.typeName}` : `Cannot find function "${name}"`)
  const params = fn.params
  const values: Array<Value | null> = []
  let index = 0
  const accept = (value: Value): boolean => {
    if (index === params.length) {
      if (!params[params.length - 1]?.variadic) throw new BaseEvalError(`Cannot call function "${name}", too many arguments.`)
      index--
    }
    const param = params[index]
    if (param.optional && value === NULL) values.push(null)
    else {
      if (!param.types.some((type) => value instanceof (type as unknown as abstract new (...a: never[]) => unknown))) {
        if (value === NULL) return false
        const expected = (param.types[0] as unknown as typeof Value).typeName
        throw new BaseEvalError(`Type error in "${name}", parameter "${param.name}". Expected ${expected}, given ${value.typeName}.`)
      }
      values.push(value)
    }
    index++
    return true
  }
  if (subject && !accept(subject)) return NULL
  args = node.args
  for (const arg of args) if (!accept(evalNode(arg, scope))) return NULL
  for (let i = index; i < params.length; i++) if (!params[i].optional && !params[i].variadic) throw new BaseEvalError(`Cannot call function "${name}", not enough arguments.`)
  return fn.apply(scope, ...values)
}

function testValue(node: Node, scope: Scope): boolean {
  try { return evalNode(node, scope).isTruthy() } catch { return false }
}

const parsed = new Map<string, Node | null>()
const parseFailures = new Map<string, string>()
const failure = (error: unknown): string => (error instanceof RangeError && /call stack/i.test(error.message) ? 'Expression is nested too deeply' : error instanceof Error ? error.message : String(error))

/** Parse once; a syntax error is reported as `null` so callers can decide how to show it. */
export function parseExpression(source: string): Node | null {
  let node = parsed.get(source)
  if (node !== undefined) return node
  if (parsed.size >= 4096) { parsed.clear(); parseFailures.clear() }
  try { node = parse(source) } catch (error) {
    const message = failure(error)
    node = error instanceof RangeError ? { k: 'fail', message } : null
    parseFailures.set(source, message)
  }
  parsed.set(source, node)
  return node
}

/** Evaluate to a typed value. Runtime failures become an `ErrorValue`;
 *  unparseable sources evaluate to null. */
export function evaluateValue(source: string, scope: Scope): Value {
  const node = parseExpression(source)
  if (!node) return NULL
  try { return evalNode(node, scope) } catch (error) {
    return new ErrorValue(failure(error))
  }
}

/** Evaluate a filter: it matches only for a truthy, error-free result; `error` names why it could not be evaluated. */
export function checkExpression(source: string, scope: Scope): { matches: boolean; error?: string } {
  const node = parseExpression(source)
  if (!node) return { matches: false, error: parseFailures.get(source) }
  try {
    const value = evalNode(node, scope)
    return value instanceof ErrorValue ? { matches: false, error: value.message } : { matches: value.isTruthy() }
  } catch (error) { return { matches: false, error: failure(error) } }
}

export function summaryScope(values: Value[], realm: BaseRealm, today: Date): Scope {
  return { realm, today, identifier: (name) => (name.toLowerCase() === 'values' ? new ListValue(values.slice()) : NULL) }
}

/** Built-in summaries, keyed by the first non-null value's type. */
export const DEFAULT_SUMMARIES: Array<[TypeRef, Record<string, string>]> = [
  [N, {
    Average: 'values.filter(value.isType("number")).mean().round(2)', Min: 'values.min()', Max: 'values.max()', Sum: 'values.sum().round(2)', Range: 'values.max() - values.min()', Median: 'values.median()', Stddev: 'values.stddev().round(2)',
    Variance: 'values.variance().round(2)', P25: 'values.percentile(25)', P75: 'values.percentile(75)', P90: 'values.percentile(90)',
  }],
  [D, { Earliest: 'values.earliest()', Latest: 'values.latest()', Range: '(values.latest() - values.earliest())' }],
  [B, { Checked: 'values.filter(value == true).length', Unchecked: 'values.filter(value == false).length' }],
  [Any, { Empty: 'values.filter(value.isType("null")).length', Filled: 'values.filter(!value.isType("null")).length', Unique: 'values.unique().length', CountDistinct: 'values.countDistinct()', Mode: 'values.mode()' }],
]

export function summaryFormulasFor(sample: Value | undefined): Record<string, string> {
  let out: Record<string, string> = {}
  for (let type: unknown = sample ? sample.constructor : Value; type; type = Object.getPrototypeOf(type)) {
    const entry = DEFAULT_SUMMARIES.find(([candidate]) => candidate === type)
    if (entry) out = { ...entry[1], ...out }
    if (type === Value) break
  }
  return out
}
