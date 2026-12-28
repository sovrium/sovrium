/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  endOAuthConnections,
  setOAuthConnectionAccess,
} from '@/application/use-cases/auth/oauth-connections'
import {
  connectedAppAccessRequestSchema,
  connectedAppDisconnectResponseSchema,
  connectedAppRowSchema,
  connectedAppsResponseSchema,
} from '@/domain/models/api/auth/connected-apps'
import { notFound, validationError } from '@/presentation/api/runtime/auth-helpers'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { decodeJsonBody } from '@/presentation/api/runtime/request-body'
import {
  answerFailures,
  respondWith,
  runHandlerEffect,
} from '@/presentation/api/runtime/run-effect'
import { connectedAppRows } from './connected-app-rows'
import { aboutHerself } from './organization-caller'
import type { App } from '@/domain/models/app'
import type { Context, Hono } from 'hono'

/**
 * The AI clients connected to the caller's account, and their end.
 *
 *   - `GET    /api/account/connected-apps`      — the caller's own connections
 *   - `DELETE /api/account/connected-apps/{id}` — end one of them
 *   - `PATCH  /api/account/connected-apps/{id}` — change what one may do
 *
 * Both act on the signed-in caller only: the session is read first, and a
 * caller with none is answered 401 before anything is looked up. A
 * disconnect names a connection by the client's stored row id; an id that is
 * not one of the caller's connections — someone else's, or nobody's — is
 * answered the same canonical 404, so the endpoint tells nobody which
 * connections exist. A disconnect that stood removes the consent and deletes
 * the refresh and stored access tokens together, and the client's outstanding
 * access tokens are refused on their next call.
 *
 * The programs are hers, not one of her organisations': a key naming one is
 * answered 404 on all three (`aboutHerself`).
 *
 * `authMiddleware` for `/api/account/*` is installed upstream, so the session
 * is on the context here.
 */

const unauthorized = (c: Context) =>
  c.json({ success: false, message: 'Authentication required', code: 'UNAUTHORIZED' }, 401)

/** `GET /api/account/connected-apps` */
const handleList = (c: Context, app: App): Promise<Response> | Response => {
  const session = getSessionContext(c)
  if (session === undefined) return unauthorized(c)
  return runHandlerEffect(
    c,
    respondWith(
      c,
      Effect.map(connectedAppRows(app, session.userId), (rows) => ({
        connections: rows.map(({ row }) => row),
      })),
      connectedAppsResponseSchema
    )
  )
}

/** `DELETE /api/account/connected-apps/{id}` */
const handleDisconnect = (c: Context): Promise<Response> | Response => {
  const session = getSessionContext(c)
  if (session === undefined) return unauthorized(c)
  const clientRowId = c.req.param('id') ?? ''
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.gen(function* () {
        const outcome = yield* endOAuthConnections({
          userId: session.userId,
          clientRowId,
          ending: { cause: 'disconnected', author: { kind: 'user', userId: session.userId } },
        })
        if ('notFound' in outcome) return notFound(c)
        return yield* respondWith(
          c,
          Effect.succeed({ disconnected: true as const }),
          connectedAppDisconnectResponseSchema
        )
      })
    )
  )
}

/**
 * `PATCH /api/account/connected-apps/{id}` with `{ access: 'read' | 'full' }`:
 * what one of the caller's connections may do from now on, answered as the
 * updated row. The session is read first (401), then the body (400 for any
 * other name or value), then the connection, which must be the caller's own: anyone
 * else's, or nobody's, is the same canonical 404. The connection is kept and
 * the client sees the change on its next call.
 */
const handleChangeAccess = async (c: Context, app: App): Promise<Response> => {
  const session = getSessionContext(c)
  if (session === undefined) return unauthorized(c)
  const { decoded, unknownName } = await decodeJsonBody(c, connectedAppAccessRequestSchema)
  if (unknownName !== undefined) {
    return validationError(c, [{ field: unknownName.path, message: unknownName.message }])
  }
  if (!decoded.success) {
    return validationError(c, [{ field: 'access', message: "access must be 'read' or 'full'" }])
  }
  const clientRowId = c.req.param('id') ?? ''
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.gen(function* () {
        const { userId } = session
        const outcome = yield* setOAuthConnectionAccess({
          userId,
          clientRowId,
          access: decoded.data.access,
        })
        if ('notFound' in outcome) return notFound(c)
        const row = (yield* connectedAppRows(app, userId)).find(
          (entry) => entry.row.id === clientRowId
        )
        if (row === undefined) return notFound(c)
        return yield* respondWith(c, Effect.succeed(row.row), connectedAppRowSchema)
      })
    )
  )
}

/** Chain the connected apps routes onto a Hono app. */
export function chainConnectedAppsRoutes<T extends Hono>(honoApp: T, app: App): T {
  // DELETE registered via `.on()` to avoid a `drizzle/enforce-delete-with-where`
  // false positive on the Hono builder, as the avatar route does.
  return honoApp
    .get(
      '/api/account/connected-apps',
      aboutHerself((c) => handleList(c, app))
    )
    .patch(
      '/api/account/connected-apps/:id',
      aboutHerself((c) => handleChangeAccess(c, app))
    )
    .on('DELETE', '/api/account/connected-apps/:id', aboutHerself(handleDisconnect)) as T
}
