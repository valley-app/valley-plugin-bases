import { expect, it } from 'vitest'
import { matchesInteropSchema, validateInteropSchema, type InteropValueSchema } from '@valley/plugin-sdk/pluginSchema'
import config from '../config.json'
import { commandContracts, compile, declaredCommands, written } from './commandContracts'

const command = (id: string) => declaredCommands.find((entry) => entry.id === id)!
const accepts = (id: string, value: unknown) => compile(command(id).input!.schema)(value)

it('declares a typed input and output for every command that answers', () => {
  expect(declaredCommands.map(({ id, run }) => `${run.kind}:${id}`)).toEqual([
    'view:view-inspect', 'view:view-read', 'view:view-action', 'view:view-note-action', 'view:view-execute',
    'view:copy-table', 'view:change-view', 'view:add-view', 'view:insert-base', 'view:add-item', 'view:view-control', 'view:create',
    'backend:file.read', 'backend:file.create', 'backend:file.write', 'backend:file.patch'
  ])
  for (const { command, output } of commandContracts) expect(output({ unexpected: 'not an owner result' }), command.id).toBe(false)
})

it('ties every change to a revision, or to a file that must not exist yet', () => {
  for (const { id, sideEffect, revisionMethod, noRevision } of declaredCommands) if (sideEffect !== 'read') expect(revisionMethod ?? (noRevision === 'creates' && id === 'file.create'), id).toBeTruthy()
  expect(command('view-read').revisionMethod).toBe('viewActionRevision')
})

it('takes what the New Tab page, the file tree and a person\'s footer click hand over', () => {
  for (const value of [{}, { path: 'Grove' }, { folder: 'Grove' }]) expect(accepts('create', value), JSON.stringify(value)).toBe(true)
  expect(accepts('create', { path: 1 })).toBe(false)
  for (const value of [{ item: 'base-view', value: '1' }, { item: 'view', value: 'source' }]) expect(accepts('view-control', value), JSON.stringify(value)).toBe(true)
  for (const value of [{}, { item: 'results', value: '1' }, { item: 'view' }, { item: 'view', value: null }]) expect(accepts('view-control', value), JSON.stringify(value)).toBe(false)
  const [{ invoke, items }] = config.ui.footerDetails
  expect(invoke).toBe('view-control')
  for (const { id, kind } of items) expect(accepts('view-control', { item: id, value: '0' }), id).toBe(kind === 'select')
})

it('offers the two footer selects to `viewer:control`, through the command a click runs', () => {
  const [{ invokeAutomation, automation, items, values }] = config.ui.footerDetails
  expect(invokeAutomation).toBe('view-control')
  expect(command('view-control')).toMatchObject({ sideEffect: 'write', run: { kind: 'view', surface: true } })
  expect(values.kind).toBe('published')
  expect(Object.keys(automation.actions).sort()).toEqual(items.filter(({ kind }) => kind === 'select').map(({ id }) => id).sort())
  for (const [item, { type, maxLength }] of Object.entries(automation.actions)) {
    expect(type).toBe('string')
    expect(accepts('view-control', { item, value: 'x'.repeat(maxLength) }), item).toBe(true)
  }
})

it('restores a bookmark saved by an older version and one whose route names only the file', () => {
  const [bookmark] = config.ui.bookmarks, schema = written(bookmark.stateSchema) as unknown as InteropValueSchema, route = compile(config.ui.routes.base.state)
  expect(validateInteropSchema(schema)).toBe(true)
  for (const state of [{ path: 'Grove.base' }, { v: 1, path: 'Grove.base' }, { v: 1, path: 'Grove.base', viewName: 'Table', search: 'Fern', source: false }]) {
    expect(matchesInteropSchema(schema, state), JSON.stringify(state)).toBe(true)
    expect(route(state), JSON.stringify(state)).toBe(true)
  }
  expect(matchesInteropSchema(schema, { v: 1 })).toBe(false)
  for (const { id, schema } of config.ui.published) expect(validateInteropSchema(written(schema) as unknown as InteropValueSchema), id).toBe(true)
})
