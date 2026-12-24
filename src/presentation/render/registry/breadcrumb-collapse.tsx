/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  BREADCRUMB_ELLIPSIS_CLASSES,
  BREADCRUMB_ELLIPSIS_TRIGGER_CLASSES,
  BREADCRUMB_PHONE_ONLY_CLASSES,
} from '../../design/breadcrumb-default-classes'
import { renderIcon } from '../elements/icon-renderer'
import { buildDropdownMenuProps } from './island-overlay-props-builders'
import type { Languages } from '@/domain/models/app/languages'
import type { Component } from '@/domain/models/app/pages/components'
import type { ReactElement } from 'react'

/**
 * A breadcrumb's collapsed crumbs: which ones `maxItems` collapses, and the
 * ellipsis, or the menu, that stands for them.
 */

/** One crumb, as the breadcrumb renderer reads it. */
export interface CollapsibleCrumb {
  readonly label: string
  readonly href?: string
  readonly icon?: string
}

/** A trail with its middle collapsed: the crumbs drawn, and those the ellipsis stands for. */
export interface CollapsedTrail {
  readonly head: readonly CollapsibleCrumb[]
  readonly hidden: readonly CollapsibleCrumb[]
  readonly tail: readonly CollapsibleCrumb[]
}

/**
 * Keep the first crumb and the last `maxItems - 1`, collapsing the middle
 * ones: shadcn/ui's collapsed breadcrumb. A trail no longer than `maxItems`
 * keeps every crumb.
 */
export function collapseTrail(
  items: readonly CollapsibleCrumb[],
  maxItems: number | undefined
): CollapsedTrail {
  if (maxItems === undefined || items.length <= maxItems) {
    return { head: items, hidden: [], tail: [] }
  }
  const kept = maxItems - 1
  return {
    head: items.slice(0, 1),
    hidden: items.slice(1, items.length - kept),
    tail: items.slice(items.length - kept),
  }
}

/** The ellipsis glyph, with its name for a screen reader. */
const ellipsisContent = (label: string): readonly ReactElement[] => [
  <span
    key="glyph"
    aria-hidden="true"
  >
    {renderIcon({ name: 'ellipsis', size: 16, 'aria-hidden': 'true' }, [])}
  </span>,
  <span
    key="name"
    className="sr-only"
  >
    {label}
  </span>,
]

/** The crumbs an ellipsis stands for: on every screen, and on a phone only. */
export interface CollapsedCrumbs {
  readonly hidden: readonly CollapsibleCrumb[]
  readonly phoneOnly: readonly CollapsibleCrumb[]
}

/**
 * What stands for the collapsed crumbs: an ellipsis that names them, or, with
 * `collapse: menu`, a button opening a menu of them, each going where its
 * crumb goes. The menu lists every crumb the reader's screen hides: the rows
 * only a phone hides are not drawn from 768px. Its code starts only once the
 * reader reaches for it, so a trail that fits the screen loads no menu.
 */
export function renderCollapsedCrumbs(
  crumbs: CollapsedCrumbs,
  collapse: 'ellipsis' | 'menu' | undefined,
  ctx: { readonly currentLang?: string; readonly languages?: Languages; readonly label: string }
): ReactElement {
  if (collapse !== 'menu') {
    return (
      <span
        data-slot="breadcrumb-ellipsis"
        className={BREADCRUMB_ELLIPSIS_CLASSES}
      >
        {ellipsisContent(ctx.label)}
      </span>
    )
  }
  const menu: Component = {
    type: 'dropdown-menu',
    triggerLabel: ctx.label,
    menuItems: [...crumbs.hidden, ...crumbs.phoneOnly].map((crumb) => ({
      label: crumb.label,
      ...(crumb.href === undefined ? {} : { action: { type: 'navigate', path: crumb.href } }),
    })),
  }
  const glyph = (
    <span
      key="glyph"
      aria-hidden="true"
      className="flex"
    >
      {renderIcon({ name: 'ellipsis', size: 16, 'aria-hidden': 'true' }, [])}
    </span>
  )
  const built = buildDropdownMenuProps({}, {}, menu, {
    currentLang: ctx.currentLang,
    languages: ctx.languages,
    renderedChildren: [glyph],
  })
  const rows = built.menuItems as readonly Record<string, unknown>[]
  const props = {
    ...built,
    menuItems: rows.map((row, index) =>
      index < crumbs.hidden.length ? row : { ...row, className: BREADCRUMB_PHONE_ONLY_CLASSES }
    ),
  }
  // Started by use (`island-mount-timing.ts`): the button stays pressable, and
  // its first press, replayed on the live trigger, opens the menu.
  return (
    <div
      data-island="dropdown-menu"
      data-island-wait="use"
      data-island-props={JSON.stringify(props)}
      className="flex"
    >
      <button
        type="button"
        className={BREADCRUMB_ELLIPSIS_TRIGGER_CLASSES}
      >
        {ellipsisContent(ctx.label)}
      </button>
    </div>
  )
}
