/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `GET /api/read-models/:name`: one read of a declared read model, as its
 * caller (`run-query-read-model.ts` holds the order of checks).
 *
 * A read model the caller may not read answers the very `404` of a name that
 * does not exist; a refused param answers `400` naming it
 * (`readModelParamErrorSchema`); anything else that fails reaches the caller
 * through the sanitised error. The answer is the caller's own, so it is never
 * stored, and it names the tables it read in `X-Sovrium-Read-Set`.
 */

import { Effect } from 'effect'
import { runCodeReadModel } from '@/application/use-cases/tables/read-models/run-code-read-model'
import { runQueryReadModel } from '@/application/use-cases/tables/read-models/run-query-read-model'
import {
  readModelParamErrorSchema,
  readModelResponseSchema,
} from '@/domain/models/api/tables/read-models'
import { READ_SET_HEADER } from '@/domain/models/api/write-receipt'
import { GUEST_USER_ID, isGuestSession } from '@/domain/models/app/auth/guest-session'
import { readSetOf } from '@/domain/models/app/tables/write-receipt-service'
import { tablesRateLimitCallerKey } from '@/presentation/api/middleware/request-guards'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { rateLimitedResponse } from '@/presentation/api/runtime/rate-limit-response'
import { readRequestQuery } from '@/presentation/api/runtime/request-query'
import {
  runHandlerEffect,
  shapedJson,
  toErrorResponse,
} from '@/presentation/api/runtime/run-effect'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App } from '@/domain/models/app'
import type { Context, Hono } from 'hono'

/** Where a read model answers. */
export const READ_MODEL_PATH = '/api/read-models/:name'

/** The session of a caller who is not signed in: the visitor, whom every gate judges as such. */
const visitorSession = (): UserSession =>
  ({
    userId: GUEST_USER_ID,
    expiresAt: new Date(Date.now() + 60_000),
    token: '',
    ipAddress: null,
    userAgent: null,
  }) as UserSession

async function handleReadModel(c: Context, app: App): Promise<Response> {
  c.header('Cache-Control', 'no-store')
  const name = c.req.param('name') ?? ''
  const session = getSessionContext(c) ?? visitorSession()
  const read = { app, name, query: readRequestQuery(c), session }
  // The read budget's caller: an API key, else an account, else an address.
  const caller = { key: tablesRateLimitCallerKey(c), visitor: isGuestSession(session.userId) }
  // Each kind runs its own ladder; a name no read model has is the query ladder's 404.
  const kind = app.readModels?.find((model) => model.name === name)?.kind
  const program = Effect.gen(function* () {
    return kind === 'code'
      ? yield* runCodeReadModel({ ...read, caller })
      : yield* runQueryReadModel(read)
  })
  return runHandlerEffect(
    c,
    Effect.match(program, {
      onFailure: (failure) => {
        if (failure._tag === 'ReadModelNotFoundError') return notFound(c)
        // Her own share of code runs at once: her load, like a spent read budget.
        if (failure._tag === 'CodeReadModelShareSpentError') {
          return rateLimitedResponse(c, failure.retryAfterSeconds)
        }
        // Every slot taken: the server's capacity, the sanitised busy answer.
        if (failure._tag === 'CodeReadModelBusyError') {
          c.header('Retry-After', String(failure.retryAfterSeconds))
        }
        if (failure._tag === 'ReadModelParamRefusedError') {
          const body = { error: failure.error, param: failure.param }
          return shapedJson(c, body, readModelParamErrorSchema, 400)
        }
        return toErrorResponse(c, failure)
      },
      onSuccess: ({ rows, pagination, readSet }) => {
        // Every table it read is one she may read: a refused table is never read.
        const header = readSetOf(readSet, () => true)
        if (header !== undefined) c.header(READ_SET_HEADER, JSON.stringify(header))
        return shapedJson(c, { rows, pagination }, readModelResponseSchema)
      },
    })
  )
}

/** Chain the read-model route; its session is extracted ahead of it (`api-auth-guards.ts`). */
export function chainReadModelRoutes(hono: Hono, app: App): Hono {
  return hono.get(READ_MODEL_PATH, (c) => handleReadModel(c, app))
}
