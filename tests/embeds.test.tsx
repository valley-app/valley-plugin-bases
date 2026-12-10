import * as React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMockValleyApi } from '@valley/plugin-testkit'
import { createRoot } from 'react-dom/client'
import BaseEditor, { embedSize } from '../src/BaseEditor'
import { register } from '../src/index'

const SOURCE = 'views:\n  - type: table\n    name: Table\n    order: [file.name]\n  - type: calendar\n    name: Schedule\n    startDate: note.start\n'

function mount(props: Partial<React.ComponentProps<typeof BaseEditor>>) {
  const mock = createMockValleyApi({ manifest: { id: 'bases' }, files: { 'Plan.base': SOURCE, 'Note.md': '![[Plan.base|400]]\n' }, indexEntries: [{ relPath: 'A.md', title: 'A', kind: 'note' as const, mtimeMs: 1, frontmatter: { start: '2026-12-10' } }] })
  register(mock.api)
  const result = render(<BaseEditor relPath="Plan.base" {...props} />)
  return { ...result, surface: () => result.container.querySelector<HTMLElement>('.base-surface')! }
}

describe('embed size', () => {
  it('reads a height or a width and height token and clamps them', () => {
    expect(embedSize(['400'])).toEqual({ height: 400 })
    expect(embedSize(['600x300'])).toEqual({ width: 600, height: 300 })
    expect(embedSize(['Alias', ' 250 '])).toEqual({ height: 250 })
    expect(embedSize(['5'])).toEqual({ height: 120 })
    expect(embedSize(['99999x99999'])).toEqual({ width: 4000, height: 4000 })
    expect(embedSize(['wide', '12px'])).toBeNull()
    expect(embedSize(undefined)).toBeNull()
  })

  it('sizes an embedded base from its embed options and leaves full tabs and plain embeds alone', async () => {
    const sized = mount({ thisPath: 'Note.md', embedded: true, embedOptions: ['400'] })
    await waitFor(() => expect(sized.surface().classList.contains('has-embed-size')).toBe(true))
    expect(sized.surface().style.height).toBe('400px')
    expect(sized.surface().style.maxHeight).toBe('400px')
    sized.unmount()
    const wide = mount({ thisPath: 'Note.md', embedded: true, embedOptions: ['600x300'] })
    await waitFor(() => expect(wide.surface().style.width).toBe('600px'))
    expect(wide.surface().style.height).toBe('300px')
    expect(wide.surface().style.maxWidth).toBe('100%')
    wide.unmount()
    const plain = mount({ thisPath: 'Note.md', embedded: true })
    await waitFor(() => expect(plain.surface().classList.contains('is-embedded')).toBe(true))
    expect(plain.surface().getAttribute('style')).toBeNull()
    plain.unmount()
    const tab = mount({ embedOptions: ['400'] })
    await waitFor(() => expect(tab.surface()).toBeTruthy())
    expect(tab.surface().classList.contains('is-embedded')).toBe(false)
    expect(tab.surface().getAttribute('style')).toBeNull()
  })

  it('lets a sized calendar embed fill the requested height', async () => {
    const { container, surface } = mount({ thisPath: 'Note.md', embedded: true, viewName: 'Schedule', embedOptions: ['720'] })
    await waitFor(() => expect(container.querySelector('.base-calendar-view.is-embedded')).toBeTruthy())
    expect(surface().classList.contains('has-embed-size')).toBe(true)
    expect(surface().style.height).toBe('720px')
  })
})

describe('embed of a missing view', () => {
  const popovers: (() => void)[] = []
  afterEach(async () => { await act(async () => { popovers.splice(0).forEach((close) => close()); cleanup() }); vi.restoreAllMocks() })
  function english(props: Partial<React.ComponentProps<typeof BaseEditor>>, source = SOURCE) {
    const mock = createMockValleyApi({ manifest: { id: 'bases' }, files: { 'Plan.base': source, 'Note.md': '![[Plan.base#No such view]]\n', 'Block.md': `\`\`\`base\n${source}\`\`\`\n` }, indexEntries: [{ relPath: 'A.md', title: 'A', kind: 'note' as const, mtimeMs: 1, frontmatter: { start: '2026-12-10' } }] })
    vi.spyOn(mock.api.ui, 'registerCatalogs').mockImplementation((catalogs) => {
      vi.spyOn(mock.api.ui, 't').mockImplementation((key, params) => (catalogs.en[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String((params as Record<string, unknown> | undefined)?.[name] ?? '')))
      return () => {}
    })
    vi.spyOn(mock.api.ui, 'language').mockReturnValue('en')
    vi.spyOn(mock.api.ui, 'openPopover').mockImplementation((content) => new Promise((resolve) => {
      const element = document.body.appendChild(document.createElement('div'))
      const root = createRoot(element)
      const close = (): void => { queueMicrotask(() => { root.unmount(); element.remove() }); resolve() }
      popovers.push(close)
      root.render(<div role="dialog">{content({ close })}</div>)
    }))
    register(mock.api)
    return { mock, ...render(<BaseEditor relPath="Plan.base" {...props} />) }
  }
  const notice = 'View "No such view" not found. Showing "Table" instead.'

  it('names the missing view and shows the first view', async () => {
    const { container } = english({ thisPath: 'Note.md', embedded: true, viewName: 'No such view' })
    expect(await screen.findByRole('status')).toHaveTextContent(notice)
    expect(container.querySelector('.base-toolbar-views')).toHaveAccessibleName('Table')
  })

  it('drops the notice once another view is picked', async () => {
    const { container } = english({ thisPath: 'Note.md', embedded: true, viewName: 'No such view' })
    await screen.findByText(notice)
    fireEvent.click(container.querySelector('.base-toolbar-views')!)
    fireEvent.click(await screen.findByRole('button', { name: /Schedule/ }))
    await waitFor(() => expect(container.querySelector('.base-toolbar-views')).toHaveAccessibleName('Schedule'))
    expect(screen.queryByText(notice)).toBeNull()
  })

  it('says nothing for a view that exists or when no view is named', async () => {
    const named = english({ thisPath: 'Note.md', embedded: true, viewName: 'Schedule' })
    await waitFor(() => expect(named.container.querySelector('.base-toolbar-views')).toHaveAccessibleName('Schedule'))
    expect(screen.queryByText(/not found/)).toBeNull()
    named.unmount()
    const tab = english({})
    await waitFor(() => expect(tab.container.querySelector('.base-toolbar-views')).toHaveAccessibleName('Table'))
    expect(screen.queryByText(/not found/)).toBeNull()
    tab.unmount()
    const block = english({ editableSource: true, relPath: 'Block.md', thisPath: 'Block.md', source: SOURCE })
    await waitFor(() => expect(block.container.querySelector('.base-toolbar-views')).toHaveAccessibleName('Table'))
    expect(screen.queryByText(/not found/)).toBeNull()
  })

  it('names the implicit view of a base without views', async () => {
    english({ thisPath: 'Note.md', embedded: true, viewName: 'No such view' }, 'filters: file.name != ""\n')
    expect(await screen.findByRole('status')).toHaveTextContent('View "No such view" not found. Showing "View" instead.')
  })
})
