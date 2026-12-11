import * as React from 'react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMockValleyApi } from '@valley/plugin-testkit'
import BaseEditor from '../src/BaseEditor'
import { register } from '../src/index'
import { lastMenuItems, rowsWithoutIcons } from './menuIcons'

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
    on(event: string, layerOrCallback: any, callback?: any) {
      if (typeof layerOrCallback === 'function') this.events.set(event, layerOrCallback)
      else if (typeof callback === 'function') this.events.set(`${event}:${layerOrCallback}`, callback)
      return this
    }
    once(_event: string, callback: () => void) { queueMicrotask(callback) }
    emit(event: string, value?: unknown) { this.events.get(event)?.(value) }
    getContainer() { return this.options.container }
    getCanvas() { return this.options.container }
    zoom = 4
    zooms: string[] = []
    getZoom() { return this.zoom }
    getCenter() { return { toArray: () => [3, 5] } }
    zoomIn() { this.zoom++; this.zooms.push('in') }
    zoomOut() { this.zoom--; this.zooms.push('out') }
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
function mount(place: Place, source: string, settings: Record<string, unknown> = {}) {
  const files: Record<string, string> = { ...NOTES }
  if (place === 'code block') files['Note.md'] = `# Plan\n\n\`\`\`base\n${source}\`\`\`\n`
  else files['Places.base'] = source
  if (place === 'embed') files['Note.md'] = '# Plan\n\n![[Places.base]]\n'
  const mock = createMockValleyApi({
    manifest: { id: 'bases' },
    settings,
    files,
    indexEntries: Object.entries(NOTES).map(([relPath, text], index) => ({ relPath, title: relPath.replace(/\.md$/, ''), kind: 'note' as const, mtimeMs: 1000 + index, frontmatter: frontmatter(text) })),
  })
  vi.spyOn(mock.api.ui, 'registerCatalogs').mockImplementation((catalogs) => {
    vi.spyOn(mock.api.ui, 't').mockImplementation((key, params) => (catalogs.en[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String((params as Record<string, unknown> | undefined)?.[name] ?? '')))
    return () => {}
  })
  register(mock.api)
  const element = (next: string) => place === 'standalone'
    ? <BaseEditor relPath="Places.base" />
    : place === 'embed'
      ? <BaseEditor relPath="Places.base" thisPath="Note.md" embedded />
      : <BaseEditor editableSource relPath="Note.md" thisPath="Note.md" source={next} />
  const view = render(element(source))
  return { mock, rerender: (next: string) => view.rerender(element(next)) }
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

describe('Map controls', () => {
  const button = (name: string) => screen.getByRole('button', { name })
  const style = (instance: { options: { style: string } }) => decodeURIComponent(instance.options.style)

  it('shows every pin again after the reader zoomed and moved the map', async () => {
    mount('standalone', base())
    const instance = await map()
    await waitFor(() => expect(instance.fits).toHaveLength(1))
    expect([...document.querySelectorAll('.base-map-control')].map(control => control.getAttribute('aria-label'))).toEqual(['Show all pins', 'Zoom in', 'Zoom out', 'Switch to dark map'])
    fireEvent.click(button('Zoom in'))
    fireEvent.click(button('Zoom in'))
    fireEvent.click(button('Zoom out'))
    expect(instance.zooms).toEqual(['in', 'in', 'out'])
    act(() => { instance.emit('movestart', { originalEvent: new MouseEvent('mousedown') }) })
    fireEvent.click(button('Show all pins'))
    expect(instance.fits).toHaveLength(2)
    expect(instance.fits[1]).toEqual(instance.fits[0])
  })

  it('switches only the map between dark and light, keeps the camera and remembers the choice per view', async () => {
    const { mock } = mount('standalone', base())
    const light = await map()
    await waitFor(() => expect(light.fits).toHaveLength(1))
    expect(style(light)).toContain('/styles/bright')
    expect(document.querySelector('.base-map-view')).toHaveAttribute('data-map-theme', 'light')
    fireEvent.click(button('Zoom in'))
    fireEvent.click(button('Switch to dark map'))
    await waitFor(() => expect(maps.values).toHaveLength(2))
    const dark = maps.values[1]
    expect(style(dark)).toContain('/styles/dark')
    expect(dark.options).toMatchObject({ center: [3, 5], zoom: 5 })
    expect(document.querySelector('.base-map-view')).toHaveAttribute('data-map-theme', 'dark')
    expect(button('Switch to light map')).toBeTruthy()
    await waitFor(() => expect(mock.api.settings.get().mapThemes).toEqual({ 'Places.base#Places': 'dark' }))
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
    expect(dark.fits).toHaveLength(0)
    fireEvent.click(button('Switch to light map'))
    await waitFor(() => expect(maps.values).toHaveLength(3))
    expect(style(maps.values[2])).toContain('/styles/bright')
    await waitFor(() => expect(mock.api.settings.get().mapThemes).toEqual({}))
  })

  it('opens a view with its remembered map style and reports a style that cannot be saved', async () => {
    const { mock } = mount('standalone', base(), { mapThemes: { 'Places.base#Places': 'dark', 'Other.base#Places': 'light' } })
    const instance = await map()
    expect(style(instance)).toContain('/styles/dark')
    expect(maps.values).toHaveLength(1)
    vi.spyOn(mock.api.settings, 'set').mockResolvedValueOnce({ ok: false, error: 'Read-only realm' } as never)
    fireEvent.click(button('Switch to light map'))
    expect(await screen.findByText('Could not save the map style: Read-only realm')).toBeTruthy()
    expect(mock.api.settings.get().mapThemes).toEqual({ 'Places.base#Places': 'dark', 'Other.base#Places': 'light' })
  })
})

describe('Map pin menu', () => {
  it('draws a glyph next to every action of a pin', async () => {
    const { mock } = mount('standalone', base())
    const menu = vi.spyOn(mock.api.ui, 'openMenu').mockResolvedValue(null)
    const instance = await map()
    await waitFor(() => expect(instance.events.has('contextmenu:marker-pins')).toBe(true))
    act(() => instance.emit('contextmenu:marker-pins', { preventDefault() {}, features: [{ properties: { entryIndex: 0 } }], originalEvent: { clientX: 12, clientY: 34 } }))
    await waitFor(() => expect(menu).toHaveBeenCalled())
    expect(menu.mock.calls.at(-1)![1]).toEqual({ x: 12, y: 34 })
    expect(lastMenuItems(menu).map((item) => item.id)).toEqual(['open', 'open-tab', 'copy-coordinates'])
    expect(rowsWithoutIcons(lastMenuItems(menu))).toEqual([])
  })
})
