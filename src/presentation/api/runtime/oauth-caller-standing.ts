/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { accountStandsInAllowedDomains } from '@/domain/models/app/auth/allowed-email-domains-service'
import { networkAllows, networkRulesOf } from '@/domain/models/app/auth/network-access-service'
import { mustEnrol } from '@/domain/models/app/auth/two-factor-requirement-service'
import { getRequestClientIp } from '@/presentation/api/middleware/client-ip'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import type { Context } from 'hono'

/**
 * The app's access rules, applied to a caller authenticated with an OAuth
 * access token: on `/mcp` (`mcp/auth.ts`) and on the OAuth profile endpoint
 * (`auth/oauth-userinfo-standing.ts`).
 *
 * The account gate (`account-gate.ts`) judges every session cookie and API key
 * before any route, `/mcp` included, but it cannot judge an OAuth access token:
 * `getSession` does not resolve one, so the gate sees no account and lets the
 * request through. The token's subject is only known once the provider has
 * verified it. So the same two rules are applied by the endpoint, in the
 * gate's order, to the account as it is stored now:
 *
 * 1. Network access (`auth.networkAccess`), on the `api` surface: from an
 *    address the account's rules do not allow, the request is answered as the
 *    same request carrying no token would be (the provider's own challenge), so
 *    nothing tells the holder of a stolen token it is valid.
 * 2. Compulsory two-factor enrolment (`auth.twoFactor.required`): an account in
 *    scope with no confirmed second factor is answered the canonical 404, as
 *    the gate answers every other API request it holds.
 *
 * Before both, an account whose address `auth.allowedEmailDomains` does not
 * list is answered as the same request carrying no token, from any address.
 *
 * A token minted before either rule was declared, or refreshed from anywhere,
 * is judged the same way at every request.
 */

/** The stored account an access token names, as the role bridge read it. */
export interface OAuthSubjectRow {
  readonly role: string | null
  readonly twoFactorEnabled: boolean | null
  readonly email?: string | null
  readonly emailVerified?: boolean | null
}

/** The auth block's two rules, typed loosely: the caller holds a narrow app shape. */
type AccessRulesAuth = {
  readonly twoFactor?: unknown
  readonly networkAccess?: unknown
  readonly allowedEmailDomains?: unknown
}

/**
 * The answer for a verified OAuth caller the app's access rules refuse, or
 * `undefined` when the caller may go on. `answerWithoutToken` produces what
 * the same request carrying no token is answered.
 */
export const refusedOAuthCallerAnswer = async (
  c: Context,
  app: { readonly auth?: object },
  row: OAuthSubjectRow,
  answerWithoutToken: () => Promise<Response>
): Promise<Response | undefined> => {
  const auth = app.auth as AccessRulesAuth | undefined
  // An account outside `allowedEmailDomains`, or never proved, holds no credential, from anywhere.
  if (!accountStandsInAllowedDomains(auth, row)) return answerWithoutToken()
  const rules = networkRulesOf(auth)
  if (rules.length > 0 && !networkAllows(rules, row.role, 'api', getRequestClientIp(c))) {
    return answerWithoutToken()
  }
  return mustEnrol(auth, row) ? notFound(c, 'Not Found') : undefined
}

/**
 * The request as it would arrive with no credential: the same method and URL,
 * every header but `Authorization`, `x-api-key` and the cookies.
 */
export const withoutCredential = (request: Request): Request => {
  const headers = new Headers(request.headers)
  headers.delete('authorization')
  headers.delete('x-api-key')
  headers.delete('cookie')
  return new Request(request.url, { method: request.method, headers })
}
