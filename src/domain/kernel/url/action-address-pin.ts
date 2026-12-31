/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where a request an action sends may go: A REQUEST GOES WHERE THE AUTHOR WROTE.
 *
 * An action's address is the config's. It reaches this app (a path, a query),
 * or another site only when the config itself names that site, scheme and host
 * written out before anything is filled in. Kept free of imports, so a browser
 * runtime that only checks an address adopts it without a payload.
 */

/**
 * An absolute `http(s)` address whose scheme and host are written in the config
 * itself: the authority holds no `$` token (nor a `\`), and ends at a `/`, `?`,
 * `#` or the end of the text. Whatever is later filled in lands after that
 * authority, so it can never choose the site.
 */
export const CONFIG_OWNED_ABSOLUTE = /^https?:\/\/[^/?#\\$]+(?:[/?#]|$)/i

/** An address that names a site of its own: a scheme, or a `//` authority in any spelling. */
const NAMES_A_SITE = /^(?:[a-z][\w+.-]*:|[/\\]{2})/i

/**
 * What an action's address becomes when a value filled into it was refused: an
 * address {@link goesWhereWritten} refuses and no request can be sent to, so the
 * action fails as a failed request does.
 */
export const REFUSED_ACTION_URL = 'refused:'

/**
 * Does `address` stay on this app's own site? It names no scheme and no
 * authority, once the whitespace and control characters an address parser
 * drops are set aside.
 */
export const staysOnThisSite = (address: string): boolean =>
  !NAMES_A_SITE.test(address.replace(/[\s\p{Cc}]/gu, ''))

/**
 * May a request be sent to `address`? It stays on this site, or the config
 * names its site itself ({@link CONFIG_OWNED_ABSOLUTE}). Asked of an address as
 * the config wrote it, and again of the address about to be requested.
 */
export const goesWhereWritten = (address: string): boolean =>
  CONFIG_OWNED_ABSOLUTE.test(address.trim()) || staysOnThisSite(address)
