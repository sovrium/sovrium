/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Connection Credential Request Repository Port.
 *
 * The `system.connection_credential_requests` table: the links an admin
 * asks for, so that someone outside the team authorises an app-scoped OAuth2
 * connection. The repository never sees a link's secret, only its SHA256
 * (`secretHash`, unique): the secret is shown once to the admin and kept
 * nowhere.
 *
 * Implementation: `connection-credential-request-repository-live.ts`.
 */

import { Context, Data } from 'effect'
import type { Effect } from 'effect'

export class ConnectionCredentialRequestDatabaseError extends Data.TaggedError(
  'ConnectionCredentialRequestDatabaseError'
)<{
  readonly cause: unknown
}> {}

/** A request the expiry sweep removed: no secret, nothing about the link. */
export interface SweptCredentialRequest {
  readonly id: string
  /** The name of the connection it was for. */
  readonly connection: string
  /** Whether a completed consent had used it before it expired. */
  readonly used: boolean
}

/** A request that still works: unused, unexpired, and who asked for it (`null` once erased). */
export interface LiveCredentialRequest {
  readonly id: string
  readonly createdBy: string | null
}

export class ConnectionCredentialRequestRepository extends Context.Service<
  ConnectionCredentialRequestRepository,
  {
    /**
     * Record a request, revoking the connection's requests that are unused and
     * unexpired at `now` (the links the new one replaces), in one transaction
     * that locks the connection's row first: of two asks arriving together,
     * the second revokes the first's link, so one link stays live. Answers the
     * new request's id and the ids revoked.
     */
    readonly replaceUnused: (input: {
      readonly connectionId: string
      readonly secretHash: string
      readonly createdBy: string
      readonly expiresAt: Date
      readonly now: Date
    }) => Effect.Effect<
      { readonly id: string; readonly revoked: readonly string[] },
      ConnectionCredentialRequestDatabaseError
    >

    /**
     * The request whose secret hashes to `secretHash`, for the connection
     * `connectionId`, while it is unused and unexpired at `now`; `undefined`
     * for an unknown, used or expired link, or one of another connection,
     * alike. Reads only: nothing is used up.
     */
    readonly findLiveByHash: (input: {
      readonly connectionId: string
      readonly secretHash: string
      readonly now: Date
    }) => Effect.Effect<LiveCredentialRequest | undefined, ConnectionCredentialRequestDatabaseError>

    /** The request `id` while it is unused and unexpired at `now`, else `undefined`. */
    readonly findLiveById: (input: {
      readonly id: string
      readonly now: Date
    }) => Effect.Effect<LiveCredentialRequest | undefined, ConnectionCredentialRequestDatabaseError>

    /**
     * Use the request `id`, once: one conditional UPDATE stamping `usedAt`
     * only while the request is unused and unexpired, so of two consents
     * completing from one link exactly one claims it. Answers whether this
     * call did.
     */
    readonly claim: (input: {
      readonly id: string
      readonly now: Date
    }) => Effect.Effect<boolean, ConnectionCredentialRequestDatabaseError>

    /**
     * Give back the claim `claim` made at `usedAt` on the request `id`, when
     * storing the token it was claimed for failed: the request is unused again
     * (one conditional UPDATE on that very stamp), so a failed store never
     * uses the link up.
     */
    readonly release: (input: {
      readonly id: string
      readonly usedAt: Date
    }) => Effect.Effect<void, ConnectionCredentialRequestDatabaseError>

    /**
     * Delete at most `limit` requests expired at `now`, earliest expiry
     * first (read through the `expires_at` index); answers those deleted.
     */
    readonly deleteExpired: (input: {
      readonly now: Date
      readonly limit: number
    }) => Effect.Effect<readonly SweptCredentialRequest[], ConnectionCredentialRequestDatabaseError>
  }
>()('ConnectionCredentialRequestRepository') {}
