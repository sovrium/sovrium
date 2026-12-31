/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The connection an OAuth access token was issued on, as `/mcp` reads it on
 * every call (`auth.ts`), and the client the call's ledger row names. The
 * reads are the `application/use-cases/auth/oauth-caller-standing.ts`
 * use-cases; a connection that cannot be read refuses the token (logged).
 */

import { Effect } from 'effect'
import {
  findOAuthClientRowId,
  readOAuthConnection,
  type ConnectionClaims,
  type OAuthConnectionReading,
} from '@/application/use-cases/auth/oauth-caller-standing'
import {
  connectionNamesItsOrganization,
  connectionOrganizationOf,
} from '@/domain/models/app/auth/oauth-connection-organization-service'
import { logError } from '@/infrastructure/logging/logger'
import { runDomainPromise } from '@/infrastructure/logging/request-effect'
import type { Context } from 'hono'

/**
 * The connection an OAuth access token was issued on, as one read finds it:
 * standing, with what it lets its client do now (`read` or `full`); `ended`;
 * or `unread`, when the consent could not be read.
 *
 * `ended` is final for the token: a consent given later than the token was
 * issued never covers it, so a token found ended stays ended until it expires.
 * `unread` is not: the next read may find it standing. Both refuse the token.
 */
export type OAuthConnectionState = OAuthConnectionReading | { readonly standing: 'unread' }

/**
 * {@link OAuthConnectionState} of the connection an OAuth access token was
 * issued on (the rule the profile endpoint and introspection judge a token by,
 * `auth/oauth-token-standing.ts`), in one
 * read of her consents. Read on every MCP call, so the person's change to the
 * access applies to the token the client already holds, and a refresh keeps
 * it. A token missing `sub`, `azp` or `iat`, or naming no organisation in an app
 * that serves them, stands on nothing (`ended`); a
 * consent that cannot be read is `unread` (logged).
 */
export const oauthConnectionStateFor = (
  c: Context,
  app: Parameters<typeof connectionNamesItsOrganization>[0],
  claims: Readonly<Record<string, unknown>> & ConnectionClaims
): Promise<OAuthConnectionState> =>
  !connectionNamesItsOrganization(app, connectionOrganizationOf(claims))
    ? Promise.resolve({ standing: 'ended' })
    : runDomainPromise(
        c,
        readOAuthConnection(claims).pipe(
          Effect.tapCause((cause) =>
            Effect.sync(() => logError('[oauth-standing] the connection read failed', cause))
          ),
          // effect-swallow: an unreadable connection refuses the token, the closed answer; the cause is logged above.
          Effect.orElseSucceed((): OAuthConnectionState => ({ standing: 'unread' }))
        )
      )

/**
 * The stored row id of the OAuth client an access token was issued to (its
 * `azp`), the id the tool-call ledger names a call's client by; `undefined`
 * when the token names none or the read fails (logged), so the call is still
 * served and the ledger names no client.
 */
export const oauthClientRowIdFor = (
  c: Context,
  claims: Readonly<Record<string, unknown>>
): Promise<string | undefined> => {
  const clientId = claims['azp']
  return typeof clientId !== 'string' || clientId === ''
    ? Promise.resolve(undefined)
    : runDomainPromise(
        c,
        findOAuthClientRowId(clientId).pipe(
          Effect.tapCause((cause) =>
            Effect.sync(() => logError('[oauth-standing] the token client read failed', cause))
          ),
          // effect-swallow: logged above; the call is served and its ledger row names no client rather than failing a caller whose token already stood.
          Effect.orElseSucceed((): string | undefined => undefined)
        )
      )
}
