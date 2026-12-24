/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Menu } from '@base-ui/react/menu'
import { type ReactElement, type RefObject } from 'react'
import { computeMenuPopupClasses, computeMenuSeparatorClasses } from './menu-default-classes'
import { PlainMenuItem, NavigateMenuItem } from './menu-entries'
import { MenuItemBody } from './menu-popup-body'
import { MenuHeading, RadioMenuGroup } from './menu-radio-entries'
import { gatherMenuEntries } from './menu-radio-runs'
import { useMenuItemClasses, useMenuKind } from './menu-slot-context'
import { ToggleMenuItem } from './menu-toggle-item'
import type { MenuItem, MenuSurface } from './menu-item-types'

/**
 * The rows of a menu, the one renderer every menu panel and every sub-menu
 * draws with: a divider, a heading, a toggle, a run of radio rows, a row with
 * `children` (a sub-menu, shadcn/ui's `*-sub-trigger` and `*-sub-content`,
 * opened by hover or ArrowRight and closed back onto its row by ArrowLeft),
 * and a row that signs out, navigates or runs its action. A sub-menu draws its
 * rows with this same renderer, so it takes every kind of row a menu takes.
 */

/** A `*-separator` hairline, named after the menu it sits in. */
function MenuSeparator(): ReactElement {
  const kind = useMenuKind()
  return (
    <Menu.Separator
      data-slot={`${kind}-separator`}
      className={computeMenuSeparatorClasses()}
    />
  )
}

/** Where the menu sits on the page: the overlay around it is the one an item's `close` closes. */
export type MenuHost = { readonly current: Element | null } | undefined

/** Where a menu's rows sit (`host`) and where its sub-menus are drawn (`container`). */
interface MenuPlace {
  readonly host?: MenuHost
  /** The open dialog's portal, for a menu inside one; none for a menu bar. */
  readonly container?: RefObject<HTMLElement | null>
}

/** A row that does something: navigates, or runs its action (a sign-out included). */
function renderActionEntry(
  item: MenuItem,
  index: number,
  surface: MenuSurface,
  host?: MenuHost
): ReactElement {
  const { action } = item
  if (action?.type === 'navigate') {
    return (
      <NavigateMenuItem
        key={`item-${index}`}
        item={item}
        surface={surface}
      />
    )
  }
  return (
    <PlainMenuItem
      key={`item-${index}`}
      item={item}
      surface={surface}
      host={host}
    />
  )
}

/** Render a single menu entry, dispatching on separator / heading / toggle / sub-menu / action. */
function renderMenuEntry(
  item: MenuItem,
  index: number,
  surface: MenuSurface,
  place: MenuPlace
): ReactElement {
  if (item.separator) {
    return <MenuSeparator key={`sep-${index}`} />
  }
  if (item.heading === true) {
    return <MenuHeading key={`heading-${index}`}>{item.label}</MenuHeading>
  }
  // BEFORE the action branches, deliberately: a row that declares `toggle` is a
  // toggle whatever else it carries. The action branches both change what the
  // row IS — `navigate` renders it as an anchor — and a checkbox item that
  // walks away from the page on every flip is not a toggle. An `action` or
  // `children` alongside `toggle` is therefore inert, which is the same
  // precedence `separator` already has over `label`, `icon` and `action`.
  if (item.toggle !== undefined) {
    return (
      <ToggleMenuItem
        key={`item-${index}`}
        item={item}
        surface={surface}
      />
    )
  }
  if (item.children !== undefined && item.children.length > 0) {
    return (
      <SubmenuEntry
        key={`item-${index}`}
        item={item}
        surface={surface}
        {...place}
      />
    )
  }
  return renderActionEntry(item, index, surface, place.host)
}

/** A menu's rows, a run of radio rows drawn as one group, a row with `children` as a sub-menu. */
const renderMenuEntries = (
  menuItems: readonly MenuItem[],
  surface: MenuSurface,
  place: MenuPlace
): readonly ReactElement[] =>
  gatherMenuEntries(menuItems).map((entry) =>
    entry.kind === 'radio' ? (
      <RadioMenuGroup
        key={`radio-${entry.group}-${String(entry.rows[0]?.index)}`}
        rows={entry.rows}
        surface={surface}
      />
    ) : (
      renderMenuEntry(entry.item, entry.index, surface, place)
    )
  )

/** No rows: a stable empty list for a row whose `children` is unset. */
const NO_ROWS: readonly MenuItem[] = []

/** A menu's rows: what a menu panel and each of its sub-menus draw. */
export function MenuRows({
  items,
  surface,
  host,
  container,
}: MenuPlace & {
  readonly items: readonly MenuItem[]
  readonly surface: MenuSurface
}): ReactElement {
  return <>{renderMenuEntries(items, surface, { host, container })}</>
}

/** One sub-menu's props: its row, its tone, where the menu sits, and where it is drawn. */
interface SubmenuProps extends MenuPlace {
  readonly item: MenuItem
  readonly surface: MenuSurface
}

/** lucide's `chevron-right`, the sign shadcn/ui puts at the end of a sub-trigger. */
const CHEVRON_RIGHT = (
  <svg
    viewBox="0 0 24 24"
    width="16"
    height="16"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className="ml-auto shrink-0"
  >
    <path d="m9 18 6-6-6-6" />
  </svg>
)

/** A row that opens its `children` as a sub-menu. */
export function SubmenuEntry({ item, surface, host, container }: SubmenuProps): ReactElement {
  const kind = useMenuKind()
  return (
    <Menu.SubmenuRoot>
      <Menu.SubmenuTrigger
        data-slot={`${kind}-sub-trigger`}
        disabled={item.disabled}
        className={useMenuItemClasses({ variant: item.variant ?? 'default', surface })}
      >
        <MenuItemBody item={item} />
        {CHEVRON_RIGHT}
      </Menu.SubmenuTrigger>
      <Menu.Portal container={container}>
        <Menu.Positioner
          side="right"
          align="start"
          sideOffset={4}
          className="isolate z-50 outline-none"
        >
          <Menu.Popup
            data-slot={`${kind}-sub-content`}
            className={computeMenuPopupClasses({ variant: surface, kind })}
          >
            <MenuRows
              items={item.children ?? NO_ROWS}
              {...{ surface, host, container }}
            />
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.SubmenuRoot>
  )
}
