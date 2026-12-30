import { normalizeLinkPreferences, parseLinkUrl, recognizeLinkValue } from '@valley/plugin-sdk/linkTargets'
import DOMPurify from 'dompurify'
import { assetUrlForRelPath } from '@valley/plugin-sdk/fileTypes'
import { React, api, text } from './runtime'
import { Icon } from './icons'
import type { BaseCell, BaseColumn } from './engine/types'
import { calendarDate } from './engine/library'
import { listTotals } from './engine/values'
import { numberDisplay } from './engine/document'
import type { LinkSuggestion } from './indexOwner'

export interface CellActions {
  /** The realm path a link names; `from`, the note it is written in, decides between notes of the same name. */
  resolveLink: (reference: string, from?: string) => string | null
  openFile: (path: string, event?: { metaKey: boolean; ctrlKey: boolean }) => void
  /** Realm files for the `[[` suggestions of a text editor. */
  suggestLinks?: (query: string) => LinkSuggestion[]
}

const pad = (value: number): string => String(value).padStart(2, '0')
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** Format with Valley's General → Date format pattern (dd, mm, mmm, yyyy, ddd…). */
export function formatDate(date: Date, pattern: string): string {
  return pattern.replace(/dddd|ddd|dd|d|mmmm|mmm|mm|m|yyyy|yy/gi, (token) => {
    switch (token.toLowerCase()) {
      case 'dddd': return DAYS[date.getDay()]
      case 'ddd': return DAYS[date.getDay()].slice(0, 3)
      case 'dd': return pad(date.getDate())
      case 'd': return String(date.getDate())
      case 'mmmm': return MONTHS[date.getMonth()]
      case 'mmm': return MONTHS[date.getMonth()].slice(0, 3)
      case 'mm': return pad(date.getMonth() + 1)
      case 'm': return String(date.getMonth() + 1)
      case 'yyyy': return String(date.getFullYear()).padStart(4, '0')
      case 'yy': return String(date.getFullYear()).slice(-2)
    }
    return token
  })
}

export function formatTime(date: Date): string {
  // Hours and minutes only, also for file times and stored seconds; the note keeps the full value.
  const twelve = api.getState().timeFormat === '12h'
  if (!twelve) return `${pad(date.getHours())}:${pad(date.getMinutes())}`
  const hours = date.getHours() % 12 || 12
  return `${hours}:${pad(date.getMinutes())} ${date.getHours() < 12 ? 'AM' : 'PM'}`
}

/** Parse `YYYY-MM-DD` / `YYYY-MM-DDTHH:mm[:ss[.fff]]` as a local date; a time with `Z` or an offset is that instant in local time. */
export function parseLocalDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}(?::?\d{2})?)?)?/.exec(value)
  if (!match) return null
  const local = calendarDate(+match[1], +match[2], +match[3], +(match[4] ?? 0), +(match[5] ?? 0), +(match[6] ?? 0))
  const zone = match[7]
  if (!local || !zone) return local
  const digits = zone.replace(':', '')
  const offset = zone === 'Z' ? 0 : (zone[0] === '-' ? -1 : 1) * (Number(digits.slice(1, 3)) * 60 + Number(digits.slice(3, 5) || 0))
  const wall = Date.UTC(2000, 0, 1, local.getHours(), local.getMinutes(), local.getSeconds()) - Date.UTC(2000, 0, 1)
  const utcDay = new Date(0)
  utcDay.setUTCFullYear(+match[1], +match[2] - 1, +match[3])
  return new Date(utcDay.getTime() + wall - offset * 60_000)
}

/** The local `YYYY-MM-DDTHH:mm` a date-and-time editor starts from. */
export function editorDateTime(raw: string): string {
  if (!/[T ]\d{2}:\d{2}.*(Z|[+-]\d{2}(:?\d{2})?)$/.test(raw)) return raw.replace(' ', 'T').slice(0, 16)
  const date = parseLocalDate(raw)
  if (!date) return raw.replace(' ', 'T').slice(0, 16)
  return `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function displayDate(value: string, time: boolean): string {
  const date = parseLocalDate(value)
  return date ? displayDateValue(date, time) : value
}

/** A date as cells show it: Valley's date format, then the time in its 12- or 24-hour clock. */
export function displayDateValue(date: Date, time: boolean): string {
  const day = formatDate(date, api.getState().dateFormat || 'yyyy-mm-dd')
  return time ? `${day} ${formatTime(date)}` : day
}

function InternalLink({ label, target, actions, unresolved }: { label: string; target: string | null; actions: CellActions; unresolved?: boolean }) {
  return (
    <a
      href="#"
      className={unresolved ? 'base-link is-unresolved' : 'base-link'}
      data-base-link={target ?? ''}
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        if (target) actions.openFile(target, event)
      }}
    >
      {label}
    </a>
  )
}

function ExternalLink({ href, label }: { href: string; label: string }) {
  return (
    <a
      href="#"
      className="base-link is-external"
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        if (parseLinkUrl(href)) void api.links.open(href)
      }}
    >
      {label}
    </a>
  )
}

const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?(?![\w:.+-])/

function PlainValues({ value }: { value: string }) {
  const preferences = normalizeLinkPreferences(api.settings.core.get('linkActions'))
  const parts: React.ReactNode[] = []
  let copied = 0
  let plain = 0
  for (const match of value.matchAll(/(^|[\s(])(?=[+\p{L}\d])/gu)) {
    const from = match.index! + match[0].length
    if (from < copied || from < plain) continue
    const stamp = ISO_TIMESTAMP.exec(value.slice(from))
    if (stamp) { plain = from + stamp[0].length; continue }
    const link = recognizeLinkValue(value.slice(from), api.getState().dateFormat)
    if (!link || !preferences[link.target.category].recognize) continue
    parts.push(value.slice(copied, from), <span key={from} className="base-link is-external" role="link" tabIndex={0}
      onClick={event => { event.stopPropagation(); if (!event.shiftKey && !event.altKey && event.currentTarget.ownerDocument.getSelection()?.isCollapsed !== false) void api.links.open(link.target) }}
      onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.altKey) { event.preventDefault(); event.stopPropagation(); void api.links.open(link.target) } }}
    >{value.slice(from, from + link.length)}</span>)
    copied = from + link.length
  }
  parts.push(value.slice(copied))
  return <>{parts}</>
}

/** Inline text with wikilinks and web links rendered as links. */
/** The note whose values are shown inside: its folder decides between linked notes of the same name. */
let linkSource: React.Context<string> | undefined
const linkContext = (): React.Context<string> => linkSource ??= React.createContext('')
export function LinkSource({ value, children }: { value: string; children: React.ReactNode }) {
  const Context = linkContext()
  return <Context.Provider value={value}>{children}</Context.Provider>
}

export function RichText({ value, actions }: { value: string; actions: CellActions }) {
  const from = React.useContext(linkContext())
  const parts: React.ReactNode[] = []
  const pattern = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]|(https?:\/\/[^\s)]+)/g
  let last = 0
  for (const match of value.matchAll(pattern)) {
    if (match.index! > last) parts.push(<PlainValues key={`text:${last}`} value={value.slice(last, match.index)} />)
    if (match[3]) parts.push(<ExternalLink key={match.index} href={match[3]} label={match[3]} />)
    else {
      const target = actions.resolveLink(match[1].split('#')[0], from)
      parts.push(<InternalLink key={match.index} label={match[2] ?? match[1]} target={target} unresolved={!target} actions={actions} />)
    }
    last = match.index! + match[0].length
  }
  if (last < value.length) parts.push(<PlainValues key={`text:${last}`} value={value.slice(last)} />)
  return <>{parts}</>
}

const SCALAR_WIDGETS = new Set(['text', 'number', 'checkbox', 'date', 'datetime'])

/** A list or object in a property whose type holds a single value. */
export function mismatchesType(column: BaseColumn, raw: unknown): boolean {
  return column.kind === 'note' && SCALAR_WIDGETS.has(column.widget ?? 'text') && raw !== null && typeof raw === 'object'
}

function TruncatedList({ shown, total }: { shown: number; total: number | undefined }) {
  return total === undefined ? null : <span className="base-value-list-truncated">{text('listTruncated', { shown, total })}</span>
}

/** Read-only rendering of an evaluated value. */
export function CellValue({ cell, actions }: { cell: BaseCell | undefined; actions: CellActions }): React.ReactElement | null {
  if (cell === null || cell === undefined) return null
  if (typeof cell === 'boolean') return <input className="base-checkbox" type="checkbox" checked={cell} disabled aria-label={String(cell)} />
  if (typeof cell === 'number') return <span className="base-value-number">{String(cell)}</span>
  if (typeof cell === 'string') return <span className="base-value-text">{cell}</span>
  switch (cell.__baseValue) {
    case 'error':
      return (
        <span className="base-formula-error" title={cell.message}>
          <Icon name="triangle-alert" size={14} />
          <span className="base-formula-error-message">{cell.message}</span>
        </span>
      )
    case 'link': {
      const label = cell.display ?? (cell.path ? cell.link.split('/').pop()!.replace(/\.md$/i, '') : cell.link)
      return <InternalLink label={cell.display ?? (cell.link.includes('/') ? cell.link : label)} target={cell.path} unresolved={!cell.path} actions={actions} />
    }
    case 'url': return <ExternalLink href={cell.value} label={cell.display ?? cell.value} />
    case 'file': return <InternalLink label={cell.name} target={cell.path} actions={actions} />
    case 'image': {
      const src = cell.path ? assetUrlForRelPath(cell.path) : /^(https?:|data:)/i.test(cell.value) ? cell.value : null
      return src ? <img className="base-value-image" src={src} alt="" /> : null
    }
    case 'html':
      return <span className="base-value-html" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(cell.value, { USE_PROFILES: { html: true } }) }} />
    case 'icon': return <span className="base-value-icon"><Icon name={cell.value} /></span>
    case 'tag': return <span className="base-tag">{cell.value.replace(/^#/, '')}</span>
    case 'number': return <span className="base-value-number">{cell.text}</span>
    case 'list':
      return (
        <span className="base-value-list">
          {cell.items.map((item, index) => (
            <span key={index} className="base-value-list-item"><CellValue cell={item} actions={actions} /></span>
          ))}
          <TruncatedList shown={cell.items.length} total={cell.total} />
        </span>
      )
    case 'date': return <span className="base-value-date">{displayDate(cell.value, cell.time)}</span>
    case 'duration': case 'relative': case 'object': return <span className="base-value-text">{cell.text}</span>
    case 'regexp': return <span className="base-value-text">{cell.value}</span>
  }
  return null
}

// ---- Property editors --------------------------------------------------------------

export interface PropertyEditorProps {
  widget: string
  value: unknown
  label: string
  readonly: boolean
  actions: CellActions
  onSave: (value: unknown) => Promise<void>
  /** Says that typed text was not saved, because the note holds a newer value. */
  onRefused?: (message: string) => void
  /** Focus request from the grid (Enter / click on the cell). */
  editing: boolean
  onEditingChange: (editing: boolean) => void
  /** Receives the open editor's own finish path so the grid can close it without a native blur. */
  closeRef?: { current: (() => void) | null }
  /** Text typed on the selected cell that started this edit; it replaces the value in the editor. */
  seed?: string
}

const jsonText = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value) : value === null || value === undefined ? '' : JSON.stringify(value))

function useFinish(editing: boolean, closeRef: PropertyEditorProps['closeRef'], finish: () => void) {
  const done = React.useRef(false)
  const latest = React.useRef(finish)
  latest.current = finish
  React.useEffect(() => { if (editing) done.current = false }, [editing])
  React.useLayoutEffect(() => {
    if (!closeRef || !editing) return
    const close = (): void => latest.current()
    closeRef.current = close
    return () => { if (closeRef.current === close) closeRef.current = null }
  }, [closeRef, editing])
  // A row that leaves the view while its cell is open takes the input away without a blur: what was typed is saved all the same.
  const open = React.useRef(editing)
  open.current = editing
  React.useLayoutEffect(() => () => { if (open.current) latest.current() }, [])
  return { claim: (): boolean => { if (done.current) return false; done.current = true; return true }, rearm: (): void => { done.current = false } }
}

/** `[[` note suggestions for a cell input: the list follows the caret, arrows move, Enter or Tab inserts `[[name]]`, Escape closes the list only. */
function useLinkSuggestions(actions: CellActions, draft: string, setDraft: (value: string) => void, input: React.RefObject<HTMLInputElement>) {
  const [caret, setCaret] = React.useState<number | null>(null)
  const [selected, setSelected] = React.useState(0)
  const [dismissed, setDismissed] = React.useState<string | null>(null)
  const list = React.useRef<HTMLUListElement>(null)
  const picked = React.useRef<string | null>(null)
  const listId = React.useId()
  const before = caret === null ? '' : draft.slice(0, caret)
  const start = before.lastIndexOf('[[')
  const query = start >= 0 && !/\]\]|\|/.test(before.slice(start + 2)) ? before.slice(start + 2) : null
  const items = query !== null && dismissed !== `${start}:${draft}` && actions.suggestLinks ? actions.suggestLinks(query) : []
  const active = Math.min(selected, Math.max(0, items.length - 1))
  React.useLayoutEffect(() => {
    const element = list.current, field = input.current
    if (!element || !field) return
    const rect = field.getBoundingClientRect()
    element.style.left = `${Math.round(rect.left)}px`
    element.style.top = `${Math.round(rect.bottom + 2)}px`
    element.style.minWidth = `${Math.max(220, Math.round(rect.width))}px`
    if (typeof element.showPopover === 'function' && !element.matches(':popover-open')) element.showPopover()
  })
  const pick = (item: LinkSuggestion): void => {
    const after = draft.slice(caret ?? draft.length)
    const head = `${draft.slice(0, start)}[[${item.link}]]`
    picked.current = head + (after.startsWith(']]') ? after.slice(2) : after)
    setDraft(picked.current)
    setCaret(head.length)
    setSelected(0)
    requestAnimationFrame(() => input.current?.setSelectionRange(head.length, head.length))
  }
  const track = (event: React.SyntheticEvent<HTMLInputElement>): void => {
    // A selection event of the key that picked a suggestion still sees the old text: keep the caret after the inserted link.
    if (picked.current !== null && event.currentTarget.value !== picked.current) return
    picked.current = null
    const next = event.currentTarget.selectionStart
    if (next !== caret) { setCaret(next); setSelected(0) }
  }
  /** True when the key was used by the open list. */
  const keyDown = (event: React.KeyboardEvent<HTMLInputElement>): boolean => {
    if (!items.length) return false
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') setSelected((active + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length)
    else if (event.key === 'Enter' || event.key === 'Tab') pick(items[active])
    else if (event.key === 'Escape') setDismissed(`${start}:${draft}`)
    else return false
    event.preventDefault()
    return true
  }
  const popup = items.length ? (
    <ul ref={list} id={listId} {...{ popover: 'manual' }} className="base-link-suggestions" role="listbox" aria-label={text('linkSuggestions')}>
      {items.map((item, index) => (
        <li key={item.path} role="option" aria-selected={index === active} className={`base-link-suggestion${index === active ? ' is-active' : ''}`}
          onMouseDown={(event) => { event.preventDefault(); pick(item) }} onMouseEnter={() => setSelected(index)}>
          <span className="base-link-suggestion-name">{item.name}</span>
          {item.folder && <span className="base-link-suggestion-folder">{item.folder}</span>}
        </li>
      ))}
    </ul>
  ) : null
  return { popup, track, keyDown, listId: items.length ? listId : undefined }
}

function useCommit(onSave: (value: unknown) => Promise<void>) {
  const [error, setError] = React.useState('')
  const commit = (value: unknown): void => { void onSave(value).then(() => setError(''), (reason) => setError(String(reason instanceof Error ? reason.message : reason))) }
  return { error, commit }
}

function TextEditor({ value, label, readonly, actions, onSave, onRefused, editing, onEditingChange, closeRef, numeric, seed }: PropertyEditorProps & { numeric?: boolean }) {
  const { error, commit } = useCommit(onSave)
  const [draft, setDraft] = React.useState('')
  const [invalid, setInvalid] = React.useState(false)
  const cancelled = React.useRef(false)
  /** The value the editor opened with: only a change of it is written, and only while the note still holds it. */
  const opened = React.useRef(value)
  /** What this cell itself wrote, until the row shows it: that is no newer value. */
  const written = React.useRef<string | null>(null)
  /** Typed text that was not saved. The cell keeps showing it; opened again, it can be saved or dropped with Escape. */
  const [refused, setRefused] = React.useState<string | null>(null)
  const field = React.useRef<HTMLInputElement>(null)
  const links = useLinkSuggestions(numeric ? { ...actions, suggestLinks: undefined } : actions, draft, setDraft, field)
  React.useEffect(() => { if (editing) { opened.current = value; setDraft(seed ?? refused ?? jsonText(value)); setRefused(null); setInvalid(false); cancelled.current = false } }, [editing])
  React.useEffect(() => { if (!editing) written.current = null }, [value])
  const isInvalidNumber = (current: string): boolean => current.trim() !== '' && !Number.isFinite(Number(current.trim()))
  const finish = (current: string): void => {
    if (!guard.claim()) return
    onEditingChange(false)
    if (cancelled.current || current === jsonText(opened.current)) return
    const save = (next: unknown): void => {
      const now = jsonText(value)
      if (now !== jsonText(opened.current) && now !== written.current) { setRefused(current); onRefused?.(text('cellNotSaved', { typed: current, label })); return }
      written.current = jsonText(next)
      commit(next)
    }
    if (numeric) {
      const trimmed = current.trim()
      if (trimmed === '') { if (value !== null && value !== undefined) save(null); return }
      if (isInvalidNumber(trimmed)) return
      const next = Number(trimmed)
      if (next !== value) save(next)
      return
    }
    if (current !== jsonText(value)) save(current === '' && (value === null || value === undefined) ? value : current)
  }
  // Not tied to `readonly`: a cell stays open while its base is being saved, and the tab can be left right then.
  const guard = useFinish(editing, closeRef, () => finish(draft))
  if (editing && !readonly)
    return (
      <>
        <input
          ref={field}
          className={numeric ? 'base-cell-input is-number' : 'base-cell-input'}
          autoFocus
          type="text"
          inputMode={numeric ? 'decimal' : undefined}
          aria-label={label}
          aria-invalid={invalid || undefined}
          aria-controls={links.listId}
          aria-expanded={links.listId ? true : undefined}
          value={draft}
          onChange={(event) => { setDraft(event.target.value); setInvalid(false); links.track(event) }}
          onSelect={links.track}
          onFocus={guard.rearm}
          onBlur={(event) => finish(event.currentTarget.value)}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (links.keyDown(event)) return
            if (event.key === 'Enter') {
              event.preventDefault()
              if (numeric && isInvalidNumber(event.currentTarget.value)) { setInvalid(true); return }
              event.currentTarget.blur()
            }
            if (event.key === 'Escape') { event.preventDefault(); cancelled.current = true; event.currentTarget.blur() }
          }}
        />
        {invalid && <span className="base-visually-hidden" role="alert">{text('invalidNumber')}</span>}
        {links.popup}
      </>
    )
  const shown = refused !== null ? refused : value === null || value === undefined ? '' : typeof value === 'string' ? value : typeof value === 'number' ? numberDisplay(value) : JSON.stringify(value)
  return (
    <span className={numeric ? 'base-cell-text is-number' : 'base-cell-text'} title={(refused !== null ? text('cellNotSaved', { typed: refused, label }) : error) || undefined} data-invalid={error || refused !== null ? 'true' : undefined}>
      {numeric ? shown : <RichText value={shown} actions={actions} />}
    </span>
  )
}

function CheckboxEditor({ value, label, readonly, onSave }: PropertyEditorProps) {
  const { error, commit } = useCommit(onSave)
  const indeterminate = value === null || value === undefined
  return (
    <input
      ref={(element) => { if (element) element.indeterminate = indeterminate }}
      className="base-checkbox"
      type="checkbox"
      aria-label={label}
      title={error || undefined}
      checked={value === true}
      disabled={readonly}
      onClick={(event) => event.stopPropagation()}
      onChange={() => commit(!(value === true))}
    />
  )
}

const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/

/** The value a pick writes: a day only, or a day and time that keeps the existing time when only a day came back. */
export function pickedDateValue(next: string, time: boolean, raw: string): string {
  if (next === '') return ''
  if (!time) return next.slice(0, 10)
  if (DAY_ONLY.test(next)) return `${next}T${/[T ](\d{2}:\d{2})/.exec(raw)?.[1] ?? '00:00'}`
  return next.slice(0, 16)
}

function DateEditor({ widget, value, label, readonly, onSave, editing, onEditingChange, closeRef }: PropertyEditorProps) {
  const { error, commit } = useCommit(onSave)
  const time = widget === 'datetime'
  const raw = typeof value === 'string' ? value : ''
  const inputValue = time ? editorDateTime(raw) : raw.slice(0, 10)
  const anchor = React.useRef<HTMLSpanElement>(null)
  const picker = React.useRef<AbortController | null>(null)
  const latest = React.useRef({ raw, inputValue, editing, commit, onEditingChange })
  latest.current = { raw, inputValue, editing, commit, onEditingChange }
  const open = editing && !readonly
  // The picker belongs to the edit, not to a render: focus moving into the host panel, a re-render or a draft that is
  // briefly prepared for another operation keeps it up. Only the end of the edit (or of the cell) closes it.
  React.useLayoutEffect(() => {
    if (!closeRef || !open) return
    const close = (): void => { if (picker.current) picker.current.abort(); else latest.current.onEditingChange(false) }
    closeRef.current = close
    return () => { if (closeRef.current === close) closeRef.current = null }
  }, [closeRef, open])
  React.useEffect(() => {
    if (!open || picker.current || !anchor.current) return
    const controller = new AbortController()
    picker.current = controller
    const start = latest.current.inputValue
    void api.ui.pickDateTime({ mode: time ? 'datetime' : 'date', value: start, ariaLabel: label, signal: controller.signal }, { anchor: anchor.current, align: 'start', gap: 4 })
      .catch(() => null)
      .then((next) => {
        if (picker.current !== controller) return
        picker.current = null
        const current = latest.current
        if (current.editing) current.onEditingChange(false)
        if (next === null) return
        const picked = pickedDateValue(next, time, current.inputValue)
        if (picked !== start) current.commit(picked || null)
      })
    // The picker opens once per edit; the value it starts from is the one shown when editing began.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  React.useEffect(() => { if (!editing) picker.current?.abort() }, [editing])
  React.useEffect(() => () => picker.current?.abort(), [])
  return (
    <span ref={anchor} className="base-cell-text" title={error || undefined}>
      {raw ? <><Icon name="calendar" size={13} className="base-date-icon" />{displayDate(raw, time)}</> : null}
    </span>
  )
}

function ListEditor({ widget, value, label, readonly: locked, actions, onSave, editing, onEditingChange, closeRef, seed }: PropertyEditorProps) {
  const { error, commit } = useCommit(onSave)
  const total = Array.isArray(value) ? listTotals.get(value) : undefined
  const readonly = locked || total !== undefined
  const items = (Array.isArray(value) ? value : value === null || value === undefined || value === '' ? [] : [value]).filter((item) => item !== null && item !== undefined)
  const [draft, setDraft] = React.useState('')
  const field = React.useRef<HTMLInputElement>(null)
  const tags = widget === 'tags'
  const links = useLinkSuggestions(tags ? { ...actions, suggestLinks: undefined } : actions, draft, setDraft, field)
  React.useEffect(() => { if (editing) setDraft(seed ?? '') }, [editing])
  const save = (next: unknown[]): void => commit(next.length ? next : null)
  const add = (): void => {
    const entry = draft.trim().replace(tags ? /^#/ : /^$/, '')
    setDraft('')
    if (entry && !items.map(String).includes(entry)) save([...items, entry])
  }
  const guard = useFinish(editing && total === undefined, closeRef, () => { if (guard.claim()) { add(); onEditingChange(false) } })
  return (
    <span className="base-pills" title={error || undefined}>
      {items.map((item, index) => (
        <span key={`${index}:${String(item)}`} className={tags ? 'base-pill is-tag' : 'base-pill'}>
          <span className="base-pill-label">{tags ? String(item).replace(/^#/, '') : <RichText value={String(item)} actions={actions} />}</span>
          {!readonly && (
            <button
              type="button"
              className="base-pill-remove"
              aria-label={`${text('remove')} ${String(item)}`}
              onClick={(event) => { event.stopPropagation(); save(items.filter((_, i) => i !== index)) }}
            >
              <Icon name="x" size={12} />
            </button>
          )}
        </span>
      ))}
      <TruncatedList shown={items.length} total={total} />
      {editing && !readonly && (
        <input
          ref={field}
          className="base-pill-input"
          autoFocus
          aria-label={label}
          aria-controls={links.listId}
          aria-expanded={links.listId ? true : undefined}
          value={draft}
          onChange={(event) => { setDraft(event.target.value); links.track(event) }}
          onSelect={links.track}
          onFocus={guard.rearm}
          onBlur={() => { if (guard.claim()) { add(); onEditingChange(false) } }}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (links.keyDown(event)) return
            if (event.key === 'Enter' || event.key === ',') { event.preventDefault(); add() }
            if (event.key === 'Backspace' && !draft && items.length) save(items.slice(0, -1))
            if (event.key === 'Escape') { event.preventDefault(); setDraft(''); onEditingChange(false) }
          }}
        />
      )}
      {editing && !readonly && links.popup}
    </span>
  )
}

/** Editor for a note property cell, chosen by the cell's widget. */
export function PropertyEditor(props: PropertyEditorProps) {
  switch (props.widget) {
    case 'checkbox': return <CheckboxEditor {...props} />
    case 'number': return <TextEditor {...props} numeric />
    case 'date': case 'datetime': return <DateEditor {...props} />
    case 'multitext': case 'tags': case 'aliases': return <ListEditor {...props} />
    case 'unknown': return <span className="base-cell-text">{jsonText(props.value)}<TruncatedList shown={Array.isArray(props.value) ? props.value.length : 0} total={Array.isArray(props.value) ? listTotals.get(props.value) : undefined} /></span>
  }
  return <TextEditor {...props} />
}
