/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The menu on the app's name ([internal ref] A1): "Your apps", "Rename this app…"
 * ([internal ref]: Settings opens on the rename form), then New app and Open an app
 * I already have. Each app opens in its own window; the one this window
 * shows is marked, and one shown elsewhere says so. Plain words only: no
 * folder, no address, never "project".
 *
 * Base UI's Menu with the engine's shadcn menu recipes.
 */

import { Menu } from '@base-ui/react/menu'
import {
  computeMenuItemClasses,
  computeMenuLabelClasses,
  computeMenuPopupClasses,
  computeMenuSeparatorClasses,
} from '@/presentation/islands/overlays/menu-default-classes'
import { AppMark, Icon } from '../ui'
import type { EditorCopy } from '../copy'
import type { ListedApp, WindowApp } from '../model'
import type { ReactElement } from 'react'

export interface AppsMenuProps {
  readonly app: WindowApp
  readonly apps: readonly ListedApp[]
  readonly copy: EditorCopy
  readonly onOpenApp: (app: ListedApp) => void
  readonly onRename: () => void
  readonly onNewApp: () => void
  readonly onOpenExisting: () => void
  /** Read "Your apps" again: another window may have opened or closed one. */
  readonly onMenuOpen?: () => void
}

export function AppsMenu(props: AppsMenuProps): ReactElement {
  const { app, apps, copy, onOpenApp, onRename, onNewApp, onOpenExisting, onMenuOpen } = props
  const item = computeMenuItemClasses()
  return (
    <Menu.Root onOpenChange={(open) => (open ? onMenuOpen?.() : undefined)}>
      <Menu.Trigger
        data-testid="panel-app-name"
        className="hover:bg-muted aria-expanded:bg-muted focus-visible:ring-ring/50 flex min-w-0 items-center gap-1 rounded-md px-1.5 py-1 text-left text-sm font-semibold outline-none focus-visible:ring-3"
      >
        <span className="truncate">{app.name}</span>
        <Icon
          name="chevronDown"
          className="text-muted-foreground size-3.5 shrink-0"
        />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner
          side="bottom"
          align="start"
          sideOffset={4}
          className="isolate z-50 outline-none"
        >
          <Menu.Popup
            data-slot="dropdown-menu-content"
            data-testid="apps-menu"
            className={`${computeMenuPopupClasses()} w-64`}
          >
            <Menu.Group>
              <Menu.GroupLabel className={computeMenuLabelClasses()}>
                {copy.appsMenu.heading}
              </Menu.GroupLabel>
              {apps.map((listed) => (
                <Menu.Item
                  key={listed.id}
                  data-testid="apps-menu-app"
                  data-here={listed.here ? 'true' : undefined}
                  onClick={() => onOpenApp(listed)}
                  className={`${item} gap-2`}
                >
                  <AppMark
                    logo={listed.logo}
                    name=""
                    testId="menu-app-logo"
                    className="size-5"
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{listed.name}</span>
                    {(listed.here || listed.openElsewhere) && (
                      <span className="text-muted-foreground text-xs">
                        {listed.here ? copy.appsMenu.thisWindow : copy.appsMenu.otherWindow}
                      </span>
                    )}
                  </span>
                  {listed.here && (
                    <Icon
                      name="check"
                      className="size-4"
                    />
                  )}
                </Menu.Item>
              ))}
            </Menu.Group>
            <Menu.Separator className={computeMenuSeparatorClasses()} />
            <Menu.Item
              data-testid="apps-menu-rename"
              onClick={onRename}
              className={item}
            >
              {copy.appsMenu.rename}
            </Menu.Item>
            <Menu.Separator className={computeMenuSeparatorClasses()} />
            <Menu.Item
              data-testid="apps-menu-new"
              onClick={onNewApp}
              className={item}
            >
              {copy.appsMenu.newApp}
            </Menu.Item>
            <Menu.Item
              data-testid="apps-menu-open"
              onClick={onOpenExisting}
              className={item}
            >
              {copy.appsMenu.openApp}
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
