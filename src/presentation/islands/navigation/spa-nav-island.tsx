/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `admin-spa-nav` island — the operator console's content-only (SPA)
 * navigation over ONE region of its shell (US-ADMIN-DASHBOARD-SHELL-SPA). An
 * app's own pages do not mount it: their navigation is the client runtime's
 * `navigation` feature (`spa-nav-interceptor.ts`, `spa-nav-engine.ts`), which
 * needs no island.
 *
 * Progressive enhancement: links stay real `<a href>` (the page works without
 * JS — a full reload). When mounted, this island intercepts plain left-clicks
 * on same-origin links inside the console's mount and swaps ONLY the region
 * named by `regionId` via a content-only partial fetch, keeping everything
 * outside it mounted (the persistent sidebar + ⌘K palette).
 *
 * It also (a) routes navigation requests from other islands (the ⌘K palette)
 * through the same swap path (`spa-nav-request.ts`), (b) handles browser
 * back/forward by re-fetching + swapping on `popstate` (no pushState), and
 * (c) falls back to a full navigation on any answer that is not a partial or
 * on a fetch error (SPA-007).
 *
 * Its one optional prop, `regionId`, names the swapped region (default
 * `admin-surface-content`); the region node is kept and its children replaced.
 *
 * Renders nothing — it only wires document/window-level listeners. A PRIORITY
 * island so the click interceptor is live before the first nav click.
 */

import { type ReactElement } from 'react'
import { useSpaNavigation } from './spa-nav-controller'
import type { SpaRegion } from './spa-nav-swap'

/** The console's swap region — the default, so its shell marker needs no props. */
const DEFAULT_REGION_ID = 'admin-surface-content'

/** The island's props, as parsed from `data-island-props`. */
export interface SpaNavIslandProps {
  readonly regionId?: unknown
}

/** Read the region off the props, defaulting to the console's. */
function resolveRegion(props: SpaNavIslandProps): SpaRegion {
  const regionId =
    typeof props.regionId === 'string' && props.regionId !== '' ? props.regionId : DEFAULT_REGION_ID
  return { regionId, scope: 'mount' }
}

/** SPA-nav island — renders nothing; wires content-only navigation. */
export default function SpaNavIsland(props: SpaNavIslandProps): ReactElement | null {
  useSpaNavigation(resolveRegion(props))
  return null
}
