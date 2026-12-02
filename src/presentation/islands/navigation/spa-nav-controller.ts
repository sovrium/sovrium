/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The navigation loop of the `spa-nav` island: the document click interceptor,
 * the navigation-request listener, `popstate`, and the swap → history →
 * announcement sequence each of them drives. Split from `spa-nav-island.tsx`
 * to keep the island under the eco `max-lines: 250` cap.
 */

import { useEffect, useRef } from 'react'
import { dispatch, subscribe } from '@/presentation/islands/runtime/event-bus'
import { hydrateSessionBindings } from '@/presentation/islands/runtime/session-resolver'
import {
  isCurrentDocument,
  isPlainLeftClick,
  resolveNavigableAnchor,
  servedRequest,
  withinMount,
} from './spa-nav-click'
import { runFullNavigation } from './spa-nav-leave'
import { ensureClientScript } from './spa-nav-partial'
import { leaveForSignIn, sessionHasEnded, showOfflineNotice } from './spa-nav-recovery'
import { subscribeSpaNavigation } from './spa-nav-request'
import {
  performSpaSwap,
  type SpaRegion,
  type SpaSwapOutcome,
  type SwapContext,
} from './spa-nav-swap'

/**
 * The island runtime and the client runtime, as this island reaches them. The
 * island runtime is imported dynamically: a static edge back to
 * `island-client` closes a cycle through its top-level `await` (see
 * {@link SwapContext}).
 */
const ISLAND_SWAP_CONTEXT: SwapContext = {
  islands: () => import('@/presentation/islands/island-client'),
  ensureClient: ensureClientScript,
  fillSession: (root) => hydrateSessionBindings(root),
}

/** Holds the in-flight nav AbortController so a rapid follow-up nav can cancel it. */
interface NavController {
  current: AbortController | undefined
}

/**
 * Drive an SPA navigation: swap content, then `pushState` (or fall back to a
 * full navigation if the partial was unavailable). On `popstate` the caller
 * passes `push: false` so history is not re-pushed.
 *
 * The pushed URL is the FINAL resolved URL the swap reports — which differs from
 * the requested URL when the server 302-redirected the partial (a bare object-page
 * path → its first object, Pass 1 item 1.5a), so the address bar tracks the
 * redirect rather than the bare path.
 */
async function navigate(
  url: string,
  push: boolean,
  controllerRef: NavController,
  region: SpaRegion
): Promise<void> {
  controllerRef.current?.abort()
  const controller = new AbortController()
  // eslint-disable-next-line no-param-reassign -- in-flight controller slot for rapid-click cancellation
  controllerRef.current = controller

  const outcome = await performSpaSwap(url, region, ISLAND_SWAP_CONTEXT, controller.signal)
  if (controller.signal.aborted) return
  if (!outcome.swapped) {
    if (!(await recover(outcome, url, controllerRef, region))) {
      runFullNavigation(outcome.fallbackUrl, url)
    }
    return
  }
  if (push) {
    window.history.pushState({ sovriumSpa: true }, '', outcome.url)
  }
  // Announce the completed navigation to the mounted chrome — the sidebar above
  // all, which is OUTSIDE the swapped region and therefore still carries the
  // server's mark for the page the reader has already left.
  //
  // AFTER `pushState`, never before: `sovrium:navigated`'s contract is that
  // `window.location` already names the new path when it fires, so subscribers
  // read the address bar rather than a payload that could disagree with it. On
  // the `popstate` path (`push: false`) the browser has already applied the new
  // location, so the same call is correct there too — and harmless, since a
  // subscriber that also listens for `popstate` re-derives the same answer.
  dispatch('sovrium:navigated', { path: window.location.pathname })
}

/** The path and query of `url`, resolved against this document. */
const pathOf = (url: string): string => {
  const parsed = new URL(url, window.location.href)
  return `${parsed.pathname}${parsed.search}`
}

/**
 * Answer a swap that did not happen the way the reader can act on, when the
 * console can (`spa-nav-recovery.ts`): offline keeps the shell and offers
 * Retry — and retries by itself once the browser is back online — and an ended
 * session leaves for sign-in with `next`. Returns `false` to fall back to the
 * full navigation, which is what an app's pages and every other refusal get.
 */
async function recover(
  outcome: Extract<SpaSwapOutcome, { readonly swapped: false }>,
  url: string,
  controllerRef: NavController,
  region: SpaRegion
): Promise<boolean> {
  if (region.scope !== 'mount' || outcome.refusal === undefined) return false
  if (outcome.refusal === 'unauthorized') {
    if (!(await sessionHasEnded())) return false
    leaveForSignIn(pathOf(url))
    return true
  }
  const retry = (): void => {
    window.removeEventListener('online', retry)
    void navigate(url, /* push */ true, controllerRef, region)
  }
  if (!showOfflineNotice(region.regionId, retry)) return false
  window.addEventListener('online', retry)
  return true
}

/**
 * A write whose answer names no table, on the console: its named parts are
 * drawn again in place (`runtime/apply-write-answer-drawn.ts`, loaded on the
 * first write), so a page holding no reading island, which never loads the
 * write runtime, shows what was written. An app's pages have their own
 * navigation for it (`spa-nav-regions.ts`).
 */
const followConsoleWrites = (): (() => void) =>
  subscribe('sovrium:crud-success', (detail) => {
    void import('@/presentation/islands/runtime/apply-write-answer-drawn')
      .then((drawn) => drawn.redrawAnnounced(detail))
      .catch(() => undefined)
  })

/** The part of a URL that identifies the DOCUMENT — everything but the fragment. */
const documentUrl = (): string => `${window.location.pathname}${window.location.search}`

/** Wire the global click interceptor, navigation-request listener, and popstate. */
export function useSpaNavigation(region: SpaRegion): void {
  const controllerRef = useRef<NavController>({ current: undefined })
  // The document currently shown, so a history event that moved only the
  // FRAGMENT can be told from one that moved the page.
  const shownRef = useRef<string>(documentUrl())
  const { regionId, scope } = region

  useEffect(() => {
    const controller = controllerRef.current
    const target: SpaRegion = { regionId, scope }

    /** Move to `address`, a page of the mount, noting it as the document shown. */
    const moveTo = (address: Pick<URL, 'href' | 'pathname' | 'search'>): void => {
      shownRef.current = `${address.pathname}${address.search}`
      void navigate(address.href, /* push */ true, controller, target)
    }

    const onClick = (event: MouseEvent): void => {
      if (!isPlainLeftClick(event)) return
      const anchor = resolveNavigableAnchor(event.target, withinMount)
      if (!anchor) return
      event.preventDefault()
      if (!isCurrentDocument(anchor)) moveTo(anchor)
    }

    // ─── A FRAGMENT CHANGE IS NOT A NAVIGATION ───────────────────────────
    //
    // Following an in-page `#anchor` is a SAME-DOCUMENT navigation, and the
    // browser fires this event for it. Re-entering `navigate` then re-fetched
    // the page the reader was already on and — via the swap's `scrollTop = 0`
    // — undid the scroll the browser had just performed. Net effect: following
    // the design-system rail put the fragment in the address bar and moved
    // nothing.
    //
    // The click interceptor's own exemption is not enough on its own: it stops
    // the SWAP-on-click, and this event still arrives afterwards. Both halves
    // are needed, and this is the one that also covers the back button moving
    // between two fragments of one page.
    const onPopState = (): void => {
      const shown = documentUrl()
      if (shown === shownRef.current) return
      shownRef.current = shown
      void navigate(window.location.href, /* push */ false, controller, target)
    }

    document.addEventListener('click', onClick)
    window.addEventListener('popstate', onPopState)
    // A read on the page answered 401: the console leaves for sign-in, carrying
    // where the reader was. An app's pages have no sign-in of the console's.
    const unsubscribeSessionEnded =
      scope === 'mount'
        ? subscribe('sovrium:session-ended', ({ path }) => leaveForSignIn(path))
        : () => undefined
    const unsubscribeWrites = scope === 'mount' ? followConsoleWrites() : () => undefined
    // A move to a page of the mount; a refresh of this page is not the console's.
    const unsubscribe = subscribeSpaNavigation((asked) => {
      const { url } = servedRequest(asked, withinMount) ?? {}
      if (url !== undefined) moveTo(new URL(url))
      return url !== undefined
    })

    return () => {
      document.removeEventListener('click', onClick)
      window.removeEventListener('popstate', onPopState)
      unsubscribe()
      unsubscribeSessionEnded()
      unsubscribeWrites()
      controller.current?.abort()
    }
  }, [regionId, scope])
}
