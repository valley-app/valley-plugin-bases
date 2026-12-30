import { DEFAULT_VIEW_NAME } from './engine/document'
import type { MountedPluginView, PluginViewCommandContext } from '@valley/plugin-sdk'
import { React, currentSession, text, type BaseSession } from './runtime'
import type { BaseController } from './controller'
import type { BaseRow } from './engine/types'
import { matchesSchema } from './jsonSchema'

export interface BaseViewAction {
  effect: 'read' | 'write' | 'execute'
  schema: Record<string, unknown>
  state?: unknown
  /** State the revision follows but an inspection does not tell: it names notes the caller did not name. */
  unseen?: unknown
  allowError?: boolean
  /** The note the action reads or changes. Its command names that file in `note`, so Guards see it; another one is refused. */
  note?(value: any): string
  run(value: any, invocation: { person: boolean; validateBeforeEffect(): Promise<void> }): unknown | Promise<unknown>
}
/** The command that runs an action. */
const commandOf = ({ effect, note }: BaseViewAction): string => effect === 'read' ? 'view-read' : effect === 'execute' ? 'view-execute' : note ? 'view-note-action' : 'view-action'
type Owner = { mounted: MountedPluginView; controller: BaseController; actions: Map<symbol, Record<string, BaseViewAction>>; revision: string; signature: string; rows?: string; busy: boolean; listeners: Set<() => void> }
const owners = new WeakMap<BaseSession, Map<string, Owner>>()
const revision = (): string => `base-view:${crypto.randomUUID()}`
const notApplied = (message: string): Error => Object.assign(new Error(message), { code: 'REVISION_CONFLICT', outcome: 'not-applied' })
function state(session: BaseSession): Map<string, Owner> { let value = owners.get(session); if (!value) { value = new Map(); owners.set(session, value) }; return value }
function digest(texts: Iterable<string>): string {
  let low = 0x811c9dc5, high = 0x01000193
  for (const text of texts) for (let index = 0; index < text.length; index++) { const code = text.charCodeAt(index); low = Math.imul(low ^ code, 0x01000193); high = Math.imul(high ^ code, 0x5bd1e995) }
  return `${(low >>> 0).toString(36)}:${(high >>> 0).toString(36)}`
}
const rowSignatures = new WeakMap<readonly BaseRow[], string>()
/** A short digest of what the rows show, worked out once per evaluated rows array instead of at every render. */
function rowSignature(rows: readonly BaseRow[]): string {
  let known = rowSignatures.get(rows)
  if (known === undefined) rowSignatures.set(rows, known = `${rows.length}:${digest(function* () { for (const row of rows) yield JSON.stringify([row.id, row.hasFrontmatter, row.widgets]) }())}`)
  return known
}
const places = new WeakMap<object, number>()
let lastPlace = 0
/** A short name of an open base as it is now: its file, the very place it is open in, its text with unsaved changes and the shown view. */
export function baseRevision(controller: BaseController): string {
  let place = places.get(controller.live)
  if (place === undefined) places.set(controller.live, place = ++lastPlace)
  return `base:${controller.relPath.slice(-1024)}:${place}:${controller.snapshot?.revision ?? 0}:${digest([controller.snapshot?.content ?? ''])}:${controller.index}`
}
function signature(controller: BaseController): string { return JSON.stringify([controller.snapshot?.revision, controller.snapshot?.content, controller.snapshot?.error, controller.index, controller.search, controller.searchOpen, controller.error, controller.viewDraftRevision, controller.readonly, controller.view?.columns.map(column => [column.key, column.kind, column.widget])]) }
const targetKey = (target: MountedPluginView): string => JSON.stringify([target.mountId, target.generation, target.area, target.paneId, target.tabId, target.filePath, target.pluginId])
/**
 * Renews the revision when the observed state changed. What the rows show is compared only when an action observes the
 * mount (`observe`), against what the previous observation saw: a render of a large base never reads every row for it.
 */
function refresh(owner: Owner, observe = false): void {
  const next = JSON.stringify([signature(owner.controller), ...[...owner.actions.values()].map(actions => Object.entries(actions).map(([id, action]) => [id, action.state, action.unseen]))])
  let changed = owner.signature !== next
  owner.signature = next
  if (observe) {
    const rows = rowSignature(owner.controller.rows)
    if (owner.rows !== undefined && owner.rows !== rows) changed = true
    owner.rows = rows
  }
  if (changed) owner.revision = revision()
}
function find(session: BaseSession, target: MountedPluginView, allowError = false): Owner {
  session.assertActive()
  const owner = state(session).get(target.mountId)
  if (!owner || targetKey(owner.mounted) !== targetKey(target)) throw notApplied('The exact Base mount was replaced or closed. Inspect tab:snapshot or viewer:inspect again.')
  owner.controller.assertViewCurrent(allowError)
  refresh(owner, true)
  return owner
}
function describe(owner: Owner) {
  refresh(owner, true)
  const actions = Object.assign({}, ...owner.actions.values()) as Record<string, BaseViewAction>
  const result = { target: owner.mounted, revision: owner.revision, contentRevision: owner.controller.snapshot?.revision ?? null, view: owner.controller.index, search: owner.controller.search, source: (owner.controller.snapshot?.content ?? '').slice(0, 32768), sourceTruncated: (owner.controller.snapshot?.content.length ?? 0) > 32768, error: owner.controller.snapshot?.error || owner.controller.error || null, actions: Object.entries(actions).map(([id, action]) => ({ id, command: commandOf(action), effect: action.effect, schema: action.schema, state: action.state ?? null })) }
  if (result.actions.length > 1024 || new TextEncoder().encode(JSON.stringify(result)).byteLength > 262144) throw notApplied('Inspect a smaller Base configuration; complete action descriptions exceed the response limit.')
  return result
}
export function useBaseViewActions(controller: BaseController, actions: Record<string, BaseViewAction>, primary = false): void {
  const session = React.useMemo(currentSession, [])
  const mounted = controller.mountedView
  const token = React.useMemo(() => Symbol(), [])
  const latest = React.useRef({ controller, actions })
  latest.current = { controller, actions }
  React.useLayoutEffect(() => {
    if (!mounted) return
    const map = state(session)
    let owner = map.get(mounted.mountId)
    if (!owner || targetKey(owner.mounted) !== targetKey(mounted)) {
      owner = { mounted, controller: latest.current.controller, actions: new Map(), revision: revision(), signature: signature(latest.current.controller), busy: false, listeners: new Set() }
      map.set(mounted.mountId, owner)
    }
    const captured = owner
    captured.actions.set(token, latest.current.actions)
    captured.revision = revision()
    return () => { captured.actions.delete(token); captured.revision = revision(); if (!captured.actions.size && map.get(mounted.mountId) === captured) map.delete(mounted.mountId) }
  }, [session, mounted?.mountId, mounted?.generation, token])
  React.useLayoutEffect(() => {
    if (!mounted) return
    const owner = state(session).get(mounted.mountId)
    if (owner?.actions.has(token)) {
      const previous = owner.actions.get(token)!
      if (JSON.stringify(Object.entries(previous).map(([id, action]) => [id, action.schema, action.effect])) !== JSON.stringify(Object.entries(actions).map(([id, action]) => [id, action.schema, action.effect]))) owner.revision = revision()
      const changed = primary && owner.controller !== controller
      if (primary) owner.controller = controller
      owner.actions.set(token, actions)
      refresh(owner)
      if (changed) owner.listeners.forEach(listener => listener())
    }
  })
}
export function useLiveBaseController(seed: BaseController): BaseController {
  const session = React.useMemo(currentSession, [])
  const mountId = seed.mountedView?.mountId
  const live = seed.live
  return React.useSyncExternalStore(React.useCallback(listener => {
    const listeners = mountId ? state(session).get(mountId)?.listeners : live.listeners
    listeners?.add(listener)
    return () => { listeners?.delete(listener) }
  }, [session, mountId, live]), () => (mountId ? state(session).get(mountId)?.controller : live.controller as BaseController | null) ?? seed)
}
interface ActionInput { target: MountedPluginView; expectedRevision: string; action: string; note?: string; value: unknown }

export const viewInspectCommand = ({ target }: { target: MountedPluginView }) => describe(find(currentSession(), target, true))
/** What an approval is tied to: a short name of the mounted base as it is now. Valley refuses a revision above 8 KB, and what an inspection says is longer. */
export const viewActionRevision = ({ target }: ActionInput): string => find(currentSession(), target, true).revision
export const viewActionPreview = (input: ActionInput): ActionInput => input
/** `view-read`, `view-action`, `view-note-action` and `view-execute`: one action of an exact mounted base, run by the command that fits it. */
export async function viewActionCommand(input: ActionInput, context: PluginViewCommandContext) {
  if (new TextEncoder().encode(JSON.stringify(input)).byteLength > 131072) throw notApplied('Base actions are limited to 128 KiB.')
  const session = currentSession(), owner = find(session, input.target, true), action = Object.assign({}, ...owner.actions.values())[input.action] as BaseViewAction | undefined
  if (context.cancellation?.aborted || find(session, input.target, !!action?.allowError).revision !== input.expectedRevision || owner.busy) throw notApplied('The Base action target, revision or cancellation changed.')
  if (!action) throw notApplied(`Base action ${input.action} is absent in this surface.`)
  if (commandOf(action) !== context.commandId) throw notApplied(`Base action ${input.action} is run by ${commandOf(action)}.`)
  if (!matchesSchema(action.schema, input.value)) throw notApplied('The Base action value does not match its strict schema.')
  const note = action.note?.(input.value)
  if (note !== input.note) throw notApplied(note === undefined ? `Base action ${input.action} touches no note. Leave out note.` : `Name the note this action touches in note: ${note}`)
  owner.controller.assertAutonomousInput()
  describe(owner)
  owner.busy = true
  owner.revision = revision()
  const reservedRevision = owner.revision
  try {
    const result = await owner.controller.invokeViewAction(() => action.run(input.value, { person: context.caller === 'palette' || context.caller === 'hotkey', validateBeforeEffect: async () => {
      if (context.cancellation?.aborted || state(session).get(input.target.mountId) !== owner || find(session, input.target, !!action.allowError).revision !== reservedRevision) throw notApplied('The exact Base owner, observed state or cancellation changed before the effect.')
      owner.controller.assertViewCurrent(!!action.allowError)
      owner.controller.assertAutonomousInput()
    } }))
    session.assertActive()
    if (state(session).get(input.target.mountId) !== owner) throw new Error('Base owner replaced after dispatch.')
    const value = { status: 'acknowledged', state: describe(owner), ...(result === undefined ? {} : { result }) }
    if (new TextEncoder().encode(JSON.stringify(value)).byteLength > 262144) throw new Error('The action result exceeds its response limit.')
    return action.effect === 'write' ? { value, revert: null } : value
  } catch (cause) {
    if ((cause as { outcome?: string })?.outcome === 'not-applied') throw cause
    throw Object.assign(new Error('The Base action has no confirmed acknowledgement. Inspect its original execution and mounted state; do not replay.'), { code: 'EFFECT_UNVERIFIED', outcome: 'unknown', retryable: false, cause })
  } finally { owner.busy = false }
}

/** What a palette command can do with one rendered base: a standalone tab, an embed or a code block. */
export interface BaseSurface {
  controller(): BaseController
  root(): HTMLElement | null
  copyTable(): Promise<void>
  /** Opens the views menu at the toolbar; false when there is no toolbar to anchor it, so the caller cycles instead. */
  openViews(): boolean
  addView(): string
  addItem(): Promise<void>
}
/** `focusedAt`: pressed or focused inside, what a palette command goes by. `usedAt`: that, or its window got the keyboard, what the footer goes by. */
type SurfaceEntry = { surface: () => BaseSurface; focusedAt: number; usedAt: number }
const surfaces = new WeakMap<BaseSession, Set<SurfaceEntry>>()
let focusClock = 0

export function useBaseSurface(surface: BaseSurface): void {
  const session = React.useMemo(currentSession, [])
  const latest = React.useRef(surface)
  latest.current = surface
  React.useLayoutEffect(() => {
    let set = surfaces.get(session)
    if (!set) { set = new Set(); surfaces.set(session, set) }
    const entry: SurfaceEntry = { surface: () => latest.current, focusedAt: 0, usedAt: 0 }
    const known = set
    known.add(entry)
    const touch = (event: Event): void => { const root = latest.current.root(); if (root && (event.target as Node | null)?.nodeType !== undefined && root.contains(event.target as Node)) entry.focusedAt = entry.usedAt = ++focusClock }
    // Focus and pointer events of the view stay in its frame's document.
    const owner = latest.current.root()?.ownerDocument ?? document
    owner.addEventListener('focusin', touch, true)
    owner.addEventListener('pointerdown', touch, true)
    return () => { known.delete(entry); owner.removeEventListener('focusin', touch, true); owner.removeEventListener('pointerdown', touch, true) }
  }, [session])
}

/** When a rendered base was last used, later is larger; 0 when it never was. */
export const baseFocus = (session: BaseSession, controller: BaseController | undefined): number =>
  [...surfaces.get(session) ?? []].find(entry => entry.surface().controller() === controller)?.usedAt ?? 0

/** The window of a rendered base has the keyboard. */
export function baseUsed(session: BaseSession, controller: BaseController | undefined): void {
  for (const entry of surfaces.get(session) ?? []) if (entry.surface().controller() === controller) entry.usedAt = ++focusClock
}

/** The base a palette command acts on: the focused surface, else the active standalone base tab, else the most recently focused mounted surface. */
export function activeBaseSurface(session: BaseSession): BaseSurface | null {
  const entries = [...surfaces.get(session) ?? []].filter(entry => entry.surface().root()?.isConnected)
  const latest = (list: SurfaceEntry[]): BaseSurface | null => list.sort((a, b) => b.focusedAt - a.focusedAt)[0]?.surface() ?? null
  const inside = entries.find(entry => {
    const root = entry.surface().root()!, focused = root.ownerDocument.activeElement
    return focused && focused !== root.ownerDocument.body && root.contains(focused)
  })
  if (inside) return inside.surface()
  const path = session.api.getState().activePath
  const tab = entries.filter(entry => path && entry.surface().controller().mountedView?.filePath === path)
  return latest(tab) ?? latest(entries.filter(entry => entry.focusedAt > 0))
}

/** What "Insert new base" puts at the caret: a code block with one table, on lines of its own. */
export const NEW_BASE_BLOCK = `\n\`\`\`base\nviews:\n  - type: table\n    name: ${DEFAULT_VIEW_NAME}\n\`\`\`\n`

function active(): BaseSurface {
  const session = currentSession()
  session.assertActive()
  const surface = activeBaseSurface(session)
  if (!surface) throw new Error(text('command.noActiveBase'))
  return surface
}
function editable(): BaseSurface {
  const surface = active()
  if (surface.controller().readonly) throw new Error(text('command.readonlyBase'))
  return surface
}

/** The base a palette command would act on, as it is now; null when none is active. */
export function activeBaseRevision(): string | null {
  const controller = activeBaseSurface(currentSession())?.controller()
  return controller ? baseRevision(controller) : null
}
export async function copyTableCommand() { const surface = active(); await surface.copyTable(); return { rows: surface.controller().rows.length } }
export function changeViewCommand() {
  const surface = active()
  if (surface.openViews()) return { view: surface.controller().view?.name ?? '', menu: true }
  const controller = surface.controller(), next = (controller.index + 1) % Math.max(1, controller.doc.views.length)
  controller.setActive(next)
  return { view: controller.doc.views[next]?.name ?? '', menu: false }
}
export const addViewCommand = () => ({ value: { view: editable().addView() }, revert: null })
export async function addItemCommand() { await editable().addItem(); return { value: null, revert: null } }

export const insertBaseRevision = (): string | null => currentSession().api.getState().activePath ?? null
export async function insertBaseCommand() {
  const session = currentSession()
  session.assertActive()
  const result = await session.api.workspace.insertMarkdown(NEW_BASE_BLOCK)
  if (!result.inserted) throw new Error(result.message)
  return { value: { path: result.path }, revert: null }
}

export const noValue = { type: 'null' }
export const stringValue = { type: 'string', maxLength: 65536 }
export const numberValue = (minimum: number, maximum: number) => ({ type: 'number', minimum, maximum })
export const actionValue = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({ type: 'object', additionalProperties: false, required, properties })
