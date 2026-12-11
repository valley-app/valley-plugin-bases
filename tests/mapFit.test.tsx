import * as React from 'react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { createMockValleyApi } from '@valley/plugin-testkit'
import BaseEditor from '../src/BaseEditor'
import { register } from '../src/index'

const maps = vi.hoisted(() => ({ values: [] as any[] }))
vi.mock('maplibre-gl', () => ({
  addProtocol: vi.fn(),
  Map: class {
    events = new Map<string, (event?: unknown) => void>()
    fits: number[][][] = []
    centers: unknown[] = []
    resized = 0
    pending: number[][] = []
    constructor(readonly options: any) { maps.values.push(this) }
    on(event: string, callback: any) { if (typeof callback === 'function') this.events.set(event, callback); return this }
    once(_event: string, callback: () => void) { queueMicrotask(callback) }
    emit(event: string, value?: unknown) { this.events.get(event)?.(value) }
    getContainer() { return this.options.container }
    getCanvas() { return this.options.container }
    getZoom() { return 4 }
    getCenter() { return { toArray: () => [0, 0] } }
    setCenter(value: unknown) { this.centers.push(value) }
    setZoom() {}
    setMinZoom() {}
    setMaxZoom() {}
    resize() { this.resized++ }
    hasImage() { return true }
    addImage() {}
    addSource() {}
    addLayer() {}
    getSource() { return undefined }
    fitBounds(bounds: { points: number[][] }) { this.fits.push(bounds.points) }
    remove() {}
  },
  LngLatBounds: class {
    points: number[][] = []
    extend(point: number[]) { this.points.push(point) }
    getCenter() { return this.points[0] }
  },
}))

const size = { width: 600, height: 400 }
const observers = new Set<() => void>()
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => size.width })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => size.height })
  vi.stubGlobal('ResizeObserver', class {
    constructor(readonly callback: () => void) {}
    observe() { observers.add(this.callback) }
    unobserve() {}
    disconnect() { observers.delete(this.callback) }
  })
})
afterAll(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth')
  Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight')
  vi.unstubAllGlobals()
})
afterEach(() => {
  cleanup()
  maps.values.length = 0
  observers.clear()
  size.width = 600
  size.height = 400
})

const NOTES: Record<string, string> = {
  'Bern.md': '---\ncoordinates: [46.95, 7.45]\nkind: city\n---\n',
  'Lima.md': '---\ncoordinates: [-12.05, -77.04]\nkind: city\n---\n',
  'Oslo.md': '---\ncoordinates: [59.91, 10.75]\nkind: town\n---\n',
}
const frontmatter = (text: string): Record<string, unknown> => {
  const [lat, lng] = /\[(.*?)\]/.exec(text)![1].split(',').map(Number)
  return { coordinates: [lat, lng], kind: /kind: (\w+)/.exec(text)![1] }
}
const base = (filters = '', options = '') => `views:\n  - type: map\n    name: Places\n    coordinates: note.coordinates\n${filters ? `    filters: '${filters}'\n` : ''}${options}`

type Place = 'standalone' | 'embed' | 'code block'
function mount(place: Place, source: string) {
  const files: Record<string, string> = { ...NOTES }
  if (place === 'code block') files['Note.md'] = `# Plan\n\n\`\`\`base\n${source}\`\`\`\n`
  else files['Places.base'] = source
  if (place === 'embed') files['Note.md'] = '# Plan\n\n![[Places.base]]\n'
  const mock = createMockValleyApi({
    manifest: { id: 'bases' },
    files,
    indexEntries: Object.entries(NOTES).map(([relPath, text], index) => ({ relPath, title: relPath.replace(/\.md$/, ''), kind: 'note' as const, mtimeMs: 1000 + index, frontmatter: frontmatter(text) })),
  })
  register(mock.api)
  const element = (next: string) => place === 'standalone'
    ? <BaseEditor relPath="Places.base" />
    : place === 'embed'
      ? <BaseEditor relPath="Places.base" thisPath="Note.md" embedded />
      : <BaseEditor editableSource relPath="Note.md" thisPath="Note.md" source={next} />
  const view = render(element(source))
  return { rerender: (next: string) => view.rerender(element(next)) }
}
const map = async () => {
  await waitFor(() => expect(maps.values.length).toBeGreaterThan(0))
  return maps.values.at(-1)
}

describe.each(['standalone', 'embed', 'code block'] as Place[])('Map view first fit (%s)', (place) => {
  it('fits every marker of the view into the first camera', async () => {
    mount(place, base())
    const instance = await map()
    await waitFor(() => expect(instance.fits).toHaveLength(1))
    expect(instance.fits[0]).toHaveLength(3)
    expect(instance.fits[0]).toEqual(expect.arrayContaining([[7.45, 46.95], [-77.04, -12.05], [10.75, 59.91]]))
  })
})

describe('Map view fit as rows and size change', () => {
  it('fits again when the rows arrive after the map loaded', async () => {
    const view = mount('code block', base('kind == "none"'))
    const instance = await map()
    await act(async () => { await Promise.resolve() })
    expect(instance.fits).toHaveLength(0)
    view.rerender(base())
    await waitFor(() => expect(instance.fits).toHaveLength(1))
    expect(instance.fits[0]).toHaveLength(3)
  })

  it('leaves the camera where the reader moved it when rows change later', async () => {
    const view = mount('code block', base('kind == "city"'))
    const instance = await map()
    await waitFor(() => expect(instance.fits).toHaveLength(1))
    expect(instance.fits[0]).toHaveLength(2)
    act(() => { instance.emit('movestart', { originalEvent: new MouseEvent('mousedown') }) })
    view.rerender(base())
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
    expect(instance.fits).toHaveLength(1)
  })

  it('still follows rows after a camera move the map made itself', async () => {
    const view = mount('code block', base('kind == "city"'))
    const instance = await map()
    await waitFor(() => expect(instance.fits).toHaveLength(1))
    act(() => { instance.emit('movestart', {}) })
    view.rerender(base())
    await waitFor(() => expect(instance.fits).toHaveLength(2))
    expect(instance.fits[1]).toHaveLength(3)
  })

  it('waits for room before fitting a map laid out at zero size', async () => {
    size.width = 0
    size.height = 0
    mount('embed', base())
    const instance = await map()
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
    expect(instance.fits).toHaveLength(0)
    size.width = 600
    size.height = 400
    act(() => { observers.forEach((observe) => observe()) })
    await waitFor(() => expect(instance.fits).toHaveLength(1))
    expect(instance.resized).toBeGreaterThan(0)
    expect(instance.fits[0]).toHaveLength(3)
  })

  it('applies a changed center even after the reader moved the camera', async () => {
    const view = mount('code block', base())
    const instance = await map()
    await waitFor(() => expect(instance.fits).toHaveLength(1))
    act(() => { instance.emit('movestart', { originalEvent: new MouseEvent('mousedown') }) })
    view.rerender(base('', '    center: "47.37, 8.54"\n'))
    await waitFor(() => expect(instance.centers).toContainEqual([8.54, 47.37]))
  })
})
