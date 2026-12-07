/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `POST /api/database-functions/:name`: call a database function the app
 * declares in its `postgres` block, as a signed-in caller whose role its
 * `call` names. The session and the records API's rate limit come first
 * (`api-auth-guards.ts`: a visitor gets 401); the role is read as the records
 * API reads it; then a function the caller may not call answers the same 404
 * as one that does not exist, before anything reaches the database. Every
 * refusal goes through `sanitizeError`; an answer is shaped by its wire
 * schema.
 */

import { Effect } from 'effect'
import { callDatabaseFunctionProgram } from '@/application/use-cases/tables/call-database-function-program'
import { ValidationError } from '@/domain/errors'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { databaseFunctionCallResponseSchema } from '@/domain/models/api/tables/database-functions'
import { enrichUserRole } from '@/presentation/api/middleware/table'
import {
  respondWith,
  runHandlerEffect,
  toErrorResponse,
} from '@/presentation/api/runtime/run-effect'
import type { App } from '@/domain/models/app'
import type { Context, Hono } from 'hono'

/** The largest body a call takes, in bytes. */
const MAX_BODY_BYTES = 64 * 1024

const NOT_AN_OBJECT = "The body of a call is a JSON object of the function's arguments."

const TOO_LARGE = 'The body of a call is at most 64 KiB.'

/** The body as JSON, or the refusal of a body that is not one or is too large. */
const readBody = async (c: Context): Promise<unknown> => {
  const text = await c.req.text()
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
    return new ValidationError(TOO_LARGE)
  }
  if (text.trim() === '') return {}
  const parsed = parseJsonText(text)
  return parsed === undefined ? new ValidationError(NOT_AN_OBJECT) : parsed
}

async function handleCall(c: Context, app: App): Promise<Response> {
  const body = await readBody(c)
  if (body instanceof ValidationError) return toErrorResponse(c, body)
  const role = (c.var as { readonly userRole?: string }).userRole ?? ''
  const call = callDatabaseFunctionProgram({ app, role, name: c.req.param('name') ?? '', body })
  // A call refused while the instance runs as many as it may says when to retry
  const timed = call.pipe(
    Effect.tapError((error) =>
      Effect.sync(() => {
        if (error._tag === 'DatabaseFunctionBusyError') c.header('Retry-After', '1')
      })
    )
  )
  return runHandlerEffect(c, respondWith(c, timed, databaseFunctionCallResponseSchema))
}

/** Chain the call route; its session gate, rate limit and sign-in requirement are mounted ahead of it. */
export function chainDatabaseFunctionRoutes(honoApp: Hono, app: App): Hono {
  return honoApp.post('/api/database-functions/:name', enrichUserRole(app), (c) =>
    handleCall(c, app)
  )
}
