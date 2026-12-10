import * as React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMockValleyApi } from '@valley/plugin-testkit'
import type { IndexEntry } from '@valley/plugin-sdk/types'
import BaseEditor from '../src/BaseEditor'
import { register } from '../src/index'
import * as documentModule from '../src/engine/document'
import { evaluateBase } from '../src/engine/document'

const note = (index: number): IndexEntry => ({
  relPath: `Notes/N${index}.md`, title: `N${index}`, kind: 'note', aliases: [], mtimeMs: index, ctimeMs: index, size: 1,
  frontmatter: { status: ['Todo', 'Doing', 'Done'][index % 3], price: (index * 7) % 1000 }, links: [], linkPaths: [], embedPaths: [], tags: [],
}) as IndexEntry

const SOURCE = [
  'formulas:',
  '  double: price * 2',
  'views:',
  '  - type: table',
  '    name: Cheap',
  '    filters: price < 100',
  '    order: [file.name, price]',
  '    summaries:',
  '      price: Sum',
  '  - type: table',
  '    name: Grouped',
  '    groupBy:',
  '      property: status',
  '      direction: ASC',
  '    order: [file.name, formula.double]',
  '',
].join('\n')

describe('evaluating one view', () => {
  const entries = Array.from({ length: 300 }, (_, index) => note(index))

  it('evaluates only the chosen view and returns the others as named, typed placeholders', () => {
    const full = evaluateBase(SOURCE, 'Plan.base', entries)
    const second = evaluateBase(SOURCE, 'Plan.base', entries, undefined, { view: 1 })
    expect(second.views.map((view) => [view.name, view.type, Boolean(view.deferred)])).toEqual([['Cheap', 'table', true], ['Grouped', 'table', false]])
    expect(second.views[0].rows).toEqual([])
    expect(second.views[0].summaries).toBeUndefined()
    expect(second.views[1]).toEqual(full.views[1])
    const first = evaluateBase(SOURCE, 'Plan.base', entries, undefined, { view: 0 })
    expect(first.views[0]).toEqual(full.views[0])
    expect(first.views[0].summaries?.['note.price'].value).toEqual(full.views[0].summaries?.['note.price'].value)
  })

  it('clamps an out-of-range view index and evaluates every view without the option', () => {
    expect(evaluateBase(SOURCE, 'Plan.base', entries, undefined, { view: 9 }).views.map((view) => Boolean(view.deferred))).toEqual([true, false])
    expect(evaluateBase(SOURCE, 'Plan.base', entries, undefined, { view: -3 }).views.map((view) => Boolean(view.deferred))).toEqual([false, true])
    expect(evaluateBase(SOURCE, 'Plan.base', entries).views.every((view) => !view.deferred)).toBe(true)
    expect(evaluateBase('views: []\n', 'Plan.base', entries, undefined, { view: 0 }).views.map((view) => [view.name, Boolean(view.deferred), view.rows.length])).toEqual([['Table', false, 300]])
  })
})

describe('mounted bases evaluate the shown view only', () => {
  const mount = (element: React.ReactElement) => {
    const entries = Array.from({ length: 30 }, (_, index) => note(index))
    const mock = createMockValleyApi({ manifest: { id: 'bases' }, files: { 'Plan.base': SOURCE, 'Note.md': '![[Plan.base#Grouped]]\n' }, indexEntries: entries })
    vi.spyOn(mock.api.ui, 'openPopover').mockImplementation((content, _target, options) => new Promise((resolve) => {
      const panel = render(<div role="dialog" aria-label={options?.ariaLabel}>{content({ close })}</div>)
      function close() { queueMicrotask(() => panel.unmount()); resolve() }
    }))
    register(mock.api)
    const spy = vi.spyOn(documentModule, 'evaluateBase')
    return { spy, ...render(element) }
  }

  it('evaluates a named embed view from its first render', async () => {
    const { spy, container } = mount(<BaseEditor relPath="Plan.base" thisPath="Note.md" viewName="Grouped" />)
    await waitFor(() => expect(container.querySelector('.base-table-group')).toBeTruthy())
    expect(spy.mock.calls.length).toBeGreaterThan(0)
    const loaded = spy.mock.calls.filter((call) => call[0] === SOURCE)
    expect(loaded.length).toBeGreaterThan(0)
    expect(loaded.map((call) => call[4]?.view)).toEqual(loaded.map(() => 1))
    spy.mockRestore()
  })

  it('evaluates the newly chosen view after switching views', async () => {
    const { spy } = mount(<BaseEditor relPath="Plan.base" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Cheap' }))
    fireEvent.click(await screen.findByText('Grouped'))
    await waitFor(() => expect(spy.mock.calls.at(-1)?.[4]?.view).toBe(1))
    expect(spy.mock.calls.some((call) => call[4]?.view === 0)).toBe(true)
    spy.mockRestore()
  })
})
