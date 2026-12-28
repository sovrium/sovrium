/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The store reads that judge a caller holding an OAuth credential: the
 * account its token names, the session that authorised it, the connection it
 * was issued on, the client it was issued to, and whether a client is one
 * people connected.
 *
 * Each read REPORTS its failure. Every caller fails closed on it (or, for the
 * client budgets, counts the request as a stranger's), logging the cause:
 * that policy belongs to the door, `presentation/api/runtime/oauth-caller-standing.ts`
 * and its neighbours, never to the store.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { OAuthClientStandingRepository } from '@/application/ports/repositories/auth/oauth-client-standing-repository'
import { OAuthConnectionRepository } from '@/application/ports/repositories/auth/oauth-connection-repository'
import { OAuthServerRepository } from '@/application/ports/repositories/auth/oauth-server-repository'
import { connectionOrganizationOf } from '@/domain/models/app/auth/oauth-connection-organization-service'
import type { ConnectionAccess } from '@/domain/models/app/auth/oauth-connection-access-service'

/** The claims a connection is judged by. */
export interface ConnectionClaims {
  readonly sub?: unknown
  readonly azp?: unknown
  readonly iat?: unknown
  readonly organization?: unknown
}

/** The person, client and issue instant of a token; `undefined` when one is missing. */
const connectionKeyOf = (claims: ConnectionClaims) => {
  const { sub, azp, iat } = claims
  if (typeof sub !== 'string' || sub === '' || typeof azp !== 'string' || azp === '') {
    return undefined
  }
  if (typeof iat !== 'number' || !Number.isFinite(iat)) return undefined
  const organizationId = connectionOrganizationOf({ organization: claims.organization })
  return {
    connection: { userId: sub, clientId: azp, organizationId },
    issuedAt: new Date(iat * 1000),
  }
}

/** The connection a token was issued on, as one read of her consents finds it. */
export type OAuthConnectionReading =
  | { readonly standing: 'stands'; readonly access: ConnectionAccess }
  | { readonly standing: 'ended' }

const ENDED: OAuthConnectionReading = { standing: 'ended' }

/**
 * The connection an OAuth access token was issued on: standing, with what it
 * lets its client do now, or `ended`. A token missing `sub`, `azp` or `iat`
 * stands on nothing (`ended`).
 */
export const readOAuthConnection = Effect.fn('auth.read-oauth-connection')(function* (
  claims: ConnectionClaims
) {
  const key = connectionKeyOf(claims)
  if (key === undefined) return ENDED
  const repository = yield* OAuthConnectionRepository
  const access = yield* repository.connectionAccess(key.connection, key.issuedAt)
  const reading: OAuthConnectionReading =
    access === undefined ? ENDED : { standing: 'stands', access }
  return reading
})

/**
 * Whether the connection an OAuth access token was issued on still stands: its
 * person (`sub`) holds a consent for its client (`azp`), for the organisation it
 * names, given no later than the token was issued (`iat`). A token missing one of them stands on nothing.
 */
export const oauthConnectionStands = Effect.fn('auth.oauth-connection-stands')(function* (
  claims: ConnectionClaims
) {
  const key = connectionKeyOf(claims)
  if (key === undefined) return false
  const repository = yield* OAuthConnectionRepository
  return yield* repository.connectionStands(key.connection, key.issuedAt)
})

/** Whether an opaque access or refresh token stands on its connection, judged by its stored row. */
export const storedOAuthTokenStands = Effect.fn('auth.stored-oauth-token-stands')(function* (
  token: string
) {
  const repository = yield* OAuthConnectionRepository
  return yield* repository.storedTokenStands(token)
})

/** The stored row id of the OAuth client whose `client_id` is `clientId`, when one is stored. */
export const findOAuthClientRowId = Effect.fn('auth.find-oauth-client-row-id')(function* (
  clientId: string
) {
  const client = yield* (yield* OAuthConnectionRepository).findClient(clientId)
  return client?.clientRowId
})

/**
 * The stored account a token's subject names, with its role and standing, or
 * `undefined` when no account has the id. `findUserRole`, not `getUserRole`:
 * the absent ROW stays distinguishable from the absent ROLE.
 */
export const findTokenSubject = Effect.fn('auth.find-token-subject')(function* (subject: string) {
  const authRepository = yield* AuthRepository
  return yield* authRepository.findUserRole(subject)
})

/** How the session `sessionId` was opened (`'passkey'` for a passkey), when it records one. */
export const findSessionSignInMethod = Effect.fn('auth.find-session-sign-in-method')(function* (
  sessionId: string
) {
  const authRepository = yield* AuthRepository
  return yield* authRepository.findSessionSignInMethod(sessionId)
})

/** Whether people connected the metadata-document client `clientId`, as of now. */
export const isConnectedMetadataClient = Effect.fn('auth.is-connected-metadata-client')(function* (
  clientId: string
) {
  const standing = yield* OAuthClientStandingRepository
  return yield* standing.isConnectedMetadataClient(clientId, new Date())
})

/** The registered OAuth client whose `client_id` is `clientId`, whatever its state. */
export const findOAuthServerClient = Effect.fn('auth.find-oauth-server-client')(function* (
  clientId: string
) {
  const repository = yield* OAuthServerRepository
  return yield* repository.findClientByClientId(clientId)
})
