import { React } from './runtime'

/** Views with more rows than this render only the rows near the visible area. */
export const VIRTUAL_THRESHOLD = 200
/** Tables with more cells than this (rows times columns) window their rows too, so wide tables stay light. */
export const VIRTUAL_CELL_BUDGET = 6000
const OVERSCAN = 400
const INITIAL = 1200

export interface VirtualItem { key: string; size: number }
export type VirtualSlot = { index: number } | { gap: number; key: string }

export interface VirtualRows {
  enabled: boolean
  anchorRef: React.RefObject<HTMLElement>
  slots: VirtualSlot[]
}

/** Smallest index whose item ends below y. */
function firstEndingAfter(offsets: Float64Array, y: number): number {
  let low = 0, high = offsets.length - 1
  while (low < high) { const mid = (low + high) >> 1; if (offsets[mid + 1] > y) high = mid; else low = mid + 1 }
  return low
}

/** Smallest index whose item starts at or below y. */
function firstStartingFrom(offsets: Float64Array, y: number): number {
  let low = 0, high = offsets.length - 1
  while (low < high) { const mid = (low + high) >> 1; if (offsets[mid] >= y) high = mid; else low = mid + 1 }
  return low
}

/** Ancestors that clip their content: the view's own scroller, an embed body, the note that scrolls a code block. */
function clippersOf(anchor: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = []
  const view = anchor.ownerDocument.defaultView ?? window
  for (let element = anchor.parentElement; element && element !== anchor.ownerDocument.documentElement; element = element.parentElement) {
    const style = view.getComputedStyle(element)
    const overflow = style.overflowY || style.overflow
    if (overflow && overflow !== 'visible') out.push(element)
  }
  return out
}

/**
 * Windows a long list of fixed or measured items inside whatever scrolls it.
 * Offsets come from estimated sizes, corrected by measuring rendered `[data-virtual-index]` elements;
 * `pinned` indices (the focused or edited row) stay mounted wherever they are.
 */
export function useVirtualRows(rootRef: React.RefObject<HTMLElement>, items: VirtualItem[], enabled: boolean, pinned: Array<number | undefined> = []): VirtualRows {
  const anchorRef = React.useRef<HTMLElement>(null)
  const measured = React.useRef(new Map<string, number>())
  const clippers = React.useRef<HTMLElement[] | null>(null)
  const [version, remeasured] = React.useReducer((value: number) => value + 1, 0)
  const offsets = React.useMemo(() => {
    const out = new Float64Array(items.length + 1)
    for (let index = 0; index < items.length; index++) out[index + 1] = out[index] + (measured.current.get(items[index].key) ?? items[index].size)
    return out
  }, [items, version])
  const latest = React.useRef(offsets)
  latest.current = offsets
  const [range, setRange] = React.useState<[number, number]>(() => [0, firstStartingFrom(offsets, INITIAL)])

  const update = React.useCallback(() => {
    const anchor = anchorRef.current, current = latest.current
    let top = 0, bottom = INITIAL
    if (anchor?.isConnected) {
      clippers.current ??= clippersOf(anchor)
      let clipTop = 0, clipBottom = (anchor.ownerDocument.defaultView ?? window).innerHeight
      for (const element of clippers.current) {
        const start = element.getBoundingClientRect().top + element.clientTop
        clipTop = Math.max(clipTop, start)
        clipBottom = Math.min(clipBottom, start + element.clientHeight)
      }
      // An empty clip means nothing is laid out yet (hidden tab, first frame): keep the first screenful.
      if (clipBottom > clipTop) {
        const origin = anchor.getBoundingClientRect().top
        top = clipTop - origin
        bottom = clipBottom - origin
      }
    }
    const start = firstEndingAfter(current, top - OVERSCAN)
    const end = Math.max(start, firstStartingFrom(current, bottom + OVERSCAN))
    setRange((previous) => previous[0] === start && previous[1] === end ? previous : [start, end])
  }, [])

  React.useLayoutEffect(() => { if (enabled) update() }, [enabled, offsets, update])

  React.useEffect(() => {
    if (!enabled) return
    const refresh = (): void => { clippers.current = null; update() }
    const anchor = anchorRef.current
    const view = anchor?.ownerDocument.defaultView ?? window
    view.addEventListener('scroll', update, { capture: true, passive: true })
    view.addEventListener('resize', refresh)
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(refresh) : null
    if (observer && anchor?.parentElement) {
      observer.observe(anchor.parentElement)
      clippersOf(anchor).forEach((element) => observer.observe(element))
    }
    return () => {
      view.removeEventListener('scroll', update, { capture: true })
      view.removeEventListener('resize', refresh)
      observer?.disconnect()
      clippers.current = null
    }
  }, [enabled, update])

  React.useLayoutEffect(() => {
    const root = rootRef.current
    if (!enabled || !root) return
    let changed = false
    root.querySelectorAll<HTMLElement>('[data-virtual-index]').forEach((element) => {
      const item = items[Number(element.dataset.virtualIndex)]
      if (!item) return
      const height = element.getBoundingClientRect().height
      if (height > 0 && Math.abs(height - (measured.current.get(item.key) ?? item.size)) > 0.5) { measured.current.set(item.key, height); changed = true }
    })
    if (changed) remeasured()
  })

  const count = items.length
  if (!enabled) return { enabled, anchorRef, slots: items.map((_, index) => ({ index })) }
  const start = Math.min(range[0], count), end = Math.min(Math.max(range[1], start), count)
  const extra = [...new Set(pinned.filter((index): index is number => index !== undefined && index >= 0 && index < count && (index < start || index >= end)))].sort((a, b) => a - b)
  const shown = [...extra.filter((index) => index < start), ...Array.from({ length: end - start }, (_, offset) => start + offset), ...extra.filter((index) => index >= end)]
  const slots: VirtualSlot[] = []
  let position = 0
  for (const index of shown) {
    if (!slots.length || offsets[index] > position) slots.push({ gap: offsets[index] - position, key: slots.length ? `gap:${index}` : 'top' })
    slots.push({ index })
    position = offsets[index + 1]
  }
  if (!slots.length) slots.push({ gap: 0, key: 'top' })
  slots.push({ gap: offsets[count] - position, key: 'bottom' })
  return { enabled, anchorRef, slots }
}

/** Keeps the total height of the unmounted items; the first spacer anchors the window to its scroll position. */
export function VirtualSpacer({ slot, anchorRef, as = 'div' }: { slot: { gap: number; key: string }; anchorRef: React.RefObject<HTMLElement>; as?: 'div' | 'li' }) {
  const anchor = slot.key === 'top'
  return React.createElement(as, { className: 'base-virtual-spacer', 'aria-hidden': 'true', 'data-virtual-anchor': anchor ? '' : undefined, ref: anchor ? anchorRef : undefined, style: { height: slot.gap } })
}
