/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The session cookie's name — one constant for the side that SETS it and the
 * side that recognises it.
 *
 * Better Auth names its session cookie `<cookiePrefix>.session_token`, with
 * `__Secure-` in front when secure cookies are on (every non-loopback bind).
 * The auth instance pins `advanced.cookiePrefix` to {@link AUTH_COOKIE_PREFIX},
 * and the request-credential predicate builds its match from the same
 * constant: were the two to drift, a signed-in request would carry a cookie
 * the predicate does not recognise, and the API would skip its session lookup
 * and answer it as anonymous.
 */

/** The `advanced.cookiePrefix` the auth instance is configured with. */
export const AUTH_COOKIE_PREFIX = 'better-auth'

/** The session cookie's base name, before any `__Secure-` / `__Host-` prefix. */
export const SESSION_COOKIE_NAME = `${AUTH_COOKIE_PREFIX}.session_token`

/** The browser-enforced name prefixes a cookie can carry in front of its name. */
const SECURITY_PREFIXES = ['', '__Secure-', '__Host-'] as const

const SESSION_COOKIE_NAMES: ReadonlySet<string> = new Set(
  SECURITY_PREFIXES.map((prefix) => `${prefix}${SESSION_COOKIE_NAME}`)
)

/** How many session cookies a `Cookie` header carries, under any of their names. */
const sessionCookieCountIn = (cookieHeader: string | undefined): number =>
  (cookieHeader ?? '').split(';').filter((pair) => {
    const separator = pair.indexOf('=')
    return separator !== -1 && SESSION_COOKIE_NAMES.has(pair.slice(0, separator).trim())
  }).length

/**
 * Whether a `Cookie` header carries the session cookie, under any of its
 * names. Matched by exact name: a language, consent or active-assignment
 * cookie is not a session, and neither is a cookie whose name merely CONTAINS
 * the session cookie's.
 */
export const hasSessionCookie = (cookieHeader: string | undefined): boolean =>
  sessionCookieCountIn(cookieHeader) > 0

const present = (value: string | undefined): boolean => (value ?? '') !== ''

/**
 * Whether a request, read through `header`, presents a credential the auth
 * library alone resolves: an `Authorization` header or an `x-api-key`, however
 * spelled (a `Headers` read ignores case), empty values counting as none, as
 * the auth library reads them.
 */
export const carriesKeyOrToken = (header: (name: string) => string | undefined): boolean =>
  present(header('authorization')) || present(header('x-api-key'))

/**
 * Whether a request, read through `header`, is carried by ONE session cookie
 * and nothing else a session could be resolved from: no `Authorization`
 * header, no `x-api-key`, and not a second session cookie under another name.
 * What a person's browser sends at work; a key, a bearer token, a visitor or a
 * request carrying two session cookies is not one. Told apart by the
 * credential the request carries, never by anything it says about itself.
 */
export const carriesOneSessionCookieOnly = (
  header: (name: string) => string | undefined
): boolean => sessionCookieCountIn(header('cookie')) === 1 && !carriesKeyOrToken(header)

/**
 * Whether a request, read through `header`, carries anything a session could
 * be resolved from: the session cookie (by name), an `Authorization` header or
 * an `x-api-key`. Presence only, never validity: checking a value is the
 * session lookup this predicate lets a caller skip. The ONE credential
 * predicate: the session lookup, the per-address ceiling, the page cache and
 * the instance's admission (which ranks a request carrying none with page
 * loads) all ask it, so they never disagree on who is a visitor.
 */
export const carriesCredentialHeader = (header: (name: string) => string | undefined): boolean =>
  hasSessionCookie(header('cookie')) || carriesKeyOrToken(header)

/** Whether a cookie name is one of the auth instance's own, under any security prefix. */
const isAuthCookieName = (name: string): boolean =>
  SECURITY_PREFIXES.some((prefix) => name.startsWith(`${prefix}${AUTH_COOKIE_PREFIX}.`))

/**
 * A `Cookie` header without the auth instance's cookies (the session token,
 * its cached data and chunks, the pending second step), every other cookie
 * kept as sent; `undefined` when none is left. What a request carrying no
 * credential would have sent.
 */
export const withoutAuthCookies = (cookieHeader: string | undefined): string | undefined => {
  const kept = (cookieHeader ?? '')
    .split(';')
    .map((pair) => pair.trim())
    .filter((pair) => {
      if (pair === '') return false
      const separator = pair.indexOf('=')
      return !isAuthCookieName((separator === -1 ? pair : pair.slice(0, separator)).trim())
    })
  return kept.length === 0 ? undefined : kept.join('; ')
}
