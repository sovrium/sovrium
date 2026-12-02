/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Credential requests: a link an admin asks for, so that someone outside the
 * team authorises an app-scoped OAuth2 connection, before it expires (one hour
 * to seven days).
 *
 * The life of a request:
 *
 *  1. **Asked** (`createCredentialRequest`) by an admin who may edit
 *     operations: the presentation edge mints the secret (32 bytes of a
 *     CSPRNG) and hands this program its SHA256 only; the request row keeps
 *     the hash, the connection, the admin and the dates. The secret is
 *     answered once, in the link, and stored nowhere. The connection's earlier
 *     unused links are revoked: one link works at a time.
 *  2. **Read** (`findUsableCredentialRequest`, `usableCredentialRequestById`)
 *     whenever the link is opened, its button pressed or its consent comes
 *     back: an unused, unexpired request of THIS connection, whose asker is
 *     still an account that is not banned and may edit operations. Reading
 *     writes nothing, so a mail scanner fetching the link uses nothing up.
 *  3. **Completed** (`completeCredentialRequest`) at the callback, once the
 *     code is exchanged: one compare-and-set claims the request, and only the
 *     claim that wins stores the token, through the same writer as an admin's
 *     own consent (`persistConnectionToken`); a store that fails gives the
 *     claim back. A consent abandoned, refused or failing leaves the request
 *     usable until it expires. The link's road reads the connection's row; it
 *     never creates it.
 *  4. **Swept** (`sweepExpiredCredentialRequests`) once expired: deleted in
 *     bounded batches, earliest expiry first.
 *
 * The audit trail records a request created, completed, expired unused and
 * revoked, naming the connection, never the secret.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { ConnectionCredentialRequestRepository } from '@/application/ports/repositories/connections/connection-credential-request-repository'
import { ConnectionTokenRepository } from '@/application/ports/repositories/connections/connection-token-repository'
import { emitAuditEvent } from '@/application/use-cases/admin/audit-log-emit'
import { resolveActor } from '@/application/use-cases/admin/resolve-actor'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import { accountStandsInAllowedDomains } from '@/domain/models/app/auth/allowed-email-domains-service'
import { canEditOperations, type AdminRoleResolvable } from '@/domain/models/app/auth/roles'
import { logError } from '@/infrastructure/logging/logger'
import {
  lookupConnectionId,
  persistConnectionToken,
  resolveConnectionId,
} from './connection-tokens'
import type { ConnectionDef } from './connection-definition'
import type { IssuedCredential } from './connection-tokens'
import type { LiveCredentialRequest } from '@/application/ports/repositories/connections/connection-credential-request-repository'
import type { Actor } from '@/domain/models/api/admin/envelope/actor'

/** The system, as the actor of what no person did (a completion from a link, a sweep). */
const SYSTEM_ACTOR: Actor = { id: null, type: 'system', role: 'system' }

/** One audit entry about a request of `connection`; a failure to record it is logged, never raised. */
const auditRequest = (input: {
  readonly action: string
  readonly actor: Actor
  readonly requestId: string
  readonly connection: string
  readonly details?: Readonly<Record<string, unknown>>
}) =>
  emitAuditEvent({
    action: input.action,
    actor: input.actor,
    resourceId: input.connection,
    resourceName: input.connection,
    severity: 'info',
    result: 'success',
    metadata: { requestId: input.requestId, ...input.details },
  })

/** A request recorded: its id, and whether the connection holds a token now. */
export interface CreatedCredentialRequest {
  readonly id: string
  readonly replacesConnected: boolean
}

/**
 * Record a request for `conn` by the admin `createdBy`, keeping the secret's
 * hash only, and audit it as hers; the connection's earlier unused links are
 * revoked, each audited as such.
 */
export const createCredentialRequest = Effect.fn('connections.create-credential-request')(
  function* (input: {
    readonly conn: ConnectionDef
    readonly createdBy: string
    readonly secretHash: string
    readonly expiresAt: Date
  }) {
    const connectionId = yield* resolveConnectionId(input.conn)
    const held = yield* (yield* ConnectionTokenRepository).findAppSummary({ connectionId })
    const { id, revoked } = yield* (yield* ConnectionCredentialRequestRepository).replaceUnused({
      connectionId,
      secretHash: input.secretHash,
      createdBy: input.createdBy,
      expiresAt: input.expiresAt,
      now: new Date(),
    })
    yield* Effect.forEach(
      revoked,
      (requestId) =>
        auditRequest({
          action: AUDIT_ACTIONS.CONNECTION_CREDENTIAL_REQUEST_REVOKED,
          actor: SYSTEM_ACTOR,
          requestId,
          connection: input.conn.name,
        }),
      { discard: true }
    )
    const actor = yield* resolveActor(input.createdBy).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => logError('[connections] credential request actor not read', cause))
      ),
      // effect-swallow: logged above; the entry still records who asked, by id.
      Effect.orElseSucceed((): Actor => ({ id: input.createdBy, type: 'user', role: 'admin' }))
    )
    const action = AUDIT_ACTIONS.CONNECTION_CREDENTIAL_REQUEST_CREATED
    yield* auditRequest({ action, actor, requestId: id, connection: input.conn.name })
    return { id, replacesConnected: held !== undefined } satisfies CreatedCredentialRequest
  }
)

/** A request that still works, and the admin who asked for it. */
export interface UsableCredentialRequest {
  readonly id: string
  readonly askedBy: string
}

/** What judging an asker reads of the app: its roles, and its allowed email domains. */
type AskerApp = AdminRoleResolvable & {
  readonly auth?: { readonly allowedEmailDomains?: unknown }
}

/**
 * Whether the admin `askedBy` may still ask for links: an account that exists,
 * is not banned, stands under `auth.allowedEmailDomains` (its address on a
 * listed domain and proved, when the app lists domains) as every credential
 * holder must, and may edit operations. An erased asker (`null`) may not.
 */
const askerMayStillAsk = (askedBy: string | null, app: AskerApp) =>
  Effect.gen(function* () {
    if (askedBy === null) return false
    const auth = yield* AuthRepository
    if (!(yield* auth.isActiveUser(askedBy))) return false
    if (!accountStandsInAllowedDomains(app.auth, yield* auth.findUserRole(askedBy))) return false
    return canEditOperations(yield* getUserRole(askedBy, app), app)
  })

/** The request read, when it still works and its asker may still ask. */
const usableWhenAskerMay = (row: LiveCredentialRequest | undefined, app: AskerApp) =>
  Effect.gen(function* () {
    if (row === undefined) return undefined
    if (!(yield* askerMayStillAsk(row.createdBy, app))) return undefined
    return { id: row.id, askedBy: row.createdBy ?? '' } satisfies UsableCredentialRequest
  })

/**
 * The request whose secret hashes to `secretHash`, for `conn`, while it still
 * works: unused, unexpired, and asked by an admin who may still ask. Answers
 * `undefined` for every other link alike. Writes nothing.
 */
export const findUsableCredentialRequest = Effect.fn('connections.find-usable-credential-request')(
  function* (input: {
    readonly conn: ConnectionDef
    readonly secretHash: string
    readonly now: Date
    readonly app: AskerApp
  }) {
    const connectionId = yield* lookupConnectionId(input.conn)
    if (connectionId === undefined) return undefined
    const row = yield* (yield* ConnectionCredentialRequestRepository).findLiveByHash({
      connectionId,
      secretHash: input.secretHash,
      now: input.now,
    })
    return yield* usableWhenAskerMay(row, input.app)
  }
)

/** The request `id` while it still works, as {@link findUsableCredentialRequest} judges it. */
export const usableCredentialRequestById = Effect.fn('connections.usable-credential-request-by-id')(
  function* (input: { readonly id: string; readonly now: Date; readonly app: AskerApp }) {
    const row = yield* (yield* ConnectionCredentialRequestRepository).findLiveById({
      id: input.id,
      now: input.now,
    })
    return yield* usableWhenAskerMay(row, input.app)
  }
)

/**
 * Complete the request with the credential its consent produced: claim it by
 * compare-and-set, then store the credential as the connection's shared token
 * and audit the completion. A claim that loses (another consent completed
 * first, or the link expired meanwhile) stores nothing: the credential is
 * discarded and the answer is `'lost'`.
 *
 * `account` is the provider account that now backs the connection, when the
 * token response names one.
 */
export const completeCredentialRequest = Effect.fn('connections.complete-credential-request')(
  function* (input: {
    readonly conn: ConnectionDef
    readonly request: UsableCredentialRequest
    readonly credential: IssuedCredential
    readonly account: string | undefined
    readonly now: Date
  }) {
    const connectionId = yield* lookupConnectionId(input.conn)
    if (connectionId === undefined) return 'lost' as const
    const held = yield* (yield* ConnectionTokenRepository).findAppSummary({ connectionId })
    const requests = yield* ConnectionCredentialRequestRepository
    const claim = { id: input.request.id, now: input.now }
    if (!(yield* requests.claim(claim))) return 'lost' as const
    // A store that fails gives the claim back: the link stays usable.
    yield* persistConnectionToken({
      conn: input.conn,
      scope: 'app',
      userId: input.request.askedBy,
      credential: input.credential,
    }).pipe(
      Effect.onError(() =>
        requests.release({ id: claim.id, usedAt: claim.now }).pipe(
          Effect.tapCause((cause) =>
            Effect.sync(() =>
              logError('[connections] credential request claim not released', cause)
            )
          ),
          // effect-swallow: logged above; the store's own failure is what the caller sees.
          Effect.ignore
        )
      )
    )
    yield* auditRequest({
      action: AUDIT_ACTIONS.CONNECTION_CREDENTIAL_REQUEST_COMPLETED,
      actor: SYSTEM_ACTOR,
      requestId: input.request.id,
      connection: input.conn.name,
      details: {
        askedBy: input.request.askedBy,
        replaced: held !== undefined,
        ...(input.account === undefined ? {} : { account: input.account }),
      },
    })
    return 'completed' as const
  }
)

/** The most requests one sweep deletes per batch, and the most batches per sweep. */
const SWEEP_BATCH = 500
const SWEEP_BATCHES = 10

/**
 * Delete the requests expired at `now`, in at most {@link SWEEP_BATCHES}
 * batches of {@link SWEEP_BATCH}, each unused one audited as expired by the
 * system: answers how many it deleted. A sweep that leaves some for the next
 * one stays bounded.
 */
export const sweepExpiredCredentialRequests = Effect.fn(
  'connections.sweep-expired-credential-requests'
)(function* (input: { readonly now: Date }) {
  const repo = yield* ConnectionCredentialRequestRepository
  const batches = Array.from({ length: SWEEP_BATCHES }, (_unused, index) => index)
  return yield* Effect.reduce(
    batches,
    () => 0,
    (deleted: number, index: number) =>
      deleted < index * SWEEP_BATCH
        ? Effect.succeed(deleted)
        : repo.deleteExpired({ now: input.now, limit: SWEEP_BATCH }).pipe(
            Effect.tap((swept) =>
              Effect.forEach(
                swept.filter((row) => !row.used),
                (row) =>
                  auditRequest({
                    action: AUDIT_ACTIONS.CONNECTION_CREDENTIAL_REQUEST_EXPIRED,
                    actor: SYSTEM_ACTOR,
                    requestId: row.id,
                    connection: row.connection,
                  }),
                { discard: true }
              )
            ),
            Effect.map((swept) => deleted + swept.length)
          )
  )
})
