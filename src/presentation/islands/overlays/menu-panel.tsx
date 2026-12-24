/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Menu } from '@base-ui/react/menu'
import { type ReactElement, type ReactNode, type RefObject } from 'react'
import { cn } from '@/presentation/design/class-merge'
import { modalPortalContainer } from '@/presentation/islands/runtime/modal-portal-container'
import { computeMenuPopupClasses } from './menu-default-classes'
import { MenuRows } from './menu-rows'
import { MenuItemClassProvider, MenuKindProvider, type MenuKind } from './menu-slot-context'
import type { MenuItem, MenuSurface } from './menu-item-types'
/**
 * The floating half of a menu: its portal, positioner, popup and rows.
 *
 * Shared by the two islands that draw a menu panel from `menuItems` — the
 * button-anchored `dropdown-menu` (`menu-island.tsx`) and the pointer-anchored
 * `context-menu` (`context-menu-island.tsx`). Base UI's context menu reuses the
 * Menu parts below its own root, so one panel serves both: inside a
 * `ContextMenu.Root` the positioner anchors at the pointer, inside a
 * `Menu.Root` at the trigger.
 */

/** Where the menu sits on the page: the overlay around it is the one an item's `close` closes. */
export type MenuHost = RefObject<HTMLDivElement | null>

/** The floating panel: the items, plus whatever quiet line sits under them. */
export function MenuPanel({
  menuItems,
  floatingSide,
  floatingAlign,
  popupVariant,
  footerContent,
  host,
  kind,
  sideOffset = 4,
  alignOffset,
  contentClassName,
  itemClassName,
}: {
  readonly kind: MenuKind
  /** The `content` part: the open panel, drawn outside the menu. */
  readonly contentClassName?: string
  /** The `item` part: each entry in the panel. */
  readonly itemClassName?: string
  /** Gap from the anchor along `floatingSide`: 4 px under a button, 0 at a pointer. */
  readonly sideOffset?: number
  /** Shift along the anchor edge: shadcn's context menu nudges 4 px off the pointer. */
  readonly alignOffset?: number
  readonly host: MenuHost
  readonly menuItems: readonly MenuItem[]
  readonly floatingSide: 'top' | 'right' | 'bottom' | 'left'
  readonly floatingAlign: 'start' | 'center' | 'end'
  readonly popupVariant: MenuSurface
  readonly footerContent?: ReactNode
}): ReactElement {
  return (
    <Menu.Portal container={modalPortalContainer}>
      <Menu.Positioner
        side={floatingSide}
        align={floatingAlign}
        sideOffset={sideOffset}
        alignOffset={alignOffset}
        // Lift the Positioner above a `sticky z-40` header (z-50 > z-40): its
        // Floating-UI `transform` forms a stacking context that would otherwise
        // trap the popup's own `z-50` below the header.
        className="isolate z-50 outline-none"
      >
        <Menu.Popup
          data-slot={`${kind}-content`}
          className={cn(computeMenuPopupClasses({ variant: popupVariant, kind }), contentClassName)}
        >
          <MenuKindProvider value={kind}>
            <MenuItemClassProvider value={itemClassName}>
              <MenuRows
                {...{ items: menuItems, surface: popupVariant, host }}
                container={modalPortalContainer}
              />
              {footerContent}
            </MenuItemClassProvider>
          </MenuKindProvider>
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  )
}
