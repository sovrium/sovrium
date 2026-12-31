/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether the token a request presents still stands on its connection, as the
 * profile endpoint (`oauth-userinfo-standing.ts`) and token introspection
 * (`oauth-introspect-standing.ts`) judge it, by the rule `/mcp` applies
 * (`mcp/oauth-connection-standing.ts`). The reads are the
 * `application/use-cases/auth/oauth-caller-standing.ts` use-cases; a read that
 * fails refuses the token (logged), never lets it through.
 */

import { Effect } from 'effect'
import {
  oauthConnectionStands,
  storedOAuthTokenStands,
  type ConnectionClaims,
} from '@/application/use-cases/auth/oauth-caller-standing'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { logError } from '@/infrastructure/logging/logger'
import { runDomainPromise } from '@/infrastructure/logging/request-effect'
import type { Context } from 'hono'

/**
 * Whether the connection an OAuth access token was issued on still stands:
 * its person (`sub`) holds a consent for its client (`azp`) given no later
 * than the token was issued (`iat`). Disconnecting the client, a ban, a
 * password reset and the account's deletion each remove the consent, so the
 * client's outstanding tokens are refused on their next use, whether or not
 * the session they were minted in is still alive; a token issued before the
 * person connects the client again stays refused.
 *
 * A consent that cannot be read refuses the token (logged): the caller is
 * answered as an unauthenticated one, never let through.
 */
const oauthConnectionStandsFor = (c: Context, claims: ConnectionClaims): Promise<boolean> =>
  runDomainPromise(
    c,
    oauthConnectionStands(claims).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => logError('[oauth-standing] the connection read failed', cause))
      ),
      // effect-swallow: an unreadable connection refuses the token, the closed answer; the cause is logged above.
      Effect.orElseSucceed(() => false)
    )
  )

/**
 * The claims of a self-contained (JWT) access token, read without checking its
 * signature: the provider has just accepted it. `undefined` for an opaque
 * token.
 */
const selfContainedClaims = (token: string): Readonly<Record<string, unknown>> | undefined => {
  const parts = token.split('.')
  if (parts.length !== 3) return undefined
  const payload = parseJsonText(Buffer.from(parts[1]!, 'base64url').toString('utf8'))
  return typeof payload === 'object' && payload !== null
    ? (payload as Record<string, unknown>)
    : undefined
}

/**
 * Whether an opaque access or refresh token stands on its connection, judged
 * by the same rule as a self-contained one: the person and client its stored
 * row names, and the instant the row was created, against her consents. A row
 * that cannot be read, or names no person, refuses the token (the read failure
 * is logged); a client that skips consent holds no connection, and its token
 * stands on its row.
 */
const opaqueTokenStands = (c: Context, token: string): Promise<boolean> =>
  runDomainPromise(
    c,
    storedOAuthTokenStands(token).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => logError('[oauth-standing] the stored token read failed', cause))
      ),
      // effect-swallow: an unreadable token row refuses the token, the closed answer; the cause is logged above.
      Effect.orElseSucceed(() => false)
    )
  )

/**
 * Whether a token the provider has just accepted still stands on its
 * connection ({@link oauthConnectionStandsFor}). A self-contained (JWT) token
 * is judged by its claims; an opaque access or refresh token by its stored
 * row, which can outlive its connection (an ending stopped part way, or the
 * sign-in library's own consent deletion, which removes no token). Read by the
 * profile endpoint and by token introspection
 * (`auth/oauth-introspect-standing.ts`).
 */
export const presentedTokenStands = (c: Context, token: string): Promise<boolean> => {
  const claims = selfContainedClaims(token)
  return claims === undefined ? opaqueTokenStands(c, token) : oauthConnectionStandsFor(c, claims)
}
