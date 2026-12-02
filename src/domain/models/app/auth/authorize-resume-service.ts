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
