/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The OAuth authorize request a sign-in page can be opened with.
 *
 * When the app is an OAuth provider, its authorize endpoint sends a signed-out
 * browser to the sign-in page with the request in the address, signed by the
 * server: `sig`, its lifetime `exp`, and the bookkeeping parameters `ba_*`. A
 * reader who opens that page already signed in (she signed in in another tab)
 * is sent back to the authorize endpoint, which checks the client, its return
 * address and the code challenge again, and goes on to the consent screen.
 */

/** The parameters the server adds when it signs an authorize request. */
const SIGNATURE_PARAMS: ReadonlySet<string> = new Set(['sig', 'exp', 'ba_iat', 'ba_pl', 'ba_param'])

/** The endpoint that continues an authorize request, on this app. */
const AUTHORIZE_PATH = '/api/auth/oauth2/authorize'

/**
 * The `prompt` values the authorize endpoint answers a signed-in reader with
 * this sign-in page again: `login`, and `create` (no sign-up page is set).
 */
const SIGN_IN_AGAIN_PROMPTS: ReadonlySet<string> = new Set(['login', 'create'])

/**
 * Whether the request makes the authorize endpoint send a signed-in reader
 * back to this page: a `prompt` it reads as sign in again (split on spaces
 * and trimmed, as the endpoint reads it), or a `max_age`, which this page
 * cannot judge (it does not know when the session began) and which the
 * endpoint answers with this page when the session is older. Sending her on
 * would only bring her back, and again, without end.
 */
const asksToSignInAgain = (query: Readonly<Record<string, string>>): boolean =>
  query['max_age'] !== undefined ||
  (query['prompt'] ?? '').split(' ').some((value) => SIGN_IN_AGAIN_PROMPTS.has(value.trim()))

/** Whether a page's query carries an authorize request the server signed. */
export const carriesAuthorizeRequest = (
  query: Readonly<Record<string, string>> | undefined
): boolean => query?.['sig'] !== undefined && query['client_id'] !== undefined

/**
 * The authorize address that continues the request in `query` for a reader
 * already signed in, or `undefined` when there is none to continue: no signed
 * request, a request past its lifetime, or one the endpoint would answer with
 * this page again (`prompt=login`, `prompt=create`, a `max_age`).
 *
 * The address is a fixed path on this app: nothing in the query can make it
 * name another site, and the endpoint it names checks the request again.
 */
export function authorizeResumePath(
  query: Readonly<Record<string, string>> | undefined,
  nowMs: number
): string | undefined {
  if (query === undefined || !carriesAuthorizeRequest(query)) return undefined
  if (asksToSignInAgain(query)) return undefined
  const expires = Number(query['exp'])
  if (!Number.isFinite(expires) || expires * 1000 < nowMs) return undefined
  const request = new URLSearchParams(
    Object.entries(query).filter(([key]) => !SIGNATURE_PARAMS.has(key))
  )
  return `${AUTHORIZE_PATH}?${request.toString()}`
}

/**
 * The key a way back left in a mailed link (a sign-in link, an address
 * confirmation) carries the page's signed authorize request under: the same
 * signed query Better Auth's sign-in endpoints take as `oauth_query`, encoded
 * as one value so it cannot mix with the way back's own query.
 *
 * The server takes it out of the way back when the link is followed, checks
 * its signature and lifetime again, and continues the request only when both
 * hold; the browser never reads it (`mailed-authorize-request.ts`).
 */
export const MAILED_REQUEST_PARAM = 'oauth_query'

/**
 * `path` (a same-origin way back) carrying the signed request `request` for a
 * mailed link, or `path` itself when there is none.
 */
export const withMailedRequest = (path: string, request: string | undefined): string =>
  request === undefined
    ? path
    : // Into the query, ahead of any fragment: after a `#` the server would never see it.
      path.replace(
        /^[^#]*/,
        (head) =>
          `${head}${head.includes('?') ? '&' : '?'}${MAILED_REQUEST_PARAM}=${encodeURIComponent(request)}`
      )

/**
 * The signed authorize request a mailed way back carries, and that way back
 * without it. `path` is a path or an absolute address on this app.
 */
export function takeMailedRequest(
  path: string,
  origin: string
): { readonly request: string | undefined; readonly path: string } {
  const url = new URL(path, origin)
  const request = url.searchParams.get(MAILED_REQUEST_PARAM)
  // A way back carrying none stays exactly as written: its fragment, and its query as spelled.
  if (request === null) return { request: undefined, path }
  url.searchParams.delete(MAILED_REQUEST_PARAM)
  const rest =
    url.origin === new URL(origin).origin ? `${url.pathname}${url.search}${url.hash}` : url.href
  return { request: request === '' ? undefined : request, path: rest }
}

/**
 * `loginPage` with a signed authorize request spread into its address, as the
 * authorize endpoint itself sends it there, so the forms on that page send it
 * back (a second step owed after a mailed link).
 */
export const withAuthorizeRequestSpread = (loginPage: string, request: string): string =>
  `${loginPage}${loginPage.includes('?') ? '&' : '?'}${new URLSearchParams(request).toString()}`

/**
 * The authorize address continuing the signed request `request` (a query
 * string, its repeated parameters kept), with the same refusals as
 * {@link authorizeResumePath}. The caller has checked the signature.
 */
export function authorizeResumePathOf(request: string, nowMs: number): string | undefined {
  const params = new URLSearchParams(request)
  const query = Object.fromEntries(params)
  if (!carriesAuthorizeRequest(query) || asksToSignInAgain(query)) return undefined
  const expires = Number(query['exp'])
  if (!Number.isFinite(expires) || expires * 1000 < nowMs) return undefined
  const kept = new URLSearchParams([...params].filter(([key]) => !SIGNATURE_PARAMS.has(key)))
  return `${AUTHORIZE_PATH}?${kept.toString()}`
}
