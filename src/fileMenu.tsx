import type { UiMenuItem } from '@valley/plugin-sdk'
import { React, api, text } from './runtime'
import type { CellActions } from './cells'
import { menuIcon } from './icons'

/** Files the guarded text-document API can rename and move to the trash. */
const TEXT_FILE = /\.(md|markdown|txt|base|canvas|json|csv)$/i

const fileName = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
const message = (reason: unknown): string => (reason instanceof Error ? reason.message : String(reason))

function RenameFile({ path, close }: { path: string; close: () => void }) {
  const folder = path.slice(0, path.lastIndexOf('/') + 1)
  const name = fileName(path)
  const dot = name.lastIndexOf('.')
  const extension = dot > 0 ? name.slice(dot) : ''
  const stem = dot > 0 ? name.slice(0, dot) : name
  const [value, setValue] = React.useState(stem)
  const [error, setError] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const submit = async (): Promise<void> => {
    const next = value.trim()
    if (!next || next === stem) { close(); return }
    if (/[\\/]/.test(next) || next.startsWith('.')) { setError(text('renameInvalid')); return }
    setBusy(true)
    try {
      const read = await api.realm.readTextDocument(path)
      if (!read) throw new Error(text('fileMissing'))
      const result = await api.realm.renameTextDocumentGuarded(path, `${folder}${next}${extension}`, read.revisionToken)
      if (!result.ok) throw new Error(result.reason === 'occupied' ? text('renameOccupied') : text('fileChanged'))
      close()
    } catch (reason) {
      setError(message(reason))
      setBusy(false)
    }
  }
  return (
    <form className="base-menu base-rename-file" onSubmit={(event) => { event.preventDefault(); void submit() }}>
      <label className="base-option">
        <span className="base-option-label">{text('fileName')}</span>
        <input className="base-option-input" autoFocus value={value} disabled={busy} aria-invalid={error ? true : undefined} spellCheck={false}
          onFocus={(event) => event.currentTarget.select()} onChange={(event) => { setValue(event.target.value); setError('') }} />
      </label>
      {error && <div className="base-option-error" role="alert">{error}</div>}
    </form>
  )
}

function renameFile(path: string, anchor: HTMLElement): void {
  void api.ui.openPopover(({ close }) => <div className="base-popover"><RenameFile path={path} close={close} /></div>,
    anchor.isConnected ? { anchor, align: 'start', gap: 4 } : { x: 0, y: 0 }, { width: 260, className: 'base-host-popover', ariaLabel: text('renameFileTitle', { name: fileName(path) }) })
}

async function deleteFile(path: string): Promise<void> {
  const name = fileName(path)
  const choice = await api.ui.confirm({
    title: text('deleteFileTitle', { name }),
    message: text('deleteFileMessage', { name }),
    actions: [{ label: text('cancel'), value: 'cancel', variant: 'ghost' }, { label: text('deleteFile'), value: 'delete', variant: 'danger' }],
  })
  if (choice !== 'delete') return
  let failure = ''
  try {
    const read = await api.realm.readTextDocument(path)
    if (!read) failure = text('fileMissing')
    else {
      const result = await api.realm.trashTextDocumentGuarded(path, read.revisionToken)
      if (!result.ok) failure = text('fileChanged')
      else if (result.token) {
        const token = result.token
        api.undo.push({ label: text('deleteFileTitle', { name }), undo: async () => {
          const restored = await api.realm.restoreTrashed(token)
          return restored.ok ? { ok: true } : { ok: false, message: restored.message ?? text('fileChanged') }
        } })
      }
    }
  } catch (reason) { failure = message(reason) }
  if (failure) await api.ui.confirm({ title: text('deleteFileFailed', { name }), message: failure, actions: [{ label: text('create.close'), value: 'close' }] })
}

/** The actions a file offers wherever a base shows it: open it, rename it, copy its path, reveal it and move it to the trash. */
/** `edits` are view-specific changes to the file (a calendar's "Change date…"), shown before Rename. */
export function fileMenuItems(path: string, anchor: HTMLElement, openFile: CellActions['openFile'], edits: UiMenuItem[] = []): UiMenuItem[] {
  const editable = TEXT_FILE.test(path)
  return [
    { id: 'open', label: text('open'), icon: menuIcon('log-in'), onSelect: (context?: { newTab?: boolean }) => openFile(path, context?.newTab ? { metaKey: true, ctrlKey: true } : undefined) },
    { id: 'open-tab', label: text('openInNewTab'), icon: menuIcon('panels-top-left'), onSelect: () => void api.workspace.openFile(path, undefined, { newTab: true }) },
    { id: 'open-right', label: text('openToTheRight'), icon: menuIcon('columns-2'), onSelect: () => void api.workspace.openFile(path, undefined, { split: 'right' }) },
    { type: 'separator' },
    ...edits,
    ...(editable ? [{ id: 'rename', label: text('renameFile'), icon: menuIcon('pencil'), onSelect: () => renameFile(path, anchor) }] : []),
    { id: 'copy-path', label: text('copyPath'), icon: menuIcon('copy'), onSelect: () => void api.ui.writeClipboardText(path).catch(() => undefined) },
    { type: 'separator' },
    { id: 'open-default', label: text('openInDefaultApp'), icon: menuIcon('square-arrow-out-up-right'), onSelect: () => api.files.openWithDefaultApp(path) },
    { id: 'reveal-files', label: text('revealInFiles'), icon: menuIcon('folder-tree'), onSelect: () => api.workspace.revealInFiles(path) },
    { id: 'reveal-system', label: api.files.revealLabel(), icon: menuIcon('folder-open'), onSelect: () => api.files.revealInFinder(path) },
    ...(editable ? [{ type: 'separator' as const }, { id: 'delete', label: text('deleteFile'), icon: menuIcon('trash-2'), danger: true, onSelect: () => void deleteFile(path) }] : []),
  ]
}
