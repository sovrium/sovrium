/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether the request opening a page is a top-level document navigation of
 * the reader's own browser: a link she followed (from this app, another site
 * or a bookmark) or an address she typed. Only then are the page's own reads
 * the page's, and not the other site's: a script fetch (`cors`), a frame
 * (`iframe`) or a form post another site sends is never one. Nor is a load the
 * browser makes ahead of a click (a prefetch or a prerender): the browser opens
 * the page again when the reader follows the link. A request naming neither
 * header is not one either; it keeps its own headers.
 */
export const isTopLevelDocumentNavigation = (
  method: string,
  header: (name: string) => string | undefined
): boolean =>
  (method === 'GET' || method === 'HEAD') &&
  header('sec-fetch-mode') === 'navigate' &&
  header('sec-fetch-dest') === 'document' &&
  !isSpeculativeLoad(header)

/** Each token of a structured header list, its parameters dropped, lower-cased. */
const tokensOf = (value: string | undefined): readonly string[] =>
  (value ?? '')
    .split(/[,;]/)
    .map((part) => part.split('=')[0]?.trim().toLowerCase() ?? '')
    .filter((token) => token !== '')

/**
 * Whether the browser marks the load as speculative: `Sec-Purpose` naming
 * `prefetch` or `prerender` (`prefetch`, `prefetch;prerender`, with
 * parameters, in any case), or the older `Purpose: prefetch`.
 */
export const isSpeculativeLoad = (header: (name: string) => string | undefined): boolean =>
  tokensOf(header('sec-purpose')).some((token) => token === 'prefetch' || token === 'prerender') ||
  tokensOf(header('purpose')).includes('prefetch')

/** The marks of where a request came from, which a page's own read never relays. */
const VISITOR_PROVENANCE = [
  'origin',
  'sec-fetch-site',
  'sec-fetch-mode',
  'sec-fetch-dest',
  'sec-fetch-user',
]

/**
 * The headers of a read a page makes for itself, from `headers` as the
 * navigation that opened the page sent them: the reader's credential and
 * language kept, the navigation's origin marks replaced by the page's own (a
 * same-origin request), so a guard judges the read as the app reading itself.
 */
export const asPageOwnRead = (headers: Headers): Headers => {
  const own = new Headers(headers)
  VISITOR_PROVENANCE.forEach((name) => own.delete(name))
  own.set('sec-fetch-site', 'same-origin')
  return own
}
