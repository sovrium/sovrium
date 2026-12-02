/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `POST /api/reads`: several reads of the records API answered in one request.
 *
 * Each read is the `GET` it names, sent IN PROCESS through this very app with
 * the batch's own request headers (its cookie, API key and language), so every
 * guard the `GET` meets applies to it unchanged: the session, the table and
 * view grants, row rules, field permissions, the query validator, the record
 * language. Its status and JSON body are handed back as they are; nothing here
 * reads a table or shapes a read's body.
 *
 * The dispatched reads carry a mark on the handler's `env`
 * (`BATCHED_READ_ENV_KEY`), never in a header, so no request from outside can
 * claim it: it tells the records rate limit and the per-address ceiling that
 * the read was counted with its batch, and the statement counter to count it
 * into the batch's response.
 *
 * Refusals of the whole batch: 415 for a body not sent as JSON, 400 for one
 * that fails the contract, 429 when its distinct reads do not fit in the
 * caller's read budget (spending nothing). A cross-site batch carrying the
 * session never gets here: the cross-site request guard refuses every such
 * `POST`.
 */

import { Effect } from 'effect'
import { BatchedReadDispatch } from '@/application/ports/services/batched-read-dispatch'
import { runBatchReads } from '@/application/use-cases/tables/run-batch-reads'
import {
  batchReadsRequestSchema,
  batchReadsResponseSchema,
} from '@/domain/models/api/tables/batch-reads'
import { nonJsonBodyRefusal } from '@/presentation/api/middleware/json-body'
import { callerReadDispatch } from '@/presentation/api/runtime/caller-read-dispatch'
import { rateLimitedResponse } from '@/presentation/api/runtime/rate-limit-response'
import {
  runHandlerEffect,
  shapedJson,
  toErrorResponse,
} from '@/presentation/api/runtime/run-effect'
import { validateRequest } from '@/presentation/api/runtime/validate-request'
import type { Context, Hono } from 'hono'

/** Where the batch is answered. */
export const BATCH_READS_PATH = '/api/reads'

async function handleBatchReads(c: Context, hono: Hono): Promise<Response> {
  // Never stored: the answers are the caller's, read now.
  c.header('Cache-Control', 'no-store')
  const refusal = nonJsonBodyRefusal(c)
  if (refusal !== undefined) return refusal
  const batch = await validateRequest(c, batchReadsRequestSchema)
  if (!batch.success) return batch.response
  const program = runBatchReads(batch.data.reads).pipe(
    Effect.provideService(BatchedReadDispatch, callerReadDispatch(c, hono))
  )
  return runHandlerEffect(
    c,
    Effect.match(program, {
      onFailure: (failure) =>
        failure._tag === 'ReadBudgetExceededError'
          ? rateLimitedResponse(c, failure.retryAfterSeconds)
          : toErrorResponse(c, failure),
      onSuccess: (answers) => shapedJson(c, { answers }, batchReadsResponseSchema),
    })
  )
}

/** Chain the batch route; its session is extracted ahead of it (`api-auth-guards.ts`). */
export function chainBatchReadRoutes(hono: Hono): Hono {
  return hono.post(BATCH_READS_PATH, (c) => handleBatchReads(c, hono))
}
