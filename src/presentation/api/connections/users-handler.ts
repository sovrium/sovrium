/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data, Effect } from 'effect'
import { ConnectionRepository } from '@/application/ports/repositories/connections/connection-repository'
import { ConnectionTokenRepository } from '@/application/ports/repositories/connections/connection-token-repository'
import { getUserRole, getUserRoles } from '@/application/use-cases/tables/user-role'
import { connectionUsersResponseSchema } from '@/domain/models/api/connections'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { logError } from '@/infrastructure/logging/logger'
import { notFound, requireSession } from '@/presentation/api/runtime/auth-helpers'
import {
  answerFailures,
  respondWith,
  runHandlerEffect,
} from '@/presentation/api/runtime/run-effect'
import { connectionError } from './error-envelopes'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * Admin-only listing of users who have completed a real OAuth round-trip
 * for a given connection. Lives in its own module so the parent
 * `connections/index.ts` stays under the 400-line `max-lines` budget.
 *
 * Returns `{ users: Array<{ userId, status, expiresAt }> }` — token
 * plaintext is intentionally omitted because an automation connection spec explicitly asserts `accessToken`/`refreshToken` MUST
 * NOT appear in the response.
 *
 * Authorization model:
 *   - Unauthenticated → 401
 *   - Connection missing → 404
 *   - Non-admin → 404 (enumeration-prevention pattern Z-3, mirrors
 *     `gateAppScope` in `app-scope-gate.ts` — a 403 would
 *     leak the existence of the connection to non-admins, so the
 *     response is identical to "connection not found").
 * Closes [internal ref] from the C-4 audit (was previously 403).
 *
 * Response filtering:
 *   - Admin users are excluded from the returned list. Per-user-scope
 *     connections are a member-level concept (admins manage app-scope
 *     connections); an admin's stored token row is therefore an
 *     "auth-only" artifact (e.g. created by the test seeder before
 *     role promotion) and should not appear in the connected-users
 *     roster.
 */
class UsersHandlerError extends Data.TaggedError('UsersHandlerError')<{
  readonly operation: string
  readonly cause: unknown
}> {}

interface ConnectionDef {
  readonly name: string
  readonly type: string
}

const findConnection = (app: App, name: string): ConnectionDef | undefined => {
  const list = (app as { connections?: readonly ConnectionDef[] }).connections ?? []
  return list.find((conn) => conn.name === name)
}

/**
 * Map a token row's `expiresAt` to the same status string the
 * `/status` endpoint emits.
 */
const deriveAdminStatus = (expiresAt: Date | undefined): 'connected' | 'expired' => {
  if (expiresAt !== undefined && expiresAt.getTime() < Date.now()) return 'expired'
  return 'connected'
}

/**
 * Filter out admin users from the connected-users list. Per-user-scope
 * connections are authorized by members on their own behalf; admins
 * manage app-scope connections via the dedicated authorize/disconnect
 * routes, so an admin row in `connection_tokens` for a user-scope
 * connection is by definition an auth-only artifact (typically created
 * by the test seeder before role promotion). Closes
 * an automation connection spec's "admin's auth-only row should NOT
 * appear" assertion.
 *
 * ONE query, whatever the roster's length. Resolving each row's role with its
 * own `getUserRole` round-trip, fired at once through a raw `Promise.all`,
 * would make listing a connection's users a pooled fan-out as wide as the
 * listing — ten connected users is the entire ten-connection pool, which is
 * the mechanism of a production 504
 *.
 *
 * Bounding that loop would be the lesser fix. Every branch of it would ask the
 * SAME table for the SAME column keyed only by id, so the width is not
 * necessary work — it is one query written N times.
 */
const dropAdminUsers = <T extends { readonly userId: string }>(app: App, entries: readonly T[]) =>
  Effect.map(
    getUserRoles(
      entries.map((entry) => entry.userId),
      app
    ),
    (roles) => entries.filter((entry) => !isAdminEquivalent(roles.get(entry.userId) ?? '', app))
  )

/** Every user holding a token of the connection called `name`. */
const listConnectionUsers = (name: string) =>
  Effect.gen(function* () {
    const connRepo = yield* ConnectionRepository
    const row = yield* connRepo
      .findByName(name)
      .pipe(Effect.mapError((cause) => new UsersHandlerError({ operation: 'findByName', cause })))
    if (row === undefined) return []
    const tokenRepo = yield* ConnectionTokenRepository
    return yield* tokenRepo
      .listUsersForConnection({ connectionId: String(row['id']) })
      .pipe(
        Effect.mapError(
          (cause) => new UsersHandlerError({ operation: 'listUsersForConnection', cause })
        )
      )
  })

export function handleListUsers(c: Context, app: App): Promise<Response> {
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.gen(function* () {
        const auth = requireSession(c)
        if (!auth.ok) return auth.response
        const { session } = auth
        const name = c.req.param('name')
        if (name === undefined) return connectionError(c, 400, 'connection_name_required')
        const conn = findConnection(app, name)
        if (conn === undefined) return notFound(c, 'Connection not found')

        // Z-3 enumeration-prevention: non-admin callers receive 404 (same
        // wire shape as "connection doesn't exist") rather than 403, so the
        // endpoint leaks no signal about which admin-only connections exist.
        // Mirrors `gateAppScope` for `app`-scoped /authorize, /status,
        // /disconnect routes; this listing endpoint is admin-only regardless
        // of the connection's `scope` (per-user roster is sensitive even for
        // user-scope connections — a member should not enumerate peers).
        const role = yield* getUserRole(session.userId, app)
        if (!isAdminEquivalent(role, app)) return notFound(c, 'Connection not found')

        // [internal ref]: only OAuth2 connections have per-user token rows. Returning
        // `{users: []}` for apiKey/basic/bearer is misleading — it looks like
        // "no users have authorized" rather than "this endpoint doesn't apply
        // to this connection type". Mirror the /authorize endpoint's `error`
        // code (`connection_not_oauth2`, 400) and add a `message` field so
        // callers get a clear human-readable signal. The check runs AFTER the
        // admin gate so non-admins still get 404 (no leakage about connection
        // type to non-admins).
        if (conn.type !== 'oauth2') {
          return connectionError(c, 400, 'connection_not_oauth2', {
            message: 'This endpoint applies only to OAuth2 connections.',
          })
        }

        const result = yield* listConnectionUsers(name).pipe(Effect.result)
        if (result._tag === 'Failure') {
          logError('[connections] list users failed', result.failure)
          return connectionError(c, 500, 'list_users_failed')
        }
        const memberEntries = yield* dropAdminUsers(app, result.success)
        const users = memberEntries.map((entry) => ({
          userId: entry.userId,
          status: deriveAdminStatus(entry.expiresAt),
          expiresAt: entry.expiresAt?.toISOString() ?? null,
        }))
        return yield* respondWith(c, Effect.succeed({ users }), connectionUsersResponseSchema)
      })
    )
  )
}
