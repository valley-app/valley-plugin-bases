import { createMockValleyApi as createBaseMock, type MockValleyApi } from '@valley/plugin-testkit'
import type { MountedPluginView } from '@valley/plugin-sdk'
import * as bases from '../src/index'
import * as backend from '../src/backend'
import config from '../config.json'
import { commandContracts, commandOutput, written } from './commandContracts'
export * from '@valley/plugin-testkit'

type MockOptions = NonNullable<Parameters<typeof createBaseMock>[0]>
type Handler = (input: unknown, context?: unknown) => unknown

export const BASES_ID = 'valley.bases'
/** What makes a mock run the declared commands as Valley does. */
const DECLARED = { id: BASES_ID, apiVersion: 6, ui: written(config.ui) } as unknown as NonNullable<MockOptions['manifest']>
const PUBLISHED = config.ui.published.map((entry) => ({ ...entry, schema: written(entry.schema) })) as unknown as MockOptions['published']
const exported = bases as unknown as Record<string, Handler>
const handlers = new Set(commandContracts.map(({ command }) => command.run).filter(({ kind }) => kind === 'view').map(({ handler }) => handler!))

/** The exports of the interface, each command held to the result it declares. */
const checked = Object.fromEntries(Object.entries(exported).map(([name, value]) => [name, !handlers.has(name) ? value : async (input: unknown, context: { commandId: string }) => {
  const result = await value(input, context)
  const { command } = commandContracts.find((entry) => entry.command.id === context.commandId)!
  commandOutput(command.id, command.sideEffect === 'write' ? (result as { value: unknown }).value : result)
  return result
}]))

export function createMockValleyApi(options: MockOptions = {}): MockValleyApi {
  return createBaseMock({ declaredCommandModules: { ui: checked, backend: { ...backend } }, published: PUBLISHED, ...options, manifest: { ...DECLARED, ...options.manifest } })
}

/** One declared view command with its handlers, called as Valley calls them. The caller sees what a handler threw. */
export function declared(id: string) {
  const contract = commandContracts.find((entry) => entry.command.id === id)
  if (!contract || contract.command.run.kind !== 'view') throw new Error(`${id} has no view handler`)
  const { command, input } = contract, { revisionMethod, previewMethod } = command
  return {
    command,
    parse<T>(value: T): T {
      if (!input(value)) throw new Error(`Invalid ${id} input: ${JSON.stringify(input.errors)}`)
      return value
    },
    run: async (value: unknown, context: { cancellation?: AbortSignal; surfaceId?: string } = {}): Promise<any> => checked[command.run.handler!](value, { caller: 'agent', dryRun: false, ...context, commandId: id } as never),
    revision: async (value?: unknown, context?: { surfaceId?: string }): Promise<unknown> => exported[revisionMethod!](value, context),
    preview: async (value: unknown): Promise<unknown> => exported[previewMethod!](value)
  }
}

export interface InspectedAction { id: string; command: string; effect: string; schema: Record<string, unknown>; state: any }
export interface InspectedView { revision: string; view: number; search: string; source: string; actions: InspectedAction[] }
/** What `view-inspect` answers for one mounted base, held to its declared result. */
export function inspectView(target: MountedPluginView): InspectedView {
  const value = exported.viewInspectCommand(declared('view-inspect').parse({ target }))
  commandOutput('view-inspect', value)
  return value as InspectedView
}
/** The note an action of a view touches, as a caller has to name it: the row of a cell, the path of a new note. */
const noteOf = (action: string, value: any): string | undefined =>
  action === 'cell-inspect' || action === 'cell-property-save' ? value.row : action === 'new-note' ? value.path : undefined
/** Runs one action of a mounted base through the command an inspection names for it. */
export async function runAction(target: MountedPluginView, action: string, value: unknown, expectedRevision = inspectView(target).revision, context?: { cancellation?: AbortSignal }): Promise<any> {
  const command = declared(inspectView(target).actions.find((entry) => entry.id === action)?.command ?? 'view-action'), note = noteOf(action, value)
  return command.run(command.parse({ target, expectedRevision, action, value, ...(note === undefined ? {} : { note }) }), context)
}

/** Changes a file as another program does: Valley lets a plugin write only against the bytes it read. */
export async function changeOutside(mock: MockValleyApi, path: string, content: string): Promise<void> {
  const file = await mock.api.realm.readFileBaseline(path)
  const written = await mock.api.realm.writeFileGuarded(path, content, file?.baseline ?? null)
  if (!written.ok) throw new Error(`${path} could not be changed`)
}

/** Runs once after the next read of a note, before a command's last check and its write. */
export function afterNextNoteRead(mock: MockValleyApi, effect: () => unknown): void {
  const { realm } = mock.api, read = realm.readTextDocument
  realm.readTextDocument = async (...args) => {
    realm.readTextDocument = read
    const file = await read(...args)
    await effect()
    return file
  }
}
