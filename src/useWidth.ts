import { React } from './runtime'

/** Live inner width of an element (ResizeObserver plus window resize). */
export function useWidth(): [React.RefObject<HTMLDivElement>, number] {
  const ref = React.useRef<HTMLDivElement>(null)
  const [width, setWidth] = React.useState(0)
  React.useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const update = (): void => setWidth(element.clientWidth)
    update()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null
    observer?.observe(element)
    const view = element.ownerDocument.defaultView ?? window
    view.addEventListener('resize', update)
    return () => { observer?.disconnect(); view.removeEventListener('resize', update) }
  }, [])
  return [ref, width]
}
