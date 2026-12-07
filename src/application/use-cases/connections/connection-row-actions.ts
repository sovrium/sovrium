/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The store reads and writes behind the console's connection actions
 * (authorize, callback, disconnect), addressed by a `system.connections` row's
 * id or name. Each failure is a {@link ConnectionStoreError} naming the call
 * that broke; the route decides what the caller is answered.
 */

import { Effect } from 'effect'
import { ConnectionRepository } from '@/application/ports/repositories/connections/connection-repository'
import {
  ConnectionTokenRepository,
  type ConnectionUserSummary,
} from '@/application/ports/repositories/connections/connection-token-repository'
import { ConnectionStoreError } from './errors'

/** A `system.connections` row as the store answers it. */
export type ConnectionRow = Record<string, unknown>

/** The runtime connection row with this id or name, or `undefined`. */
export const findConnectionRow = (key: {
  readonly by: 'id' | 'name'
  readonly value: string
}): Effect.Effect<ConnectionRow | undefined, ConnectionStoreError, ConnectionRepository> =>
  Effect.gen(function* () {
    const connRepo = yield* ConnectionRepository
    const op = key.by === 'id' ? connRepo.findById(key.value) : connRepo.findByName(key.value)
    return yield* op.pipe(
      Effect.mapError((cause) => new ConnectionStoreError({ operation: `find_${key.by}`, cause }))
    )
  }).pipe(Effect.withSpan('connections.find-connection-row'))

/**
 * Persist a freshly exchanged token (encrypted at rest) for the connection row
 * `connectionId` into the store its scope dictates — the SHARED row for `app`
 * scope (the default), the operator's own row for `user` scope.
 * `expiresInSeconds` is counted from now.
 *
 * `app` scope writes no per-user row on purpose: `connection_tokens.user_id`
 * is `ON DELETE cascade`, so filing a company-wide credential under the
 * operator who happened to click Connect makes offboarding them silently
 * delete it.
 */
export const storeExchangedToken = (input: {
  readonly connectionId: string
  readonly userId: string
  readonly scope: 'app' | 'user'
  readonly accessToken: string
  readonly refreshToken: string | undefined
  readonly expiresInSeconds: number | undefined
  readonly tokenFields: Readonly<Record<string, string>> | undefined
}): Effect.Effect<void, ConnectionStoreError, ConnectionTokenRepository> =>
  Effect.gen(function* () {
    const tokenRepo = yield* ConnectionTokenRepository
    const common = {
      connectionId: input.connectionId,
      accessToken: input.accessToken,
      ...(input.refreshToken !== undefined ? { refreshToken: input.refreshToken } : {}),
      ...(input.expiresInSeconds !== undefined
        ? { expiresAt: new Date(Date.now() + input.expiresInSeconds * 1000) }
        : {}),
      ...(input.tokenFields !== undefined ? { tokenFields: input.tokenFields } : {}),
    }
    const write =
      input.scope === 'app'
        ? Effect.asVoid(tokenRepo.upsertForApp(common))
        : Effect.asVoid(tokenRepo.upsertForUser({ ...common, userId: input.userId }))
    yield* write.pipe(
      Effect.mapError((cause) => new ConnectionStoreError({ operation: 'persistToken', cause }))
    )
  }).pipe(Effect.withSpan('connections.store-exchanged-token'))

/**
 * Clear every stored token of the connection row `id`: `found: false` when no
 * row has the id.
 *
 * BOTH stores are cleared. Clearing only the shared row would leave a
 * pre-upgrade per-user row behind, and the adoption on the injection path
 * would then resurrect the credential the operator just revoked — on the cron
 * jobs, which are exactly the callers nobody is watching.
 */
export const disconnectConnectionById = (
  id: string
): Effect.Effect<
  { readonly found: boolean },
  ConnectionStoreError,
  ConnectionRepository | ConnectionTokenRepository
> =>
  Effect.gen(function* () {
    const row = yield* findConnectionRow({ by: 'id', value: id })
    if (row === undefined) return { found: false }
    const tokenRepo = yield* ConnectionTokenRepository
    const connectionId = String(row['id'])
    yield* tokenRepo
      .deleteForConnection(connectionId)
      .pipe(
        Effect.mapError(
          (cause) => new ConnectionStoreError({ operation: 'deleteForConnection', cause })
        )
      )
    yield* tokenRepo
      .deleteForApp({ connectionId })
      .pipe(
        Effect.mapError((cause) => new ConnectionStoreError({ operation: 'deleteForApp', cause }))
      )
    return { found: true }
  }).pipe(Effect.withSpan('connections.disconnect-by-id'))

/** Every person holding a token of the connection called `name`; none when it has no row. */
export const listConnectionUsers = (
  name: string
): Effect.Effect<
  readonly ConnectionUserSummary[],
  ConnectionStoreError,
  ConnectionRepository | ConnectionTokenRepository
> =>
  Effect.gen(function* () {
    const row = yield* findConnectionRow({ by: 'name', value: name })
    if (row === undefined) return []
    const tokenRepo = yield* ConnectionTokenRepository
    return yield* tokenRepo
      .listUsersForConnection({ connectionId: String(row['id']) })
      .pipe(
        Effect.mapError(
          (cause) => new ConnectionStoreError({ operation: 'listUsersForConnection', cause })
        )
      )
  }).pipe(Effect.withSpan('connections.list-connection-users'))
