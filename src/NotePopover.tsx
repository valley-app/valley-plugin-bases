import type { UiMenuTarget } from '@valley/plugin-sdk'
import type { FileBaseline } from '@valley/plugin-sdk/types'
import { React, api, text, type BaseSession } from './runtime'
import { Icon } from './icons'

export interface CreatedNote {
  path: string
  content: string
  baseline: FileBaseline
}

interface NoteDraftState {
  path: string
  title: string
  error: string
  titleError: string
  revision: number
  refused: number
}

export interface NoteFilterCheck {
  matches(path: string, content: string): boolean
  subscribe(listener: () => void): () => void
}

const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/
export const NOTE_SAVE_DELAY = 300

const noteName = (path: string): string => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '')

export function createNoteDraft(session: BaseSession, note: CreatedNote) {
  const api = session.api
  let head = FRONTMATTER.exec(note.content)?.[0] ?? ''
  let body = note.content.slice(head.length)
  let saved = note.content
  let baseline: FileBaseline | null = note.baseline
  let dirty = false
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let queue: Promise<unknown> = Promise.resolve()
  let state: NoteDraftState = { path: note.path, title: noteName(note.path), error: '', titleError: '', revision: 0, refused: 0 }
  const listeners = new Set<() => void>()
  const edits = new Set<() => void>()
  const set = (next: Partial<NoteDraftState>): void => {
    state = { ...state, ...next }
    listeners.forEach((listener) => listener())
  }
  const stop = (key: 'noteConflict' | 'noteSaveFailed'): false => {
    stopped = true
    set({ error: text(key) })
    return false
  }
  const schedule = (): void => {
    clearTimeout(timer)
    timer = setTimeout(() => { void flush() }, NOTE_SAVE_DELAY)
  }
  const resume = (): void => {
    stopped = false
    set({ error: '' })
    if (dirty) schedule()
  }
  const enqueue = <T,>(run: () => Promise<T>): Promise<T> => {
    const next = queue.then(() => session.run(run))
    queue = next.catch(() => {})
    return next
  }
  const write = async (): Promise<void> => {
    if (!dirty || stopped) return
    const content = head + body
    dirty = false
    let result: Awaited<ReturnType<typeof api.realm.writeFileGuarded>>
    try { result = await api.realm.writeFileGuarded(state.path, content, baseline) }
    catch { dirty = true; stop('noteSaveFailed'); return }
    if (result.ok) { baseline = result.baseline; saved = content; return }
    dirty = true
    stop(result.reason === 'conflict' ? 'noteConflict' : 'noteSaveFailed')
  }
  const flush = (): Promise<void> => {
    clearTimeout(timer)
    timer = undefined
    return enqueue(write).catch(() => { if (dirty) stop('noteSaveFailed') })
  }
  const rename = (input: string): Promise<boolean> => enqueue(async () => {
    const name = input.trim().replace(/\.md$/i, '').trim()
    const folder = state.path.slice(0, state.path.lastIndexOf('/') + 1)
    const next = `${folder}${name}.md`
    if (next === state.path) { set({ title: name, titleError: '' }); return true }
    if (!name || /[\\/:]/.test(name) || name.startsWith('.')) { set({ titleError: text('noteNameInvalid') }); return false }
    if (stopped) return false
    clearTimeout(timer)
    timer = undefined
    await write()
    if (stopped) return false
    const current = await api.realm.readTextDocument(state.path)
    if (!current || current.content !== saved) return stop('noteConflict')
    const moved = await api.realm.renameTextDocumentGuarded(state.path, next, current.revisionToken)
    if (!moved.ok) {
      if (moved.reason === 'occupied') { set({ titleError: text('noteNameOccupied', { name }) }); return false }
      if (moved.reason === 'error') { set({ titleError: text('noteRenameFailed') }); return false }
      return stop('noteConflict')
    }
    set({ path: moved.relPath, title: noteName(moved.relPath), titleError: '' })
    const fresh = await api.realm.readFileBaseline(moved.relPath)
    if (!fresh?.baseline || fresh.content !== saved) return stop('noteConflict')
    baseline = fresh.baseline
    return true
  }).catch(() => { set({ titleError: text('noteRenameFailed') }); return false })
  const overwrite = (): Promise<boolean> => enqueue(async () => {
    const fresh = await api.realm.readFileBaseline(state.path)
    const content = head + body
    const result = await api.realm.writeFileGuarded(state.path, content, fresh?.baseline ?? null)
    if (!result.ok) return stop(result.reason === 'conflict' ? 'noteConflict' : 'noteSaveFailed')
    baseline = result.baseline
    saved = content
    dirty = head + body !== content
    resume()
    return true
  }).catch(() => stop('noteSaveFailed'))
  const reload = (content: string, current: FileBaseline | null): void => {
    clearTimeout(timer)
    timer = undefined
    head = FRONTMATTER.exec(content)?.[0] ?? ''
    body = content.slice(head.length)
    saved = content
    baseline = current
    dirty = false
    stopped = false
    set({ error: '', revision: state.revision + 1 })
  }
  const discard = (): Promise<void> => enqueue(async () => {
    const fresh = await api.realm.readFileBaseline(state.path)
    reload(fresh?.content ?? '', fresh?.baseline ?? null)
  }).catch(() => {
    dirty = false
    set({ revision: state.revision + 1 })
  })
  const draft = {
    body: () => body,
    path: () => state.path,
    snapshot: () => state,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    edit: (value: string): void => {
      if (value === body) return
      body = value
      dirty = true
      if (!stopped) schedule()
      edits.forEach((listener) => listener())
    },
    content: () => head + body,
    onEdit: (listener: () => void) => { edits.add(listener); return () => { edits.delete(listener) } },
    type: (title: string): void => set({ title, titleError: '' }),
    revertTitle: (): void => set({ title: noteName(state.path), titleError: '' }),
    commitTitle: (): Promise<boolean> => rename(state.title),
    flush,
    overwrite,
    discard,
    /** Commit the title field and every pending write; false keeps the popover open while a title or unsaved text needs a decision. */
    settle: async (): Promise<boolean> => {
      const renamed = state.title === noteName(state.path) || await rename(state.title)
      await flush()
      if (stopped && dirty) { set({ refused: state.refused + 1 }); return false }
      return renamed
    },
  }
  return draft
}

type NoteDraft = ReturnType<typeof createNoteDraft>

function outsideView(filter: NoteFilterCheck | undefined, draft: NoteDraft): boolean {
  try { return filter ? !filter.matches(draft.path(), draft.content()) : false } catch { return false }
}

export function NewNotePopover({ draft, close, openInTab, filter }: { draft: NoteDraft; close: () => void; openInTab: (path: string) => Promise<void>; filter?: NoteFilterCheck }) {
  const state = React.useSyncExternalStore(draft.subscribe, draft.snapshot)
  const [outside, setOutside] = React.useState(() => outsideView(filter, draft))
  const shown = React.useRef(outside)
  React.useEffect(() => {
    if (!filter) return undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const update = (): void => { const next = outsideView(filter, draft); if (next !== shown.current) { shown.current = next; setOutside(next) } }
    const check = (): void => { clearTimeout(timer); timer = setTimeout(update, NOTE_SAVE_DELAY) }
    const offs = [draft.subscribe(check), draft.onEdit(check), filter.subscribe(check)]
    return () => { clearTimeout(timer); offs.forEach((off) => off()) }
  }, [draft, filter])
  const host = React.useRef<HTMLDivElement>(null)
  const decision = React.useRef<HTMLButtonElement>(null)
  React.useEffect(() => { if (state.refused) decision.current?.focus() }, [state.refused])
  const dismiss = React.useCallback(async (): Promise<void> => { if (await draft.settle()) close() }, [draft, close])
  React.useLayoutEffect(() => {
    const editor = api.ui.createMarkdownEditor(host.current!, {
      initialValue: draft.body(),
      context: { sourcePath: draft.path() },
      onChange: draft.edit,
      onSave: () => { void draft.flush() },
      onCancel: () => { void dismiss() },
      autoFocus: true,
    })
    return () => { editor.destroy(); void draft.flush() }
  }, [draft, dismiss, state.revision])
  return (
    <div className="base-popover base-note-popover">
      <div className="base-note-header">
        <input
          className="base-note-title"
          aria-label={text('noteTitle')}
          aria-invalid={state.titleError ? true : undefined}
          value={state.title}
          spellCheck={false}
          onChange={(event) => draft.type(event.target.value)}
          onBlur={() => { void draft.commitTitle() }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') { event.preventDefault(); void draft.commitTitle() }
            if (event.key === 'Escape') draft.revertTitle()
          }}
        />
        <button type="button" className="base-menu-item base-note-open" onClick={() => {
          void (async () => { if (!(await draft.settle())) return; close(); await openInTab(draft.path()) })().catch(() => {})
        }}>
          <Icon name="file" size={14} />
          <span className="base-menu-item-label">{text('openInTab')}</span>
        </button>
      </div>
      {outside && <p className="base-note-notice" role="status">{text('noteFilteredOut')}</p>}
      {state.titleError && <p className="base-note-message" role="alert">{state.titleError}</p>}
      {state.error && (
        <div className="base-note-conflict" role="alert">
          <p className="base-note-message is-conflict">{state.error}</p>
          <div className="base-note-actions">
            <button ref={decision} type="button" className="base-note-action" onClick={() => { void draft.overwrite() }}>{text('noteOverwrite')}</button>
            <button type="button" className="base-note-action" onClick={() => { void draft.discard() }}>{text('noteDiscard')}</button>
          </div>
        </div>
      )}
      <div ref={host} className="base-note-editor" />
    </div>
  )
}

/** Show a just-created note in a popover over the base; false when there is nothing to anchor it to. */
export function openNotePopover(session: BaseSession, target: UiMenuTarget, note: CreatedNote, register: (dismiss: () => void) => () => void, filter?: NoteFilterCheck): boolean {
  if (('anchor' in target && !target.anchor.isConnected) || !session.isActive()) return false
  const draft = createNoteDraft(session, note)
  let shown = false
  let close: (() => void) | undefined
  const openInTab = async (path: string): Promise<void> => { if (session.isActive()) await session.api.workspace.openFile(path, undefined, { newTab: false }) }
  const release = register(() => { void draft.settle().then((allowed) => { if (allowed) close?.() }) })
  void session.api.ui.openPopover((context) => {
    shown = true
    close = context.close
    return <NewNotePopover draft={draft} close={context.close} openInTab={openInTab} filter={filter} />
  }, target, { width: 520, className: 'base-host-popover base-note-host', ariaLabel: text('newNoteDialog'), beforeDismiss: () => draft.settle() })
    .then(async () => { release(); await draft.flush(); if (!shown) await openInTab(draft.path()) }, async () => { release(); await openInTab(draft.path()) })
    .catch(() => {})
  return true
}
