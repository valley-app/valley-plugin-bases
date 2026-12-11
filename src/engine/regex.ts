// Regular expressions that repeat a group that already repeats, such as `(a+)+$`, can take exponential
// time in a backtracking matcher on a near match. Such patterns run here instead, on a matcher that
// follows every alternative at once and so takes time proportional to pattern size × text length.

/** A group that repeats while something inside it repeats too, such as `(a+)+`. */
export function repeatsRepetition(pattern: string): boolean {
  const groups: boolean[] = []
  let quantified = false
  let i = 0
  const quantifierAt = (at: number): boolean => pattern[at] === '*' || pattern[at] === '+' || (pattern[at] === '{' && /^\{\d+,\d*\}/.test(pattern.slice(at)) && !/^\{(\d+),\1\}/.test(pattern.slice(at)))
  while (i < pattern.length) {
    const c = pattern[i]
    if (c === '\\') { i += 2; continue }
    if (c === '[') {
      i++
      while (i < pattern.length && pattern[i] !== ']') i += pattern[i] === '\\' ? 2 : 1
      i++
      if (quantifierAt(i)) quantified = true
      continue
    }
    if (c === '(') { groups.push(quantified); quantified = false; i++; continue }
    if (c === ')') {
      const inner = quantified
      quantified = groups.pop() ?? false
      i++
      if (quantifierAt(i)) {
        if (inner) return true
        quantified = true
      } else if (inner) quantified = true
      continue
    }
    if (quantifierAt(i)) quantified = true
    i++
  }
  return false
}

type RegexNode =
  | { t: 'char'; src: string }
  | { t: 'assert'; kind: '^' | '$' | 'b' | 'B' }
  | { t: 'seq'; items: RegexNode[] }
  | { t: 'alt'; items: RegexNode[] }
  | { t: 'group'; index: number | null; body: RegexNode }
  | { t: 'repeat'; body: RegexNode; min: number; max: number; lazy: boolean; groups: [number, number] }

type Instruction =
  | { op: 'char'; test: (ch: string) => boolean }
  | { op: 'assert'; kind: '^' | '$' | 'b' | 'B' }
  | { op: 'split'; x: number; y: number }
  | { op: 'jmp'; x: number }
  | { op: 'save'; n: number }
  | { op: 'reset'; from: number; to: number }
  | { op: 'match' }

class Unsupported extends Error {}

const MAX_PROGRAM = 20_000

function parsePattern(src: string, unicode: boolean): { node: RegexNode; groups: number; names: Record<string, number> } {
  let i = 0
  let groups = 0
  const names: Record<string, number> = {}
  const escape = unicode
    ? /^\\(?:u[dD][89abAB][0-9a-fA-F]{2}\\u[dD][c-fC-F][0-9a-fA-F]{2}|c[A-Za-z]|x[0-9a-fA-F]{2}|u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|[pP]\{[^}]*\}|0(?![0-9])|[^1-9k])/u
    : /^\\(?:c[A-Za-z]|x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|0(?![0-9])|[^0-9k])/
  const alternatives = (): RegexNode => {
    const items = [sequence()]
    while (src[i] === '|') { i++; items.push(sequence()) }
    return items.length === 1 ? items[0] : { t: 'alt', items }
  }
  const sequence = (): RegexNode => {
    const items: RegexNode[] = []
    while (i < src.length && src[i] !== '|' && src[i] !== ')') {
      const before = groups
      const node = term()
      const quantifier = repetition()
      if (!quantifier) { items.push(node); continue }
      if (node.t === 'assert') throw new Unsupported()
      items.push({ t: 'repeat', body: node, ...quantifier, groups: [before + 1, groups] })
    }
    return { t: 'seq', items }
  }
  const repetition = (): { min: number; max: number; lazy: boolean } | null => {
    let min: number
    let max: number
    const c = src[i]
    if (c === '*') { min = 0; max = Infinity; i++ } else if (c === '+') { min = 1; max = Infinity; i++ } else if (c === '?') { min = 0; max = 1; i++ } else if (c === '{') {
      const counted = /^\{(\d+)(,(\d*))?\}/.exec(src.slice(i))
      if (!counted) return null
      min = Number(counted[1])
      max = counted[2] ? (counted[3] ? Number(counted[3]) : Infinity) : min
      i += counted[0].length
    } else return null
    const lazy = src[i] === '?'
    if (lazy) i++
    return { min, max, lazy }
  }
  const term = (): RegexNode => {
    const c = src[i]
    if (c === '^' || c === '$') { i++; return { t: 'assert', kind: c } }
    if (c === '(') {
      i++
      let index: number | null
      if (src.startsWith('?:', i)) { i += 2; index = null } else if (src[i] === '?') {
        const named = /^\?<([^>=!][^>]*)>/.exec(src.slice(i))
        if (!named) throw new Unsupported()
        i += named[0].length
        index = ++groups
        names[named[1]] = index
      } else index = ++groups
      const body = alternatives()
      if (src[i] !== ')') throw new Unsupported()
      i++
      return { t: 'group', index, body }
    }
    if (c === '[') {
      const start = i++
      if (src[i] === '^') i++
      while (i < src.length && src[i] !== ']') i += src[i] === '\\' ? 2 : 1
      i++
      return { t: 'char', src: src.slice(start, i) }
    }
    if (c === '\\') {
      if (src[i + 1] === 'b' || src[i + 1] === 'B') { i += 2; return { t: 'assert', kind: src[i - 1] as 'b' | 'B' } }
      const escaped = escape.exec(src.slice(i))
      if (!escaped) throw new Unsupported()
      i += escaped[0].length
      return { t: 'char', src: escaped[0] }
    }
    const width = unicode && (src.codePointAt(i) ?? 0) > 0xffff ? 2 : 1
    i += width
    return { t: 'char', src: src.slice(i - width, i) }
  }
  const node = alternatives()
  if (i < src.length) throw new Unsupported()
  return { node, groups, names }
}

function compile(node: RegexNode, flags: string): Instruction[] {
  const program: Instruction[] = []
  const tests = new Map<string, (ch: string) => boolean>()
  const atomFlags = [...flags].filter((flag) => 'ius'.includes(flag)).join('')
  const emit = (instruction: Instruction): number => {
    if (program.length >= MAX_PROGRAM) throw new Unsupported()
    return program.push(instruction) - 1
  }
  const branch = (at: number, preferred: number, other: number): void => { program[at] = { op: 'split', x: preferred, y: other } }
  const generate = (current: RegexNode): void => {
    switch (current.t) {
      case 'char': {
        let test = tests.get(current.src)
        if (!test) {
          const pattern = new RegExp(`^(?:${current.src})$`, atomFlags)
          const seen = new Map<string, boolean>()
          test = (ch) => {
            let hit = seen.get(ch)
            if (hit === undefined) { hit = pattern.test(ch); if (seen.size < 512) seen.set(ch, hit) }
            return hit
          }
          tests.set(current.src, test)
        }
        emit({ op: 'char', test })
        return
      }
      case 'assert': emit({ op: 'assert', kind: current.kind }); return
      case 'seq': for (const item of current.items) generate(item); return
      case 'alt': {
        const jumps: number[] = []
        current.items.forEach((item, index) => {
          if (index === current.items.length - 1) { generate(item); return }
          const split = emit({ op: 'jmp', x: 0 })
          generate(item)
          jumps.push(emit({ op: 'jmp', x: 0 }))
          branch(split, split + 1, program.length)
        })
        for (const jump of jumps) program[jump] = { op: 'jmp', x: program.length }
        return
      }
      case 'group':
        if (current.index !== null) emit({ op: 'save', n: 2 * current.index })
        generate(current.body)
        if (current.index !== null) emit({ op: 'save', n: 2 * current.index + 1 })
        return
      case 'repeat': {
        const [first, last] = current.groups
        const once = (): void => {
          if (first <= last) emit({ op: 'reset', from: 2 * first, to: 2 * last + 2 })
          generate(current.body)
        }
        for (let k = 0; k < current.min; k++) once()
        if (current.max === Infinity) {
          const split = emit({ op: 'jmp', x: 0 })
          once()
          emit({ op: 'jmp', x: split })
          if (current.lazy) branch(split, program.length, split + 1)
          else branch(split, split + 1, program.length)
          return
        }
        const splits: number[] = []
        for (let k = current.min; k < current.max; k++) { splits.push(emit({ op: 'jmp', x: 0 })); once() }
        for (const split of splits) {
          if (current.lazy) branch(split, program.length, split + 1)
          else branch(split, split + 1, program.length)
        }
      }
    }
  }
  emit({ op: 'save', n: 0 })
  generate(node)
  emit({ op: 'save', n: 1 })
  emit({ op: 'match' })
  return program
}

const LINE_END = /[\n\r\u2028\u2029]/
const WORD = /\w/

export interface LinearRegex {
  /** Capture positions of the leftmost match at or after `from` (only at `from` when sticky): start and end of the match, then of each group, -1 when a group took no part. */
  exec(text: string, from: number, sticky?: boolean): number[] | null
  readonly groups: number
  readonly names: Record<string, number> | null
  readonly global: boolean
  readonly unicode: boolean
}

function build(source: string, flags: string): LinearRegex {
  if (/[vy]/.test(flags)) throw new Unsupported()
  const unicode = flags.includes('u')
  const multiline = flags.includes('m')
  const parsed = parsePattern(source, unicode)
  const program = compile(parsed.node, flags)
  const slots = 2 * parsed.groups + 2
  const marks = new Int32Array(program.length)
  let generation = 0
  const exec = (text: string, from: number, sticky = false): number[] | null => {
    const holds = (kind: '^' | '$' | 'b' | 'B', at: number): boolean => {
      if (kind === '^') return at === 0 || (multiline && LINE_END.test(text[at - 1]))
      if (kind === '$') return at === text.length || (multiline && LINE_END.test(text[at]))
      const boundary = (at > 0 && WORD.test(text[at - 1])) !== (at < text.length && WORD.test(text[at]))
      return kind === 'b' ? boundary : !boundary
    }
    const add = (list: Array<{ pc: number; caps: number[] }>, start: number, caps: number[], at: number): void => {
      const stack: Array<[number, number[]]> = [[start, caps]]
      while (stack.length) {
        const [pc, current] = stack.pop()!
        if (marks[pc] === generation) continue
        marks[pc] = generation
        const instruction = program[pc]
        switch (instruction.op) {
          case 'jmp': stack.push([instruction.x, current]); break
          case 'split': stack.push([instruction.y, current], [instruction.x, current]); break
          case 'save': { const next = current.slice(); next[instruction.n] = at; stack.push([pc + 1, next]); break }
          case 'reset': { const next = current.slice(); next.fill(-1, instruction.from, instruction.to); stack.push([pc + 1, next]); break }
          case 'assert': if (holds(instruction.kind, at)) stack.push([pc + 1, current]); break
          default: list.push({ pc, caps: current })
        }
      }
    }
    const fresh = (): number[] => new Array<number>(slots).fill(-1)
    let matched: number[] | null = null
    let list: Array<{ pc: number; caps: number[] }> = []
    generation++
    add(list, 0, fresh(), from)
    for (let at = from; ;) {
      const ch = at < text.length ? (unicode ? String.fromCodePoint(text.codePointAt(at)!) : text[at]) : null
      const next: Array<{ pc: number; caps: number[] }> = []
      generation++
      for (const thread of list) {
        const instruction = program[thread.pc]
        if (instruction.op === 'match') { matched = thread.caps; break }
        if (instruction.op === 'char' && ch !== null && instruction.test(ch)) add(next, thread.pc + 1, thread.caps, at + ch.length)
      }
      if (ch === null) break
      at += ch.length
      if (!matched && !sticky) add(next, 0, fresh(), at)
      list = next
      if (!list.length && (matched || sticky)) break
    }
    return matched
  }
  return { exec, groups: parsed.groups, names: Object.keys(parsed.names).length ? parsed.names : null, global: flags.includes('g'), unicode }
}

const compiled = new Map<string, LinearRegex | null>()

function lookup(source: string, flags: string): LinearRegex | null {
  const key = `${flags}/${source}`
  if (compiled.has(key)) return compiled.get(key)!
  let result: LinearRegex | null = null
  try { result = build(source, flags) } catch (error) { if (!(error instanceof Unsupported) && !(error instanceof RangeError)) throw error }
  if (compiled.size >= 256) compiled.clear()
  compiled.set(key, result)
  return result
}

/** Why a pattern with nested repetition cannot be run safely, or null when it can (or has none). */
export function nestedRepetitionProblem(source: string, flags: string): string | null {
  if (!repeatsRepetition(source) || lookup(source, flags)) return null
  return `Regular expression /${source}/ repeats a group that already repeats and also uses a back-reference, a lookaround, the y or v flag or a very large count; write it without the nested repetition`
}

/** The linear-time matcher for a pattern with nested repetition, or null for any other pattern (which runs natively). */
const linear = new WeakMap<RegExp, LinearRegex | null>()
export function linearRegex(regexp: RegExp): LinearRegex | null {
  let result = linear.get(regexp)
  if (result === undefined) linear.set(regexp, result = repeatsRepetition(regexp.source) ? lookup(regexp.source, regexp.flags) : null)
  return result
}

const advance = (text: string, at: number, unicode: boolean): number => (unicode && (text.codePointAt(at) ?? 0) > 0xffff ? at + 2 : at + 1)
const group = (text: string, caps: number[], index: number): string | undefined => (caps[2 * index] < 0 ? undefined : text.slice(caps[2 * index], caps[2 * index + 1]))

/** `String.prototype.test` for a linear matcher. */
export function linearTest(regexp: LinearRegex, text: string): boolean {
  return regexp.exec(text, 0) !== null
}

/** `String.prototype.replace` with a replacement text, for a linear matcher. */
export function linearReplace(regexp: LinearRegex, text: string, replacement: string): string {
  let out = ''
  let last = 0
  let from = 0
  while (from <= text.length) {
    const caps = regexp.exec(text, from)
    if (!caps) break
    out += text.slice(last, caps[0]) + replacement.replace(/\$([$&`']|\d\d?|<[^>]*>)/g, (all, key: string) => {
      if (key === '$') return '$'
      if (key === '&') return text.slice(caps[0], caps[1])
      if (key === '`') return text.slice(0, caps[0])
      if (key === "'") return text.slice(caps[1])
      if (key[0] === '<') return regexp.names ? (regexp.names[key.slice(1, -1)] ? group(text, caps, regexp.names[key.slice(1, -1)]) ?? '' : '') : all
      const two = Number(key)
      if (key.length === 2 && two >= 1 && two <= regexp.groups) return group(text, caps, two) ?? ''
      const one = Number(key[0])
      return one >= 1 && one <= regexp.groups ? (group(text, caps, one) ?? '') + key.slice(1) : all
    })
    last = caps[1]
    if (!regexp.global) break
    from = caps[1] === caps[0] ? advance(text, caps[1], regexp.unicode) : caps[1]
  }
  return out + text.slice(last)
}

/** `String.prototype.split` with a regular expression, for a linear matcher. */
export function linearSplit(regexp: LinearRegex, text: string, limit?: number): Array<string | undefined> {
  const most = limit === undefined ? 2 ** 32 - 1 : limit >>> 0
  const out: Array<string | undefined> = []
  if (!most) return out
  if (!text.length) return regexp.exec(text, 0, true) ? out : [text]
  let start = 0
  let from = 0
  while (from < text.length) {
    const caps = regexp.exec(text, from)
    if (!caps || caps[0] >= text.length) break
    if (caps[1] === start) { from = advance(text, caps[0], regexp.unicode); continue }
    out.push(text.slice(start, caps[0]))
    if (out.length === most) return out
    for (let index = 1; index <= regexp.groups; index++) {
      out.push(group(text, caps, index))
      if (out.length === most) return out
    }
    start = from = caps[1]
  }
  out.push(text.slice(start))
  return out
}
