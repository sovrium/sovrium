/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Menu } from '@base-ui/react/menu'
import { isRunnableMenuAction, runMenuItemAction } from './menu-item-actions'
import { MenuItemBody } from './menu-popup-body'
import { useMenuItemClasses, useMenuKind } from './menu-slot-context'
import type { MenuItem, MenuSurface } from './menu-item-types'
import type { ReactElement } from 'react'

/**
 * Two kinds of entry a menu draws: a plain item, and an item that navigates,
 * inside the app or out of it.
 */

/** True when a navigate path leaves the app (an absolute http(s) URL). */
function isExternalPath(path: string): boolean {
  return /^https?:\/\//i.test(path)
}

/**
 * A plain menu item — label/icon/shortcut. Picking it runs its `toast`,
 * `automation` or `fetch` action when it declares one (`menu-item-actions.ts`),
 * and an `openDialog` one is the dialog's trigger (`data-click-modal`, as a
 * button's click interaction is); an item with no action, or one of another
 * type, only closes the menu.
 */
export function PlainMenuItem({
  item,
  surface,
  host,
}: {
  readonly item: MenuItem
  readonly surface: MenuSurface
  /**
   * Where the menu sits on the page — the popup is portaled out of it, so the
   * dialog or drawer holding the menu is found from here (`close`).
   */
  readonly host?: { readonly current: Element | null }
}): ReactElement {
  const run = () => runMenuItemAction(item.action, host?.current ?? undefined)
  const kind = useMenuKind()
  return (
    <Menu.Item
      data-slot={`${kind}-item`}
      data-variant={item.variant ?? 'default'}
      disabled={item.disabled}
      onClick={isRunnableMenuAction(item.action) ? run : undefined}
      data-click-modal={item.action?.action === 'openDialog' ? item.action.component : undefined}
      className={useMenuItemClasses({ variant: item.variant ?? 'default', surface })}
    >
      <MenuItemBody item={item} />
    </Menu.Item>
  )
}

/**
 * A `navigate` menu item — Base UI renders the whole row as the anchor so
 * keyboard activation follows the href (external links, and a row that asks
 * for it, such as a print document's, open a new tab).
 */
export function NavigateMenuItem({
  item,
  surface,
}: {
  readonly item: MenuItem
  readonly surface: MenuSurface
}): ReactElement {
  const path = item.action?.path ?? '#'
  const external = isExternalPath(path) || item.action?.openInNewTab === true
  const anchor = external ? (
    <a
      href={path}
      target="_blank"
      rel="noopener noreferrer"
      aria-describedby="sovrium-new-tab-notice"
    />
  ) : (
    <a href={path} />
  )
  const kind = useMenuKind()
  return (
    <Menu.Item
      data-slot={`${kind}-item`}
      data-variant={item.variant ?? 'default'}
      disabled={item.disabled}
      render={anchor}
      className={useMenuItemClasses({ variant: item.variant ?? 'default', surface })}
    >
      <MenuItemBody item={item} />
    </Menu.Item>
  )
}
