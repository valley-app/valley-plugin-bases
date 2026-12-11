import * as React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMockValleyApi } from '@valley/plugin-testkit'
import BaseEditor from '../src/BaseEditor'
import { register } from '../src/index'
import { fileMenuItems } from '../src/fileMenu'
import { SUMMARY_ICONS, SUMMARY_NAMES } from '../src/summaries'
import { lastMenuItems, rowsWithoutIcons } from './menuIcons'

const NOTES: Record<string, Record<string, unknown>> = {
  'Fern.md': { price: 5, status: 'open', done: true, due: '2026-12-01' },
  'Moss.md': { price: 7, status: 'done', done: false, due: '2026-12-03' },
}

afterEach(() => { cleanup(); vi.restoreAllMocks() })

function mount(source: string, { editor = true } = {}) {
  const mock = createMockValleyApi({
    manifest: { id: 'bases' },
    files: { 'Items.base': source, ...Object.fromEntries(Object.entries(NOTES).map(([path, values]) => [path, `---\n${Object.entries(values).map(([key, value]) => `${key}: ${value}`).join('\n')}\n---\n`])) },
    indexEntries: Object.entries(NOTES).map(([relPath, frontmatter], index) => ({ relPath, title: relPath.replace(/\.md$/, ''), kind: 'note' as const, mtimeMs: 1000 + index, frontmatter })),
  })
  vi.spyOn(mock.api.ui, 'registerCatalogs').mockImplementation((catalogs) => {
    vi.spyOn(mock.api.ui, 't').mockImplementation((key, params) => (catalogs.en[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String((params as Record<string, unknown> | undefined)?.[name] ?? '')))
    return () => {}
  })
  vi.spyOn(mock.api.ui, 'openPopover').mockImplementation((content, _target, options) => new Promise((resolve) => {
    const panel = render(<div role="dialog" aria-label={options?.ariaLabel}>{content({ close })}</div>)
    function close() { queueMicrotask(() => panel.unmount()); resolve() }
  }))
  const menu = vi.spyOn(mock.api.ui, 'openMenu').mockResolvedValue(null)
  register(mock.api)
  return { mock, menu, ...(editor ? render(<BaseEditor relPath="Items.base" />) : { container: document.body }) }
}

describe('Menu glyphs', () => {
  it('gives every file action a glyph, for text files and for files the guarded API cannot rename', () => {
    mount('views:\n  - type: table\n    name: T\n', { editor: false })
    const anchor = document.createElement('div')
    const note = fileMenuItems('Fern.md', anchor, () => {})
    expect(note.filter((item) => item.type !== 'separator').map((item) => item.id)).toEqual(['open', 'open-tab', 'open-right', 'rename', 'copy-path', 'open-default', 'reveal-files', 'reveal-system', 'delete'])
    expect(rowsWithoutIcons(note)).toEqual([])
    const picture = fileMenuItems('Photo.png', anchor, () => {})
    expect(picture.some((item) => item.id === 'rename' || item.id === 'delete')).toBe(false)
    expect(rowsWithoutIcons(picture)).toEqual([])
  })

  it('names a glyph for every built-in summary', () => {
    expect(Object.keys(SUMMARY_ICONS).sort()).toEqual(Object.keys(SUMMARY_NAMES).sort())
  })

  it('draws glyphs in the summary menu, also for a summary formula of the base and a summary named like an object key', async () => {
    const { container, menu } = mount('summaries:\n  Doubled: values.sum() * 2\n  toString: values.length\nviews:\n  - type: table\n    name: T\n    order: [file.name, price, done]\n')
    await waitFor(() => expect(container.querySelector('.base-row')).toBeTruthy())
    const footer = container.querySelector('.base-table-footer') as HTMLElement
    fireEvent.click(footer.querySelectorAll<HTMLButtonElement>('.base-summary-cell')[1])
    await waitFor(() => expect(menu).toHaveBeenCalled())
    const items = lastMenuItems(menu)
    expect(items.map((item) => item.id)).toEqual(expect.arrayContaining(['none', 'summary:Sum', 'summary:Average', 'summary:Doubled', 'summary:toString']))
    expect(items.every((item) => item.type === 'checkbox')).toBe(true)
    expect(rowsWithoutIcons(items)).toEqual([])
    fireEvent.click(footer.querySelectorAll<HTMLButtonElement>('.base-summary-cell')[2])
    await waitFor(() => expect(menu).toHaveBeenCalledTimes(2))
    expect(lastMenuItems(menu).map((item) => item.id)).toEqual(expect.arrayContaining(['summary:Checked', 'summary:Unchecked']))
    expect(rowsWithoutIcons(lastMenuItems(menu))).toEqual([])
  })

  it.each(['cards', 'list'])('draws glyphs in the %s item menu', async (type) => {
    const { container, menu } = mount(`views:\n  - type: ${type}\n    name: T\n    order: [file.name, status]\n`)
    const item = await waitFor(() => { const found = container.querySelector<HTMLElement>(type === 'cards' ? '.base-card' : '.base-list-item'); expect(found).toBeTruthy(); return found! })
    fireEvent.contextMenu(item, { clientX: 20, clientY: 30 })
    await waitFor(() => expect(menu).toHaveBeenCalled())
    expect(lastMenuItems(menu).map((entry) => entry.id)).toEqual(['open', 'open-tab'])
    expect(rowsWithoutIcons(lastMenuItems(menu))).toEqual([])
  })

  it('shows property and direction glyphs in the sort pickers and keeps the tick slot for plain values', async () => {
    const { container, menu } = mount('views:\n  - type: table\n    name: T\n    order: [file.name, price]\n    sort:\n      - property: price\n        direction: ASC\n')
    await waitFor(() => expect(container.querySelector('.base-row')).toBeTruthy())
    fireEvent.click(within(container.querySelector('.base-toolbar') as HTMLElement).getByRole('button', { name: 'Sort' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Property' }))
    await waitFor(() => expect(menu).toHaveBeenCalledTimes(1))
    expect(lastMenuItems(menu).find((item) => item.label === 'price')?.checked).toBe(true)
    expect(rowsWithoutIcons(lastMenuItems(menu))).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Direction' }))
    await waitFor(() => expect(menu).toHaveBeenCalledTimes(2))
    expect(lastMenuItems(menu).map((item) => item.id)).toEqual(['ASC', 'DESC'])
    expect(rowsWithoutIcons(lastMenuItems(menu))).toEqual([])
  })
})
