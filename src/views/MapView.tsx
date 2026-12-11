import type { GeoJSONSource, Map as MapLibre, MapLayerMouseEvent, Popup } from 'maplibre-gl'
import { React, api, text } from '../runtime'
import { cellText, normalizePropertyId, rawCellText } from '../engine/document'
import type { BaseCell, BaseColumn, BaseEvaluatedView, BaseRow } from '../engine/types'
import type { CellActions } from '../cells'
import { Icon, menuIcon } from '../icons'
import { GLYPHS } from '../glyphs'
import { useBaseViewActions, noValue } from '../viewActions'
import type { BaseController } from '../controller'
import { openMenuAt } from '../menuKit'

const LIGHT_STYLE = 'https://tiles.openfreemap.org/styles/bright'
const DARK_STYLE = 'https://tiles.openfreemap.org/styles/dark'
const DEFAULT_ZOOM = 4
const DEFAULT_HEIGHT = 400
/** Plugin setting: `{ "<base path>#<view name>": "dark" | "light" }`, a map style chosen instead of the app's palette. */
const MAP_THEMES = 'mapThemes'
type MapTheme = 'dark' | 'light'

function storedThemes(): Record<string, unknown> {
  try {
    const value = api.settings.get()[MAP_THEMES]
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
  } catch { return {} }
}
function subscribeSettings(listener: () => void): () => void {
  try { return api.settings.subscribe(listener) } catch { return () => {} }
}

function parseCoordinate(value: unknown): number | null {
  if (typeof value === 'number') return Number.isNaN(value) ? null : value
  if (typeof value === 'string') { const n = parseFloat(value); return Number.isNaN(n) ? null : n }
  return null
}
const valid = (lat: number | null, lng: number | null): lat is number => lat !== null && lng !== null && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180

/** `[lat, lng]` lists and `"lat, lng"` strings, range-checked. */
export function coordinatesOf(raw: unknown, cell: BaseCell | undefined): [number, number] | null {
  let lat: number | null = null
  let lng: number | null = null
  const source = raw !== undefined ? raw : cell && typeof cell === 'object' && cell.__baseValue === 'list' ? cell.items : cell
  if (Array.isArray(source)) {
    if (source.length >= 2) { lat = parseCoordinate(source[0]); lng = parseCoordinate(source[1]) }
  } else if (typeof source === 'string') {
    const parts = source.trim().split(',')
    if (parts.length >= 2) { lat = parseCoordinate(parts[0].trim()); lng = parseCoordinate(parts[1].trim()) }
  }
  return valid(lat, lng) ? [lat, lng!] : null
}

function parseCenter(value: unknown): [number, number] | null {
  if (Array.isArray(value)) return coordinatesOf(value, undefined)
  if (typeof value !== 'string') return null
  const trimmed = value.trim().replace(/^\[|\]$/g, '')
  return coordinatesOf(trimmed, undefined)
}

const PROTOCOL = 'bases-map'
let protocolRegistered = false
let libraryLoader: Promise<typeof import('maplibre-gl')> | undefined

/** The plugin frame has no network access; map resources go through the backend. */
function registerNetworkProtocol(library: typeof import('maplibre-gl')): void {
  if (protocolRegistered) return
  protocolRegistered = true
  library.addProtocol(PROTOCOL, async ({ url, type }) => {
    const target = decodeURIComponent(new URL(url).pathname.slice(1))
    const result = await api.backend.call<{ bodyBase64: string }>('mapResource', { url: target })
    const bytes = Uint8Array.from(atob(result.bodyBase64), (character) => character.charCodeAt(0))
    if (type === 'json') return { data: JSON.parse(new TextDecoder().decode(bytes)) }
    if (type === 'string') return { data: new TextDecoder().decode(bytes) }
    return { data: bytes.buffer }
  })
}

const DEFAULT_COLOR = 'var(--accent-color)'
const ICON_COLOR = '#ffffff'
const LAYER = 'marker-pins'
const MAX_POPUP_PROPERTIES = 20

function glyph(name: string): string | null {
  const value = GLYPHS[name.trim().replace(/^lucide-/, '')]
  if (!value) return null
  return value.startsWith('<') ? value : GLYPHS[value] ?? null
}

/** Resolved against the host element's document, which carries the theme tokens. */
function resolveColor(color: string, host: HTMLElement): string {
  const probe = host.ownerDocument.createElement('span')
  probe.style.display = 'none'
  probe.style.color = color
  host.append(probe)
  const resolved = host.ownerDocument.defaultView!.getComputedStyle(probe).color
  probe.remove()
  return resolved
}

function drawGlyph(context: CanvasRenderingContext2D, markup: string, x: number, y: number, size: number): void {
  const svg = new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg">${markup}</svg>`, 'image/svg+xml').documentElement
  context.save()
  context.translate(x, y)
  context.scale(size / 24, size / 24)
  context.strokeStyle = ICON_COLOR
  context.fillStyle = ICON_COLOR
  context.lineWidth = 2
  context.lineCap = 'round'
  context.lineJoin = 'round'
  for (const element of Array.from(svg.children)) {
    const n = (name: string): number => parseFloat(element.getAttribute(name) ?? '') || 0
    const path = new Path2D()
    switch (element.tagName) {
      case 'path': path.addPath(new Path2D(element.getAttribute('d') ?? '')); break
      case 'circle': path.arc(n('cx'), n('cy'), n('r'), 0, Math.PI * 2); break
      case 'ellipse': path.ellipse(n('cx'), n('cy'), n('rx'), n('ry'), 0, 0, Math.PI * 2); break
      case 'rect': path.roundRect(n('x'), n('y'), n('width'), n('height'), n('rx') || n('ry')); break
      case 'line': path.moveTo(n('x1'), n('y1')); path.lineTo(n('x2'), n('y2')); break
      case 'polyline':
      case 'polygon': {
        const points = (element.getAttribute('points') ?? '').trim().split(/[\s,]+/).map(Number)
        for (let index = 0; index + 1 < points.length; index += 2) {
          if (index) path.lineTo(points[index], points[index + 1])
          else path.moveTo(points[index], points[index + 1])
        }
        if (element.tagName === 'polygon') path.closePath()
        break
      }
    }
    const fill = element.getAttribute('fill')
    if (fill && fill !== 'none') context.fill(path)
    context.stroke(path)
  }
  context.restore()
}

/** A 4x circle with a white glyph (or dot), drawn once per icon and colour. */
function markerImage(icon: string | null, color: string): ImageData {
  const scale = 4
  const size = 48 * scale
  const radius = 12 * scale
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const context = canvas.getContext('2d')!
  context.fillStyle = color
  context.beginPath()
  context.arc(size / 2, size / 2, radius, 0, Math.PI * 2)
  context.fill()
  context.strokeStyle = 'rgba(255, 255, 255, 0.3)'
  context.lineWidth = scale
  context.stroke()
  if (icon) {
    const markup = glyph(icon)
    const iconSize = radius * 1.2
    if (markup) drawGlyph(context, markup, size / 2 - iconSize / 2, size / 2 - iconSize / 2, iconSize)
  } else {
    context.fillStyle = ICON_COLOR
    context.beginPath()
    context.arc(size / 2, size / 2, 4 * scale, 0, Math.PI * 2)
    context.fill()
  }
  return context.getImageData(0, 0, size, size)
}

const imageKey = (icon: string | null, color: string): string => `marker-${icon || 'dot'}-${color.replace(/[^a-zA-Z0-9]/g, '')}`

function truthy(cell: BaseCell | undefined): boolean {
  if (cell === null || cell === undefined || cell === '' || cell === 0 || cell === false) return false
  if (typeof cell !== 'object') return true
  if (cell.__baseValue === 'list') return cell.items.some(truthy)
  if (cell.__baseValue === 'number') return Number(cell.value) !== 0
  return true
}

interface Point { row: BaseRow; coordinates: [number, number]; icon: string | null; color: string }

function isDark(element: HTMLElement): boolean {
  const view = element.ownerDocument.defaultView ?? window
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const match = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/.exec(view.getComputedStyle(node).backgroundColor)
    if (!match || (match[4] !== undefined && Number(match[4]) === 0)) continue
    const [r, g, b] = match.slice(1, 4).map(Number)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128
  }
  return view.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false
}

function popupContent(point: Point, columns: BaseColumn[], hidden: Set<string>, actions: CellActions): HTMLElement | null {
  const shown = columns.filter((column) => !hidden.has(column.key)).slice(0, MAX_POPUP_PROPERTIES).filter((column) => truthy(point.row.cells[column.key]))
  if (!shown.length) return null
  const valueText = (column: BaseColumn): string => {
    const value = column.kind === 'note' ? rawCellText(point.row.widgets[column.key] ?? 'text', point.row.raw[column.key]) : cellText(point.row.cells[column.key])
    return Array.isArray(value) ? value.join(', ') : String(value ?? '')
  }
  const container = document.createElement('div')
  container.className = 'base-map-popup-body'
  const title = document.createElement('div')
  title.className = 'base-map-popup-title'
  const link = document.createElement('a')
  link.href = point.row.id
  link.textContent = valueText(shown[0])
  link.addEventListener('click', (event) => { event.preventDefault(); actions.openFile(point.row.id, event as unknown as React.MouseEvent) })
  title.append(link)
  container.append(title)
  if (shown.length > 1) {
    const list = document.createElement('div')
    list.className = 'base-map-popup-properties'
    for (const column of shown.slice(1)) {
      const property = document.createElement('div')
      property.className = 'base-map-popup-property'
      const label = document.createElement('div')
      label.className = 'base-map-popup-property-label'
      label.textContent = column.label
      const value = document.createElement('div')
      value.className = 'base-map-popup-property-value'
      value.textContent = valueText(column)
      property.append(label, value)
      list.append(property)
    }
    container.append(list)
  }
  return container
}

export function MapView({ controller, view, rows, actions, embedded }: { controller: BaseController; view: BaseEvaluatedView; rows: BaseRow[]; actions: CellActions; embedded: boolean }) {
  const container = React.useRef<HTMLDivElement>(null)
  const mapRef = React.useRef<MapLibre | null>(null)
  const [palette, setPalette] = React.useState('')
  const themeKey = `${controller.relPath}#${view.name}`
  const stored = React.useSyncExternalStore(subscribeSettings, () => storedThemes()[themeKey])
  const [chosen, setChosen] = React.useState<{ key: string; theme: MapTheme | null } | null>(null)
  const override: MapTheme | null = chosen?.key === themeKey ? chosen.theme : stored === 'dark' || stored === 'light' ? stored : null
  // The choice shows at once; it gives way to the saved setting once that holds the same value.
  React.useEffect(() => { if (chosen && (chosen.key !== themeKey || (stored ?? null) === chosen.theme)) setChosen(null) }, [chosen, stored, themeKey])
  const hostDark = palette.startsWith('dark')
  const dark = override ? override === 'dark' : hostDark
  const [loaded, setLoaded] = React.useState(false)
  const [library, setLibrary] = React.useState<typeof import('maplibre-gl') | null>(null)
  const option = (key: string): unknown => view.options[key]
  const coordinateKey = typeof option('coordinates') === 'string' && option('coordinates') ? normalizePropertyId(option('coordinates') as string) : null
  const iconKey = typeof option('markerIcon') === 'string' && option('markerIcon') ? normalizePropertyId(option('markerIcon') as string) : null
  const colorKey = typeof option('markerColor') === 'string' && option('markerColor') ? normalizePropertyId(option('markerColor') as string) : null
  const num = (key: string, fallback: number, min: number, max: number): number => {
    const value = Number(option(key))
    return Number.isFinite(value) && option(key) !== undefined && option(key) !== '' ? Math.min(max, Math.max(min, value)) : fallback
  }
  const minZoom = num('minZoom', 0, 0, 24)
  const maxZoom = num('maxZoom', 18, 0, 24)
  const configuredZoom = option('defaultZoom') !== undefined && option('defaultZoom') !== '' && Number.isFinite(Number(option('defaultZoom')))
  const defaultZoom = num('defaultZoom', DEFAULT_ZOOM, minZoom, maxZoom)
  const center = parseCenter(option('center'))
  const height = num('mapHeight', DEFAULT_HEIGHT, 200, 800)

  const points = React.useMemo<Point[]>(() => {
    if (!coordinateKey) return []
    const textOf = (row: BaseRow, key: string | null): string | null => {
      if (!key || !truthy(row.cells[key])) return null
      const value = cellText(row.cells[key]).trim()
      return value && value !== 'null' && value !== 'undefined' ? value : null
    }
    return rows.flatMap((row) => {
      const coordinates = coordinatesOf(row.raw[coordinateKey], row.cells[coordinateKey])
      if (!coordinates) return []
      const icon = textOf(row, iconKey)
      return [{ row, coordinates, icon, color: textOf(row, colorKey) || DEFAULT_COLOR }]
    })
  }, [rows, coordinateKey, iconKey, colorKey])

  const fitted = React.useRef<string | null>(null)
  // Once the reader moves the camera, new rows no longer move it for them; a changed center or zoom setting still does.
  const moved = React.useRef(false)
  const [sized, setSized] = React.useState(false)
  const live = React.useRef({ points, columns: view.columns, hidden: new Set<string>(), actions })
  live.current = { points, columns: view.columns, hidden: new Set([coordinateKey, iconKey, colorKey].filter((key): key is string => Boolean(key))), actions }

  // The camera of a map rebuilt for another style: the reader's view survives the switch instead of fitting again.
  const restore = React.useRef<{ center: [number, number]; zoom: number } | null>(null)
  const restored = React.useRef(false)
  const fitPoints = React.useRef<() => void>(() => {})
  fitPoints.current = () => {
    const map = mapRef.current
    if (!map || !library) return
    map.resize()
    const bounds = new library.LngLatBounds()
    points.forEach((point) => bounds.extend([point.coordinates[1], point.coordinates[0]]))
    if (center) map.setCenter([center[1], center[0]])
    else if (points.length) map.setCenter(bounds.getCenter())
    if (configuredZoom) map.setZoom(defaultZoom)
    else if (points.length) map.fitBounds(bounds, { padding: 20, animate: false })
  }
  const ready = (): MapLibre => {
    const map = mapRef.current
    if (!map || !loaded) throw Object.assign(new Error('The owning Base map is not ready.'), { outcome: 'not-applied' })
    return map
  }
  /** Shows every pin again, as the first view did, and lets new rows move the camera again. */
  const fit = (): void => { moved.current = false; fitPoints.current() }
  const setTheme = (theme: MapTheme): void => {
    const next = theme === (hostDark ? 'dark' : 'light') ? null : theme
    setChosen({ key: themeKey, theme: next })
    const themes = { ...storedThemes() }
    if (next) themes[themeKey] = next
    else delete themes[themeKey]
    void Promise.resolve().then(() => api.settings.set(MAP_THEMES, themes)).then((result) => { if (result && !result.ok) throw new Error(result.error ?? 'The setting was not saved.') })
      .catch((reason: unknown) => controller.setNotice({ message: text('mapThemeError', { message: reason instanceof Error ? reason.message : String(reason) }) }))
  }

  const [camera, setCamera] = React.useState<unknown>(null)
  useBaseViewActions(controller, {
    ...Object.fromEntries(['map-zoom-in', 'map-zoom-out'].map(id => [id, { effect: 'write' as const, schema: noValue, state: [loaded, camera], run: () => { const map = ready(); moved.current = true; if (id === 'map-zoom-in') map.zoomIn({ duration: 0 }); else map.zoomOut({ duration: 0 }); return { zoom: map.getZoom() } } }])),
    'map-fit': { effect: 'write', schema: noValue, state: [loaded, camera, moved.current], run: () => { const map = ready(); fit(); return { zoom: map.getZoom() } } },
    'map-theme': { effect: 'write', schema: { enum: ['dark', 'light'] }, state: dark ? 'dark' : 'light', run: (value: MapTheme) => { ready(); setTheme(value) } },
    'map-copy-coordinates': { effect: 'execute', schema: { enum: points.length ? points.map(point => point.row.id) : [''] }, state: points.map(point => [point.row.id, point.coordinates]), run: row => { const point = points.find(point => point.row.id === row); if (!point) throw Object.assign(new Error('The exact Base map marker is absent.'), { outcome: 'not-applied' }); return controller.api.ui.writeClipboardText(`${point.coordinates[0]}, ${point.coordinates[1]}`) } },
  })

  React.useEffect(() => {
    let active = true
    void (libraryLoader ??= import('maplibre-gl')).then((module) => {
      registerNetworkProtocol(module)
      if (active) setLibrary(module)
    })
    return () => { active = false }
  }, [])

  React.useEffect(() => {
    const element = container.current
    if (!element) return
    const owner = element.ownerDocument
    const read = (): void => setPalette(`${isDark(element) ? 'dark' : 'light'} ${resolveColor(DEFAULT_COLOR, element)}`)
    read()
    const observer = new MutationObserver(read)
    observer.observe(owner.documentElement, { attributes: true })
    observer.observe(owner.head, { childList: true, subtree: true, characterData: true })
    const media = owner.defaultView?.matchMedia?.('(prefers-color-scheme: dark)')
    media?.addEventListener('change', read)
    return () => { observer.disconnect(); media?.removeEventListener('change', read) }
  }, [])

  React.useEffect(() => {
    const element = container.current
    if (!element || !library || !palette) return
    const saved = restore.current
    restore.current = null
    restored.current = Boolean(saved)
    const map = new library.Map({
      container: element,
      style: `${PROTOCOL}://fetch/${encodeURIComponent(dark ? DARK_STYLE : LIGHT_STYLE)}`,
      center: saved ? saved.center : center ? [center[1], center[0]] : [0, 0],
      zoom: saved ? saved.zoom : defaultZoom,
      minZoom,
      maxZoom,
      attributionControl: { compact: false },
      transformRequest: (url) => ({ url: /^https:/i.test(url) ? `${PROTOCOL}://fetch/${encodeURIComponent(url)}` : url }),
    })
    mapRef.current = map
    let popup: Popup | null = null
    let hideTimer: number | undefined
    const pointOf = (event: MapLayerMouseEvent): Point | null => {
      const index: unknown = event.features?.[0]?.properties?.entryIndex
      return typeof index === 'number' ? live.current.points[index] ?? null : null
    }
    const hide = (): void => {
      window.clearTimeout(hideTimer)
      hideTimer = window.setTimeout(() => popup?.remove(), 150)
    }
    map.on('mouseenter', LAYER, (event) => {
      map.getCanvas().style.cursor = 'pointer'
      const point = pointOf(event)
      if (!point) return
      const content = popupContent(point, live.current.columns, live.current.hidden, live.current.actions)
      if (!content) return
      window.clearTimeout(hideTimer)
      if (!popup) {
        popup = new library.Popup({ closeButton: false, closeOnClick: false, focusAfterOpen: false, offset: 25, className: 'base-map-popup' })
        popup.on('open', () => {
          const node = popup?.getElement()
          node?.addEventListener('mouseenter', () => window.clearTimeout(hideTimer))
          node?.addEventListener('mouseleave', hide)
        })
      }
      popup.setDOMContent(content).setLngLat([point.coordinates[1], point.coordinates[0]]).addTo(map)
    })
    map.on('mouseleave', LAYER, () => { map.getCanvas().style.cursor = ''; hide() })
    map.on('click', LAYER, (event) => {
      const point = pointOf(event)
      if (point) live.current.actions.openFile(point.row.id, event.originalEvent as unknown as React.MouseEvent)
    })
    map.on('contextmenu', LAYER, (event) => {
      event.preventDefault()
      const point = pointOf(event)
      if (!point) return
      const [lat, lng] = point.coordinates
      openMenuAt([
        { id: 'open', label: text('open'), icon: menuIcon('log-in'), onSelect: (context?: { newTab?: boolean }) => live.current.actions.openFile(point.row.id, context?.newTab ? { metaKey: true, ctrlKey: true } : undefined) },
        { id: 'open-tab', label: text('openInNewTab'), icon: menuIcon('panels-top-left'), onSelect: () => void api.workspace.openFile(point.row.id, undefined, { newTab: true }) },
        { id: 'copy-coordinates', label: text('copyCoordinates'), icon: menuIcon('map-pin'), onSelect: () => void controller.api.ui.writeClipboardText(`${lat}, ${lng}`) },
      ], event.originalEvent.clientX, event.originalEvent.clientY)
    })
    map.on('moveend', () => setCamera([map.getZoom(), map.getCenter().toArray()]))
    map.on('movestart', (event: { originalEvent?: unknown }) => { if (event.originalEvent) moved.current = true })
    map.once('style.load', () => setLoaded(true))
    return () => {
      if (moved.current) { const [lng, lat] = map.getCenter().toArray(); restore.current = { center: [lng, lat], zoom: map.getZoom() } }
      window.clearTimeout(hideTimer); popup?.remove(); map.remove(); mapRef.current = null; fitted.current = null; moved.current = false; setLoaded(false)
    }
  }, [library, dark, Boolean(palette)])

  // A map laid out at zero size (a collapsed embed, a hidden tab) fits its markers into nothing; it fits again once it has room.
  React.useEffect(() => {
    const element = container.current
    if (!element) return
    const measure = (): void => setSized(element.clientWidth > 0 && element.clientHeight > 0)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const cameraKey = JSON.stringify([center, configuredZoom, defaultZoom])
  const pointsKey = points.map((point) => point.coordinates.join(',')).join(';')
  React.useEffect(() => {
    const map = mapRef.current
    if (!map || !library || !loaded) return
    map.setMinZoom(minZoom)
    map.setMaxZoom(maxZoom)
    const host = map.getContainer()
    const resolved = new Map<string, string>()
    const keys = points.map((point) => {
      if (!resolved.has(point.color)) resolved.set(point.color, resolveColor(point.color, host))
      const color = resolved.get(point.color)!
      const key = imageKey(point.icon, color)
      if (!map.hasImage(key)) map.addImage(key, markerImage(point.icon, color))
      return key
    })
    const data = {
      type: 'FeatureCollection' as const,
      features: points.map((point, index) => ({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: [point.coordinates[1], point.coordinates[0]] },
        properties: { entryIndex: index, icon: keys[index] },
      })),
    }
    const source = map.getSource<GeoJSONSource>('markers')
    if (source) source.setData(data)
    else {
      map.addSource('markers', { type: 'geojson', data })
      map.addLayer({
        id: LAYER,
        type: 'symbol',
        source: 'markers',
        layout: {
          'icon-image': ['get', 'icon'],
          'icon-size': ['interpolate', ['linear'], ['zoom'], 0, 0.12, 4, 0.18, 14, 0.22, 18, 0.24],
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'icon-padding': 0,
        },
      })
    }
    // Rows arrive after the map loads (the index is still starting) and change later: the camera follows them until the
    // reader moves it, so the first view shows every marker instead of the few that were there at load.
    const fitKey = JSON.stringify([cameraKey, pointsKey])
    if (fitted.current === fitKey || !sized) return
    const cameraChanged = !fitted.current || JSON.parse(fitted.current)[0] !== cameraKey
    fitted.current = fitKey
    if (restored.current) { restored.current = false; moved.current = true; return }
    if (moved.current && !cameraChanged) return
    if (cameraChanged) moved.current = false
    fitPoints.current()
  }, [library, loaded, points, minZoom, maxZoom, cameraKey, pointsKey, sized, palette])

  return (
    <div className={`base-view base-map-view${dark ? ' is-dark' : ''}`} data-map-theme={dark ? 'dark' : 'light'} style={embedded ? { height } : undefined}>
      <div ref={container} className="base-map" />
      <div className="base-map-controls">
        <MapControl icon="crosshair" label={text('mapFit')} onClick={fit} />
        <MapControl icon="plus" label={text('zoomIn')} onClick={() => { moved.current = true; mapRef.current?.zoomIn() }} />
        <MapControl icon="minus" label={text('zoomOut')} onClick={() => { moved.current = true; mapRef.current?.zoomOut() }} />
        <MapControl icon={dark ? 'moon' : 'sun'} label={text(dark ? 'mapLight' : 'mapDark')} onClick={() => setTheme(dark ? 'light' : 'dark')} />
      </div>
    </div>
  )
}

function MapControl({ icon, label, onClick }: { icon: string; label: string; onClick: () => void }) {
  return (
    <button type="button" className="base-map-control" aria-label={label} title={label} data-tooltip-placement="left" onClick={onClick}>
      <Icon name={icon} size={16} />
    </button>
  )
}
