/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The window's one left panel (ADR-092 A1): the app's logo and name (the name
 * opens the menu of apps), Settings, Hide, and three tabs, Chat · Context ·
 * History, Chat first. Hidden, it folds to a narrow rail holding the logo and
 * the three tabs; a tab on the rail opens the panel on that tab.
 *
 * No top bar and no toolbar: the app itself fills the rest of the window.
 *
 * shadcn's Sidebar and Tabs anatomy: Base UI's Tabs with the engine's tab
 * recipes, the sidebar surface recipe for the panel's ground.
 */

import { Tabs } from '@base-ui/react/tabs'
import {
  computeAlertActionClasses,
  computeAlertClasses,
  computeAlertDescriptionClasses,
} from '@/presentation/design/alert-default-classes'
import {
  computeTabClasses,
  computeTabIndicatorClasses,
  computeTabsListClasses,
} from '@/presentation/islands/disclosure/tabs-default-classes'
import { AppMark, buttonClasses, Icon, type IconName } from '../ui'
import { AppsMenu, type AppsMenuProps } from './apps-menu'
import type { EditorCopy } from '../copy'
import type { PanelTab, WindowApp } from '../model'
import type { ReactElement, ReactNode } from 'react'

const TABS: readonly PanelTab[] = ['chat', 'context', 'history']

const TAB_ICON: Readonly<Record<PanelTab, IconName>> = {
  chat: 'chat',
  context: 'book',
  history: 'history',
}

/**
 * The panel's ground, open: the same for the tabs and for Settings in their
 * place. A fixed width, never a share of the webview's: the native side sizes
 * the panel's webview to the width it reports (`window-frame.tsx`), and every
 * window is wider than the panel (its smallest is 600 px).
 */
const PANEL_SURFACE =
  'bg-sidebar text-sidebar-foreground border-sidebar-border flex h-full w-[26rem] shrink-0 flex-col border-r'

/** Settings in the tabs' place: the panel's ground, holding the Settings screen. */
export function SettingsPanel({ children }: { readonly children: ReactNode }): ReactElement {
  return <aside className={PANEL_SURFACE}>{children}</aside>
}

export interface EditorPanelProps extends Omit<AppsMenuProps, 'copy'> {
  readonly app: WindowApp
  readonly copy: EditorCopy
  readonly tab: PanelTab
  readonly onTab: (tab: PanelTab) => void
  readonly onHide: () => void
  readonly onSettings: () => void
  readonly panels: Readonly<Record<PanelTab, ReactNode>>
  /** A sentence from the native side about a command of the panel's, shown until closed. */
  readonly notice?: { readonly text: string; readonly onClose: () => void }
  /** Sovrium's own update, when there is one to say (`update-message.tsx`). */
  readonly update?: ReactNode
}

/** The panel, open. */
export function EditorPanel(props: EditorPanelProps): ReactElement {
  const { app, copy, tab, onTab, onHide, onSettings, panels, notice, update } = props
  return (
    <aside
      data-testid="panel"
      aria-label={copy.panel.label}
      className={PANEL_SURFACE}
    >
      <div className="flex items-center gap-1.5 px-3 pt-3 pb-2">
        <AppMark
          logo={app.logo}
          name={app.name}
          testId="panel-app-logo"
        />
        <div className="min-w-0 flex-1">
          <AppsMenu {...props} />
        </div>
        <button
          type="button"
          data-testid="panel-settings"
          aria-label={copy.panel.settings}
          title={copy.panel.settings}
          onClick={onSettings}
          className={buttonClasses({ variant: 'ghost', size: 'icon-sm' })}
        >
          <Icon name="settings" />
        </button>
        <button
          type="button"
          data-testid="panel-hide"
          aria-label={copy.panel.hide}
          title={copy.panel.hide}
          onClick={onHide}
          className={buttonClasses({ variant: 'ghost', size: 'icon-sm' })}
        >
          <Icon name="panelLeft" />
        </button>
      </div>
      {notice !== undefined && (
        <div className="px-3 pb-2">
          <div
            role="alert"
            className={`${computeAlertClasses()} pr-10`}
          >
            <p className={computeAlertDescriptionClasses()}>{notice.text}</p>
            <button
              type="button"
              aria-label={copy.panel.dismiss}
              title={copy.panel.dismiss}
              onClick={notice.onClose}
              className={`${computeAlertActionClasses()} ${buttonClasses({ variant: 'ghost', size: 'icon-xs' })}`}
            >
              <Icon name="close" />
            </button>
          </div>
        </div>
      )}
      {update}
      <Tabs.Root
        value={tab}
        onValueChange={(value: PanelTab) => onTab(value)}
        className="flex min-h-0 flex-1 flex-col"
      >
        <Tabs.List
          data-slot="tabs-list"
          data-variant="line"
          className={`${computeTabsListClasses()} relative flex px-3`}
        >
          {TABS.map((id) => (
            <Tabs.Tab
              key={id}
              value={id}
              data-testid={`tab-${id}`}
              className={`${computeTabClasses()} px-3 py-1.5 text-sm`}
            >
              {copy.panel.tabs[id]}
            </Tabs.Tab>
          ))}
          <Tabs.Indicator className={computeTabIndicatorClasses()} />
        </Tabs.List>
        {TABS.map((id) => (
          <Tabs.Panel
            key={id}
            value={id}
            keepMounted={id === 'chat'}
            className="min-h-0 flex-1 overflow-hidden outline-none"
          >
            {panels[id]}
          </Tabs.Panel>
        ))}
      </Tabs.Root>
    </aside>
  )
}

/** The panel, hidden: a narrow rail beside the app. */
export function PanelRail({
  app,
  copy,
  onOpen,
  updateReady = false,
}: {
  readonly app: WindowApp
  readonly copy: EditorCopy
  readonly onOpen: (tab: PanelTab) => void
  /** Sovrium's own update has something to say: the rail offers the way to it. */
  readonly updateReady?: boolean
}): ReactElement {
  return (
    <nav
      data-testid="panel-rail"
      aria-label={copy.panel.label}
      className="bg-sidebar text-sidebar-foreground border-sidebar-border flex h-full w-12 shrink-0 flex-col items-center gap-2 border-r py-3"
    >
      <AppMark
        logo={app.logo}
        name={app.name}
        testId="rail-app-logo"
      />
      <div className="bg-sidebar-border my-1 h-px w-6" />
      {TABS.map((id) => (
        <button
          key={id}
          type="button"
          data-testid={`tab-${id}`}
          aria-label={copy.panel.tabs[id]}
          title={copy.panel.tabs[id]}
          onClick={() => onOpen(id)}
          className={buttonClasses({ variant: 'ghost', size: 'icon-sm' })}
        >
          <Icon name={TAB_ICON[id]} />
        </button>
      ))}
      <div className="mt-auto flex flex-col gap-2">
        {updateReady && (
          <button
            type="button"
            data-testid="rail-update"
            aria-label={copy.update.open}
            title={copy.update.open}
            onClick={() => onOpen('chat')}
            className={buttonClasses({ variant: 'outline', size: 'icon-sm' })}
          >
            <Icon name="download" />
          </button>
        )}
        <button
          type="button"
          aria-label={copy.panel.show}
          title={copy.panel.show}
          onClick={() => onOpen('chat')}
          className={buttonClasses({ variant: 'ghost', size: 'icon-sm' })}
        >
          <Icon name="panelLeft" />
        </button>
      </div>
    </nav>
  )
}
