import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { UiMenuItem } from '@valley/plugin-sdk'
import { Icon } from '../src/icons'

/** Rows of a host menu, submenus included, that carry no glyph of their own; separators carry none by design. */
export function rowsWithoutIcons(items: readonly UiMenuItem[]): string[] {
  const fallback = renderToStaticMarkup(<Icon name="file-question" size={14} />)
  return items.flatMap((item) => {
    if (item.type === 'separator') return []
    const markup = React.isValidElement(item.icon) ? renderToStaticMarkup(item.icon) : ''
    const missing = !markup.startsWith('<svg') || markup === fallback ? [item.id ?? item.label ?? '?'] : []
    return [...missing, ...rowsWithoutIcons(item.submenu ?? [])]
  })
}

/** Every row of the last menu opened through `api.ui.openMenu`. */
export const lastMenuItems = (menu: { mock: { calls: unknown[][] } }): UiMenuItem[] => menu.mock.calls.at(-1)![0] as UiMenuItem[]
