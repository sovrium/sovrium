/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Click classification for content-only (SPA) navigation: which clicks are a
 * navigation the `spa-nav` island may take over, and which must reach the
 * browser untouched.
 *
 * The filters every scope shares live in {@link resolveNavigableAnchor}; what
 * differs between scopes is only the set of destinations a swap may serve,
 * passed in as a predicate — {@link withinMount} for the operator console; an
 * app's navigation interceptor (`spa-nav-interceptor.ts`) passes its own.
 */

import { isWithinMount } from '@/presentation/islands/runtime/mount-base-path'

/** Decides whether a same-origin anchor's destination is one this swap serves. */
export type AcceptsDestination = (url: URL, anchor: HTMLAnchorElement) => boolean

/**
 * Addresses an app's navigation never serves: the console, data, files, and
 * the short links (`/l/…`, a namespace no page may claim), whose every request
 * counts a click and leaves the app.
 */
const FULL_LOAD_PATH = /^\/(?:_admin|api|assets|l)(?:\/|$)/

/** A same-origin address an app's navigation serves: a page, not the console, data, files or a short link. */
export const isAppPath = (url: URL): boolean => !FULL_LOAD_PATH.test(url.pathname)

/** Whether a click is a plain left-click (no modifier / new-tab intent). */
export function isPlainLeftClick(event: MouseEvent): boolean {
  return (
    event.button === 0 &&
    !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.defaultPrevented)
  )
}

/** The parts of an address (an anchor, a URL) that say which document it is. */
type Address = Pick<URL, 'pathname' | 'search' | 'hash'>

/** Whether an anchor addresses the path and query of the page it sits on, whatever its fragment. */
const isSamePage = (anchor: Address): boolean =>
  anchor.pathname === location.pathname && anchor.search === location.search

/**
 * Whether an anchor addresses a fragment of the page it already sits on.
 *
 * ─── WHY THIS EXEMPTION EXISTS ─────────────────────────────────────────────
 *
 * An `href="#some-id"` resolves against the current document, so its
 * `pathname` IS the path being read — which made it indistinguishable from a
 * navigation to the interceptor, and it was preventDefault'd and re-fetched as
 * a partial. The browser then scrolled nothing.
 *
 * That went unnoticed for as long as no console page had an in-page anchor.
 * The design-system console's "On this page" rail is the first, because its
 * targets used to live inside an iframe and could not be plain anchors at all;
 * flattening the console made them ordinary fragment links and turned the
 * latent bug into a visible one (`[internal ref]` — following the rail
 * did nothing).
 *
 * `search` is compared as well as `pathname`: `?scheme=dark#tokens` from a page
 * without the parameter is a REAL navigation that happens to carry a fragment,
 * and handing it to the browser would drop the SPA swap.
 */
export function isSamePageFragment(anchor: HTMLAnchorElement): boolean {
  return anchor.hash !== '' && isSamePage(anchor)
}

/**
 * Whether an anchor addresses the document already on screen.
 *
 * ─── WHY A SAME-URL CLICK MUST NOT SWAP ────────────────────────────────────
 *
 * Clicking the sidebar entry for the surface you are already reading is an
 * ordinary gesture, and it used to run a FULL swap: re-fetch the identical
 * partial, unmount every island on the surface, replace the markup, re-mount.
 * Two things followed, both bad.
 *
 * The visible one is a race. A swap ends by pushing its resolved URL, so the
 * address bar is how anything downstream knows the swap landed — and on a
 * navigation to the same URL the address bar never changes. The swap is
 * therefore INVISIBLE while in flight, and a click that lands on the surface
 * before it completes is silently undone: the incoming markup replaces what
 * the reader just did. Crossing a tab strip is the sharp case, because the
 * strip switches panels client-side and the teardown takes its selection AND
 * the nested islands the selection had just mounted, leaving a panel with its
 * labels and no figures.
 *
 * The quiet one is waste: re-fetching a surface and mounting it again to arrive
 * at the surface already rendered is work whose entire output is what was
 * already on screen.
 *
 * So a click on the URL already shown is a no-op, which is what it already
 * means to the reader. The caller still calls `preventDefault` first, so the
 * browser's own reload is stopped too and the reader keeps everything they
 * have done since arriving — a tab selection above all.
 *
 * `hash` is deliberately NOT compared — a same-document fragment link is the
 * separate case {@link isSamePageFragment} handles, and it must keep reaching
 * the browser so the browser can scroll to it.
 */
export function isCurrentDocument(anchor: Address): boolean {
  return anchor.hash === '' && isSamePage(anchor)
}

/**
 * Resolve the anchor a click landed on, if it is one this swap may take over.
 *
 * Shared by every scope: a new-tab or download anchor, a cross-origin anchor
 * and a same-page fragment always reach the browser. What remains is handed to
 * `accepts`, which decides whether the destination is one this swap serves.
 */
export function resolveNavigableAnchor(
  target: EventTarget | null,
  accepts: AcceptsDestination
): HTMLAnchorElement | undefined {
  // A target that is no element (the document, a text node) has no `closest`.
  const anchor = (target as Partial<Pick<Element, 'closest'>> | null)?.closest?.('a')
  return anchor &&
    anchor.target !== '_blank' &&
    !anchor.hasAttribute('download') &&
    anchor.origin === location.origin &&
    !isSamePageFragment(anchor) &&
    accepts(new URL(anchor.href), anchor)
    ? anchor
    : undefined
}

/**
 * The console's scope: a destination inside the mount serving THIS document.
 *
 * Read off the DOM rather than a `/_admin` literal compiled into the bundle.
 * The bundle is built before any request and cannot know what served it;
 * asking the document is the only spelling that cannot disagree with the
 * server.
 */
export const withinMount = (url: URL): boolean => isWithinMount(url.pathname)

/**
 * Page chrome a content swap cannot carry: the record-bound layout sidebar and
 * the presence indicator, rendered by the page OUTSIDE its main region (the
 * engine's own `main-content`, the region every app page swaps). A page's own
 * banner and footer are carried: they arrive with its region and are put
 * around it (`spa-nav-shells.ts`).
 */
const OUTSIDE_REGION_CHROME =
  ':is([data-testid="page-sidebar"],[data-island="presence-indicator"]):not(#main-content *)'

/**
 * Whether the document on screen holds page chrome outside the swapped region.
 *
 * A swap replaces the region only, so leaving such a page by swapping would
 * keep its layout sidebar or its presence channel on a page that declares
 * neither. Its links are therefore left to the browser: the destination loads
 * in full and renders its own chrome — the client half of the rule whose server
 * half declines a partial for a destination that carries such chrome.
 */
export const holdsChromeOutsideRegion = (): boolean =>
  document.querySelector(OUTSIDE_REGION_CHROME) !== null

/** What a navigation is asked for: a move to `url`, or (no `url`) this page drawn again in place. */
export interface NavigationRequest {
  readonly url?: string | undefined
  readonly quiet?: boolean | undefined
}

/**
 * What a navigation serves of a request on the `sovrium:admin-navigate` event,
 * or `undefined` when it is not one of its pages, so the asker loads it itself.
 * A move is served only to an address of this origin that `serves` admits; a
 * `#fragment` of this very document is the browser's to scroll; the same path
 * and query is this page drawn again in place, a request naming no address,
 * which a request naming none already is.
 */
export function servedRequest<R extends NavigationRequest>(
  request: R,
  serves: (url: URL) => boolean
): R | NavigationRequest | undefined {
  if (request.url === undefined) return request
  // An address that does not parse throws here: the event goes unclaimed.
  const target = new URL(request.url, location.href)
  if (target.origin !== location.origin || !serves(target)) return undefined
  if (!isSamePage(target)) return { url: target.href }
  return target.hash ? undefined : {}
}
