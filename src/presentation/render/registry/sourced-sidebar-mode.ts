/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Component } from '@/domain/models/app/pages/components'

/** An entry needing the bundle: one that EXPANDS, or one whose badge is fetched. */
function itemNeedsIsland(item: unknown): boolean {
  if (typeof item !== 'object' || item === null) return false
  const { badge, children, source } = item as {
    badge?: unknown
    children?: unknown
    source?: unknown
  }
  // A disclosure's toggle is inert without JavaScript: the server renders the
  // button and the open-on-arrival state, but nothing can OPEN it afterwards.
  //
  // TOP-LEVEL items only, and that stays correct now that a sub-entry may hold
  // a list of its own. A third level is ALWAYS OPEN and carries no toggle, so it
  // needs nothing hydrated for its own sake — and it can only exist inside a
  // sub-entry, which can only exist inside a top-level `children`, so this
  // already returned `true` before reaching it. There is no arrangement in which
  // a nested list mounts a control whose script was never injected.
  if (children !== undefined || source !== undefined) return true
  // A LITERAL badge is server-rendered; only the endpoint-backed form needs
  // the bundle, so a sidebar of static markers stays fully SSR.
  return typeof badge === 'object' && badge !== null
}

/**
 * True when a `sidebar` mounts an island — a group whose entries are FETCHED
 * (`sidebar-groups`), an entry whose badge is a fetched count (`sidebar-badge`),
 * an entry that EXPANDS (`sidebar-disclosure`), a collapsible group, or a
 * sidebar folding into a drawer below a breakpoint (`sidebar-drawer`).
 * In-page navigation is not a sidebar island: every app page takes part, and
 * its interceptor ships in the client runtime, not in the island bundle. Nor is
 * the current-entry mark: the server draws it, and the body-end enhancer script
 * moves it after an in-page move (`render/scripts/sidebar-current-mark-script.ts`).
 *
 * `sidebar` is deliberately NOT in `ISLAND_COMPONENT_TYPES`: a sidebar with
 * authored-only groups and no disclosures is entirely server-rendered, and
 * listing the type would build the island bundle — and inject its hydration
 * `<script>` — for it as well.
 *
 * Shared by the TWO call-sites that must agree, exactly as `isListIslandMode`
 * is: the page renderer's `selfNeedsIslands` (BUILD the bundle) and
 * `PageIslandDetection`'s `itemSelfNeedsIslands` (INJECT the script). If they
 * diverge, the bundle is built with no script tag (the toggle renders and does
 * nothing when clicked) or the script tag 404s.
 */
export function isSourcedSidebar(component: Component): boolean {
  if (component.type !== 'sidebar') return false
  const { groups, drawer } = component as { groups?: unknown; drawer?: unknown }
  // Checked before `groups`: a drawer folds whatever the sidebar holds, authored
  // children included, and its menu button opens nothing without the island.
  if (drawer !== undefined) return true
  if (!Array.isArray(groups)) return false
  return groups.some((group: unknown) => {
    if (typeof group !== 'object' || group === null) return false
    const { source, items, collapsible } = group as {
      source?: unknown
      items?: unknown
      collapsible?: unknown
    }
    // A collapsible group's label is a button that opens nothing without the
    // `collapsible` enhancement island.
    if (source !== undefined || collapsible === true) return true
    return Array.isArray(items) && items.some(itemNeedsIsland)
  })
}
