/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `POST /api/admin/mcp/clients/:id/disconnect`: an administrator ends one AI
 * client's connection to one account, the grant `:id` names in
 * `GET /api/admin/mcp/clients` (an admin read-registry entry, mounted with
 * the other Developers reads).
 *
 * The connection ends exactly as the person's own disconnect ends it: the
 * consent removed, the refresh tokens revoked, the outstanding access tokens
 * refused on their next call. It does not stop the person connecting again;
 * a ban does that.
 *
 * Administrators only: the `/api/admin/mcp/*` tier guard answers anyone else
 * 404, and the write is editor-only (`admin-editor-writes.ts`), so a read-only
 * operator gets the same 404. An id that names no standing grant, made up or
 * already ended, answers the same 404 and ends nothing. A disconnect that
 * stood writes one `ai_client.disconnected` audit entry, cause `operator`,
 * naming the grant and the client, never a token (`ai-client-trail.ts`).
 */

import { Effect } from 'effect'
import { disconnectAiClient } from '@/application/use-cases/admin/connected-ai-clients'
import {
  disconnectAiClientResponseSchema,
  type DisconnectAiClientResponse,
} from '@/domain/models/api/admin/mcp/connected-clients'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { answerFailures, runHandlerEffect, shapedJson } from '@/presentation/api/runtime/run-effect'
import type { ContextWithSession } from '@/presentation/api/middleware/auth'
import type { Context, Hono } from 'hono'

const actorOf = (c: Context): string => (c as ContextWithSession).var.session?.userId ?? ''

function handleDisconnect(c: Context): Promise<Response> | Response {
  const grantId = c.req.param('id') ?? ''
  const program = Effect.gen(function* () {
    const outcome = yield* disconnectAiClient(grantId, actorOf(c))
    if (outcome._tag === 'NotFound') return notFound(c)
    const body: DisconnectAiClientResponse = { disconnected: true }
    return shapedJson(c, body, disconnectAiClientResponseSchema)
  })
  return runHandlerEffect(c, answerFailures(c, program))
}

/** Chain the disconnect; its guards live with the other admin guards. */
export const chainAdminMcpClientsRoutes = <T extends Hono>(honoApp: T): T => {
  honoApp.post('/api/admin/mcp/clients/:id/disconnect', (c) => handleDisconnect(c))
  return honoApp
}
