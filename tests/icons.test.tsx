import * as React from 'react'
import { createHash } from 'node:crypto'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { createMockValleyApi } from '@valley/plugin-testkit'
import { initRuntime } from '../src/runtime'
import { Icon, iconDataUri } from '../src/icons'

beforeAll(() => { initRuntime(createMockValleyApi({ manifest: { id: 'bases' } }).api) })
afterEach(cleanup)

/** Every glyph Bases draws in its own UI; other names fall back to file-question. */
const UI_GLYPHS = 'table layout-grid list map square-kanban chevron-left chevrons-up-down list-filter arrow-up-down search plus info text binary check-square calendar clock tags forward file folder file-question square-function chevron-right chevron-up chevron-down trash-2 grip-vertical code-xml rotate-ccw copy file-down eye-off eye x triangle-alert arrow-down-wide-narrow arrow-up-narrow-wide eraser group pencil settings layers-2 files link image map-pin calendar-range minus locate arrow-right external-link square-pen sigma type hash file-text ellipsis crosshair moon sun log-in panels-top-left columns-2 square-arrow-out-up-right folder-tree folder-open clipboard-copy arrow-down-az arrow-down-za shapes wand-sparkles ban equal-approximately arrow-down-to-line arrow-up-to-line move-horizontal align-center-vertical activity chart-spline percent arrow-left-to-line arrow-right-to-line square circle-dashed circle-dot fingerprint chart-column '.trim().split(' ')

const markup = (name: string, size?: number): string => render(<Icon name={name} size={size} className={size ? 'x' : undefined} />).container.innerHTML
const digest = (parts: string[]): string => createHash('sha256').update(parts.join('\n')).digest('hex')

describe('Bases UI glyphs', () => {
  it('draws every UI glyph with the same markup and data URI as release 2.1.2', () => {
    expect(UI_GLYPHS).toHaveLength(88)
    expect(digest(UI_GLYPHS.map((name) => markup(name)))).toBe('6d21b8dca2778c428ce23304f525d693ee601687e140e142d41e8660f9471052')
    expect(digest(UI_GLYPHS.map((name) => markup(`lucide-${name}`, 14)))).toBe('b2b4bc9edb1e3dbe096ee6921f612686998df99ce0f4f099323dec132f11ea4b')
    expect(digest(UI_GLYPHS.map(iconDataUri))).toBe('c87aab8bddf2d14a830884714f96157a7719cfed03ed70e1847e1ae45d93bdee')
  })

  it('falls back to file-question for names outside the UI set, map marker glyphs included', () => {
    const fallback = markup('file-question')
    for (const name of ['rocket', 'square-check', 'arrow-down-01', 'no-such-glyph', '']) {
      expect(markup(name)).toBe(fallback)
      expect(iconDataUri(name)).toBe(iconDataUri('file-question'))
    }
  })
})
