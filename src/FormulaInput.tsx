import { React, api, text } from './runtime'
import { functionCatalog, parseExpression, type FunctionSignature } from './engine/values'
import type { Node } from './engine/parser'

export interface FormulaProperty { expression: string; label: string; kind: 'note' | 'file' | 'formula' }

interface Suggestion { id: string; insert: string; label: string; detail: string; description: string; call: boolean; empty: boolean }
interface Context { from: number; prefix: string; member: string | null }
interface CallContext { name: string; method: boolean; argument: number }

const MAX_SUGGESTIONS = 50

/** Whether the caret sits inside a quoted string. */
function insideLiteral(source: string, caret: number): boolean {
  let quote: string | null = null
  for (let index = 0; index < caret; index++) {
    const char = source[index]
    if (quote) {
      if (char === '\\') index++
      else if (char === quote) quote = null
    } else if (char === '"' || char === "'") quote = char
  }
  return quote !== null
}

export function completionContext(source: string, caret: number): Context | null {
  if (insideLiteral(source, caret)) return null
  const before = source.slice(0, caret)
  const match = /([A-Za-z_$][\w$]*)?$/.exec(before)
  const prefix = match?.[1] ?? ''
  const from = caret - prefix.length
  const dot = /([A-Za-z_$][\w$]*|[)\]"'])?\s*\.$/.exec(source.slice(0, from))
  if (dot) return { from, prefix, member: dot[1] && /^[A-Za-z_$]/.test(dot[1]) ? dot[1] : '' }
  if (!prefix || /\d$/.test(source.slice(0, from))) return null
  return { from, prefix, member: null }
}

/** The innermost call the caret is inside: its name, whether it is a method, and the argument index. */
export function callContext(source: string, caret: number): CallContext | null {
  let quote: string | null = null
  const opens: Array<{ at: number; commas: number }> = []
  for (let index = 0; index < caret; index++) {
    const char = source[index]
    if (quote) { if (char === '\\') index++; else if (char === quote) quote = null; continue }
    if (char === '"' || char === "'") quote = char
    else if (char === '(' || char === '[' || char === '{') opens.push({ at: char === '(' ? index : -1, commas: 0 })
    else if (char === ')' || char === ']' || char === '}') opens.pop()
    else if (char === ',' && opens.length) opens[opens.length - 1].commas++
  }
  const innermost = opens.at(-1)
  if (quote || !innermost || innermost.at < 0) return null
  const match = /(\.)?\s*([A-Za-z_$][\w$]*)\s*$/.exec(source.slice(0, innermost.at))
  return match ? { name: match[2], method: Boolean(match[1]), argument: innermost.commas } : null
}

const describe = (entry: FunctionSignature): string => {
  const key = `bases.fn.${(entry.receiver ?? 'global').toLowerCase()}.${entry.name.toLowerCase()}`
  const value = api.ui.t(key)
  return value && value !== key ? value : ''
}

export function signatureText(entry: FunctionSignature): string {
  return `${entry.receiver ? `${entry.receiver}.` : ''}${entry.name}(${entry.params.map((param) => `${param.variadic ? '...' : ''}${param.name}${param.optional ? '?' : ''}`).join(', ')})`
}

function collectCalls(root: Node, out: Array<{ name: string; method: boolean }>, failures: string[] = []): void {
  const pending: Node[] = [root]
  while (pending.length) {
    const node = pending.pop()!
    switch (node.k) {
      case 'call':
        if (node.callee.k === 'id') out.push({ name: node.callee.name, method: false })
        else if (node.callee.k === 'member') { out.push({ name: node.callee.name, method: true }); pending.push(node.callee.obj) }
        pending.push(...node.args)
        break
      case 'member': pending.push(node.obj); break
      case 'index': pending.push(node.obj, node.key); break
      case 'array': pending.push(...node.items); break
      case 'object': for (const [, value] of node.entries) pending.push(value); break
      case 'unary': pending.push(node.arg); break
      case 'bin': pending.push(node.l, node.r); break
      case 'fail': failures.push(node.message); break
      default: break
    }
  }
}

/** A readable problem with the formula, or null when it parses and calls only known functions. */
export function formulaProblem(source: string): string | null {
  if (!source.trim()) return null
  const node = parseExpression(source)
  if (!node) return text('formulaSyntaxError')
  const calls: Array<{ name: string; method: boolean }> = []
  const failures: string[] = []
  collectCalls(node, calls, failures)
  if (failures.length) return failures[0]
  const catalog = functionCatalog()
  const unknown = calls.find((call) => !catalog.some((entry) => entry.name.toLowerCase() === call.name.toLowerCase() && (call.method ? entry.receiver !== null : entry.receiver === null)))
  return unknown ? text('formulaUnknownFunction', { name: unknown.name }) : null
}

function suggestionsFor(context: Context, properties: FormulaProperty[]): Suggestion[] {
  const prefix = context.prefix.toLowerCase()
  const matches = (name: string): boolean => name.toLowerCase().startsWith(prefix)
  const out: Suggestion[] = []
  const fromCatalog = (entry: FunctionSignature): Suggestion => ({
    id: `fn:${entry.receiver ?? ''}:${entry.name}`, insert: entry.name, label: entry.name, detail: signatureText(entry), description: describe(entry), call: true, empty: entry.params.length === 0,
  })
  const member = context.member
  if (member !== null && ['note', 'file', 'formula'].includes(member)) {
    for (const property of properties) {
      if (property.kind !== member) continue
      const name = property.expression.replace(/^(file|formula|note)\./, '')
      if (!/^[A-Za-z_$][\w$]*$/.test(name) || !matches(name)) continue
      out.push({ id: `prop:${property.expression}`, insert: name, label: name, detail: text('formulaPropertyKind'), description: property.label, call: false, empty: false })
    }
    if (member === 'file') return out
  }
  if (member !== null) {
    const seen = new Set<string>()
    for (const entry of functionCatalog()) {
      if (entry.receiver === null || !matches(entry.name)) continue
      const key = entry.name.toLowerCase()
      if (seen.has(key)) { const first = out.find((item) => item.call && item.insert.toLowerCase() === key); if (first) first.detail += ` · ${signatureText(entry)}`; continue }
      seen.add(key)
      out.push(fromCatalog(entry))
    }
    return out.slice(0, MAX_SUGGESTIONS)
  }
  for (const property of properties) {
    if (!property.expression.toLowerCase().startsWith(prefix) && !property.label.toLowerCase().startsWith(prefix)) continue
    out.push({ id: `prop:${property.expression}`, insert: property.expression, label: property.expression, detail: text('formulaPropertyKind'), description: property.label === property.expression ? '' : property.label, call: false, empty: false })
  }
  for (const entry of functionCatalog()) if (entry.receiver === null && matches(entry.name)) out.push(fromCatalog(entry))
  return out.slice(0, MAX_SUGGESTIONS)
}

export function FormulaInput({ value, onChange, onCommit, disabled, properties, label }: {
  value: string
  onChange: (value: string) => void
  onCommit: () => void
  disabled?: boolean
  properties: FormulaProperty[]
  label?: string
}) {
  const area = React.useRef<HTMLTextAreaElement>(null)
  const listId = React.useId()
  const [caret, setCaret] = React.useState<number | null>(null)
  const [active, setActive] = React.useState(0)
  const [dismissed, setDismissed] = React.useState<string | null>(null)
  const context = caret === null ? null : completionContext(value, caret)
  const contextKey = context ? `${context.from}:${context.prefix}:${context.member}` : null
  const suggestions = context && contextKey !== dismissed && !disabled ? suggestionsFor(context, properties).filter((item) => !(item.insert === context.prefix && !item.call)) : []
  const open = suggestions.length > 0
  const selected = Math.min(active, Math.max(0, suggestions.length - 1))
  const call = caret === null ? null : callContext(value, caret)
  const callEntries = call ? functionCatalog().filter((entry) => entry.name.toLowerCase() === call.name.toLowerCase() && (call.method ? entry.receiver !== null : entry.receiver === null)) : []
  const problem = formulaProblem(value)
  React.useEffect(() => { setActive(0) }, [contextKey])

  const track = (): void => {
    const node = area.current
    if (node && node.ownerDocument.activeElement === node) setCaret(node.selectionStart === node.selectionEnd ? node.selectionStart : null)
  }
  const accept = (item: Suggestion): void => {
    if (!context || caret === null) return
    const end = caret + (/^[\w$]*/.exec(value.slice(caret))?.[0].length ?? 0)
    const after = value.slice(end)
    const opensCall = item.call && !after.startsWith('(')
    const insert = item.insert + (opensCall ? '()' : '')
    const next = value.slice(0, context.from) + insert + after
    const position = context.from + item.insert.length + (opensCall ? (item.empty ? 2 : 1) : item.call ? 1 : 0)
    onChange(next)
    setCaret(position)
    setDismissed(null)
    requestAnimationFrame(() => { const node = area.current; if (node) { node.focus(); node.setSelectionRange(position, position) } })
  }
  return (
    <div className="base-formula">
      <textarea
        ref={area}
        className="base-formula-input"
        value={value}
        disabled={disabled}
        spellCheck={false}
        rows={4}
        aria-label={label}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open ? `${listId}-${selected}` : undefined}
        aria-invalid={problem ? true : undefined}
        onChange={(event) => { onChange(event.target.value); setCaret(event.target.selectionStart === event.target.selectionEnd ? event.target.selectionStart : null) }}
        onSelect={track}
        onKeyUp={(event) => { if (!['ArrowUp', 'ArrowDown', 'Enter', 'Tab', 'Escape'].includes(event.key)) track() }}
        onClick={track}
        onFocus={track}
        onBlur={() => { setCaret(null); onCommit() }}
        onKeyDown={(event) => {
          if (!open) return
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            setActive((selected + (event.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length)
          } else if (event.key === 'Enter' || event.key === 'Tab') {
            event.preventDefault()
            accept(suggestions[selected])
          } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            setDismissed(contextKey)
          }
        }}
      />
      {open && (
        <ul id={listId} className="base-formula-suggestions" role="listbox" aria-label={text('formulaSuggestions')}>
          {suggestions.map((item, index) => (
            <li
              key={item.id}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === selected}
              className={`base-formula-suggestion${index === selected ? ' is-active' : ''}`}
              onMouseDown={(event) => { event.preventDefault(); accept(item) }}
              onMouseEnter={() => setActive(index)}
            >
              <span className="base-formula-suggestion-label">{item.label}</span>
              <span className="base-formula-suggestion-detail">{item.detail}</span>
              {item.description && index === selected && <span className="base-formula-suggestion-description">{item.description}</span>}
            </li>
          ))}
        </ul>
      )}
      {!open && call && callEntries.length > 0 && (
        <div className="base-formula-signature" role="status">
          {callEntries.slice(0, 3).map((entry) => (
            <div key={`${entry.receiver}:${entry.name}`} className="base-formula-signature-line">
              <code>
                {entry.receiver ? `${entry.receiver}.` : ''}{entry.name}(
                {entry.params.map((param, index) => {
                  const current = index === Math.min(call.argument, entry.params.length - 1) && (index === call.argument || param.variadic)
                  return (
                    <React.Fragment key={param.name}>
                      {index > 0 && ', '}
                      <span className={current ? 'is-current' : undefined}>{param.variadic ? '...' : ''}{param.name}{param.optional ? '?' : ''}</span>
                    </React.Fragment>
                  )
                })})
              </code>
              {describe(entry) && <span className="base-formula-signature-description">{describe(entry)}</span>}
            </div>
          ))}
        </div>
      )}
      {problem ? <div className="base-formula-problem" role="alert">{problem}</div> : value.trim() && <div className="base-formula-valid" aria-live="polite">{text('formulaValid')}</div>}
    </div>
  )
}
