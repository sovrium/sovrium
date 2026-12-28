/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Follow a navigation address a config action produced — the ONE place an
 * island hands a substituted address to the browser.
 *
 * Every such address is built from config plus row data (`$record.<field>`),
 * and row data is whatever was imported, so it is a URL-valued sink fed by
 * visitor-influenced text. It therefore goes through {@link toSafeAssetUrl}
 * first: a same-origin absolute path or an `http(s)` URL is followed, anything
 * else (`javascript:`, `data:`, a relative path, the empty string) is not
 * followed at all — the caller reports the refusal, the browser never sees it.
 *
 * A page of the app is reached IN PLACE: the page's navigation swaps its main
 * region from the destination's partial, with no document load.
 * Only an address the navigation does not serve (another site, an API or an
 * asset, a page whose navigation is off) loads a document.
 *
 * A new tab is opened with `noopener,noreferrer`, so the destination gets no
 * `window.opener` handle on the page that opened it and no `Referer` header.
 */

import { toSafeAssetUrl } from '@/domain/kernel/url/asset-url-safety'
import { toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'

/** How the address is followed: the current tab, or a new one. */
export interface FollowAddressOptions {
  readonly openInNewTab?: boolean
}

/**
 * The request the page's navigation claims (`navigation/spa-nav-request.ts`
 * names it too): with a `url`, a move there; without one, this page drawn
 * again in place (`page-refresh.ts`). Which addresses it serves is the
 * navigation's to judge (`navigation/spa-nav-click.ts`, `servedRequest`).
 */
const NAVIGATE_EVENT = 'sovrium:admin-navigate'

/**
 * Hand `detail` to the page's navigation: `true` when a navigation runs on the
 * page and took it, a page it serves; anything else is the asker's to load.
 * A toast kept for the next document load is dropped by the navigation once
 * the page is drawn: the one on screen stays.
 */
export const askNavigation = (detail: { readonly url?: string; readonly quiet?: boolean }) =>
  typeof window !== 'undefined' &&
  !window.dispatchEvent(new CustomEvent(NAVIGATE_EVENT, { detail, cancelable: true }))

/**
 * Follow `address` when it is a safe web address: in place when the page's
 * navigation takes it, else by loading it. Returns `true` when the browser was
 * sent somewhere, `false` when the address was refused (or there is no browser
 * to send).
 */
export function followAddress(address: string, options: FollowAddressOptions = {}): boolean {
  return followDestination({ href: address }, options.openInNewTab)
}

/**
 * Follow a destination the navigation rule gave (`destinationOf`), once it
 * passes the canonical check every followed address takes: in a new tab when it
 * opens apart from the app or `newTab` asks for one, else in place when the
 * page's navigation takes it, else by loading it. `false` when there is no web
 * destination (or no browser to send).
 */
export function followDestination(
  to: { readonly href: string; readonly apart?: boolean } | undefined,
  newTab?: boolean
): boolean {
  const safe = toSafeAssetUrl(to?.href)
  if (safe === undefined || typeof window === 'undefined') return false
  if (to?.apart || newTab) window.open(safe, '_blank', 'noopener,noreferrer')
  else if (!askNavigation({ url: safe })) window.location.assign(safe)
  return true
}

/**
 * Load the document at `address`, a page of the app the server named, whatever
 * the page's navigation could do in place: for a write after which nothing the
 * page holds may stay (another organisation to work in). `false` when it is no
 * safe address.
 */
export function loadDocumentAt(address: unknown): boolean {
  const target = toSafeRedirectPath(address)
  if (target === undefined || typeof window === 'undefined') return false
  window.location.assign(target)
  return true
}

/**
 * Load this page's document again: the last resort of a refresh no navigation
 * could make in place (`page-refresh.ts`).
 */
export function loadPageAgain(): void {
  if (typeof window !== 'undefined') window.location.reload()
}
