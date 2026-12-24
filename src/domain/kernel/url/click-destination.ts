/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { toSafeContactAddress } from './contact-address-safety'
import { parseUrl } from './parse-url'

/**
 * Where a click that `navigate`s or `openUrl`s may send a reader, judged on the
 * server: the same rule the page's click enhancer applies in the browser
 * (`CLICK_DESTINATION_SOURCE`), so a card or an item served as a link leads
 * exactly where a button with the same click leads, and nowhere a button would
 * not. The enhancer's test holds the two to each other case for case.
 *
 *  - a path on this site (never `//…` or `/\…`, never a path that resolves to one);
 *  - an `http:` or `https:` address written with its `//`, with no user name or
 *    password in it, the scheme in any case;
 *  - a `mailto:` or `tel:` address the contact rule keeps (`toSafeContactAddress`:
 *    lower-case scheme, no bare query, nothing a mail or phone program cannot read);
 *  - a reference relative to the page (`#plans`, `?billing=annual`, `next`) that
 *    names no scheme and stays on the page's site.
 *
 * Anything else (`javascript:`, `data:`, a scheme hidden by a leading space or a
 * tab) is no destination. Answers the address as written, or `undefined`.
 */

/** An address that names a scheme. */
const NAMES_A_SCHEME = /^[a-z][a-z0-9+.-]*:/i

/** A web address written with its `//`. */
const WEB = /^https?:\/\//i

/** Any page of this site: a reference relative to it must stay on its origin. */
const PAGE = 'https://sovrium.invalid/page'

/** The origin a reference relative to this site resolves on. */
const PAGE_ORIGIN = parseUrl(PAGE)?.origin

/** Is `url`, parsed from an address naming a scheme, a web address a click may follow? */
const isWebAddress = (written: string, url: Readonly<URL>): boolean =>
  WEB.test(written) && /^https?:$/.test(url.protocol) && url.username === '' && url.password === ''

export const toSafeClickDestination = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || value === '') return undefined
  const contact = toSafeContactAddress(value)
  if (contact !== undefined) return contact
  const url = parseUrl(value, PAGE)
  if (url === undefined) return undefined
  const followed = NAMES_A_SCHEME.test(value)
    ? isWebAddress(value, url)
    : url.origin === PAGE_ORIGIN && url.pathname.charAt(1) !== '/'
  return followed ? value : undefined
}
