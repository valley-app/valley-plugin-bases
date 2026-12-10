import * as React from 'react'
import { describe, expect, it } from 'vitest'
import { render, waitFor } from '@testing-library/react'
import { createMockValleyApi } from '@valley/plugin-testkit'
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
