/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The app's own origin, as a request it makes to itself is recognised.
 *
 * Only an EXACT origin is the app's own: the scheme, the host (lower-cased,
 * internationalised names in punycode, as URL parsing writes them) and the
 * effective port (443 or 80 when none is written) of `BASE_URL`. No
 * subdomain, suffix or prefix matches; a trailing dot is a different spelling
 * and does not match; an address with a user name or a password never
 * matches. A `BASE_URL` that is unset, does not parse, is not `http` or
 * `https`, or names a path other than `/` (or a query or a fragment) declares
 * no origin to recognise. Pure: the values are parameters.
 */

/** The origin `baseUrl` declares for in-process dispatch, or `undefined` when it declares none. */
export const ownOriginOf = (baseUrl: string | undefined): string | undefined => {
  const parsed = URL.parse((baseUrl ?? '').trim())
  return parsed !== null && declaresBareOrigin(parsed) ? parsed.origin : undefined
}

/** An `http(s)` address with no user name, password, path, query or fragment. */
const declaresBareOrigin = (parsed: Readonly<URL>): boolean =>
  (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
  parsed.username === '' &&
  parsed.password === '' &&
  parsed.pathname === '/' &&
  parsed.search === '' &&
  parsed.hash === ''

/** Whether `url` has exactly the origin `ownOrigin`, with no user name or password. */
export const isOwnOrigin = (
  url: string | Readonly<URL>,
  ownOrigin: string | undefined
): boolean => {
  if (ownOrigin === undefined) return false
  const parsed = typeof url === 'string' ? URL.parse(url) : url
  if (parsed === null) return false
  if (parsed.username !== '' || parsed.password !== '') return false
  return parsed.origin === ownOrigin
}
