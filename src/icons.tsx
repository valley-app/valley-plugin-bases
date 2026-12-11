import { GLYPHS } from './glyphs'
import { React } from './runtime'

type Shape = [string, Record<string, string>]

// The glyphs Bases draws in its own UI, from the lucide set in `glyphs.ts`; any other name draws file-question.
const UI_GLYPHS = new Set([
  'table', 'layout-grid', 'list', 'map', 'square-kanban', 'chevron-left', 'chevrons-up-down', 'list-filter', 'arrow-up-down', 'search', 'plus',
  'info', 'text', 'binary', 'check-square', 'calendar', 'clock', 'tags', 'forward', 'file', 'folder', 'file-question', 'square-function',
  'chevron-right', 'chevron-up', 'chevron-down', 'trash-2', 'grip-vertical', 'code-xml', 'rotate-ccw', 'copy', 'file-down', 'eye-off', 'eye', 'x',
  'triangle-alert', 'arrow-down-wide-narrow', 'arrow-up-narrow-wide', 'eraser', 'group', 'pencil', 'settings', 'layers-2', 'files', 'link', 'image',
  'map-pin', 'calendar-range', 'minus', 'locate', 'arrow-right', 'external-link', 'square-pen', 'sigma', 'type', 'hash', 'file-text', 'ellipsis',
  'crosshair', 'moon', 'sun', 'log-in', 'panels-top-left', 'columns-2', 'square-arrow-out-up-right', 'folder-tree', 'folder-open', 'clipboard-copy',
  'arrow-down-az', 'arrow-down-za', 'shapes', 'wand-sparkles', 'ban', 'equal-approximately', 'arrow-down-to-line', 'arrow-up-to-line',
  'move-horizontal', 'align-center-vertical', 'activity', 'chart-spline', 'percent', 'arrow-left-to-line', 'arrow-right-to-line', 'square',
  'circle-dashed', 'circle-dot', 'fingerprint', 'chart-column',
])
const RENAMED: Record<string, string> = { 'check-square': 'square-check' }

function markupOf(name: string): string {
  const bare = name.replace(/^lucide-/, '')
  const key = UI_GLYPHS.has(bare) ? bare : 'file-question'
  return GLYPHS[RENAMED[key] ?? key]
}

const shapes = new Map<string, Shape[]>()
function shapeOf(markup: string): Shape[] {
  let shape = shapes.get(markup)
  if (!shape) {
    shape = [...markup.matchAll(/<(\w+)((?: [\w-]+="[^"]*")*)\/>/g)].map(([, tag, attrs]) => [tag, Object.fromEntries([...attrs.matchAll(/ ([\w-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value]))])
    shapes.set(markup, shape)
  }
  return shape
}

/** The glyph as a `data:image/svg+xml` URI, for icons the host draws (Properties tabs, footer details). */
export function iconDataUri(name: string): string {
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${markupOf(name)}</svg>`)}`
}

export function Icon({ name, size = 16, className }: { name: string; size?: number; className?: string }) {
  const glyph = shapeOf(markupOf(name))
  return (
    <svg
      className={className ? `base-icon ${className}` : 'base-icon'}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {glyph.map(([tag, attrs], index) => React.createElement(tag, { key: index, ...attrs }))}
    </svg>
  )
}

/** The glyph of a host menu row (`UiMenuItem.icon`), drawn at the host's own menu glyph size. */
export const menuIcon = (name: string) => <Icon name={name} size={14} />
