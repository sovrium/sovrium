/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { countPublishedCommentsProgram } from '@/application/use-cases/tables/comment-count-programs'
import { commentCountResponseSchema } from '@/domain/models/api/tables/comments'
import { commentTableKeysOf } from '@/domain/models/app/tables/comment-address-service'
import { logError } from '@/infrastructure/logging/logger'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import {
  answerFailures,
  respondWith,
  runHandlerEffect,
} from '@/presentation/api/runtime/run-effect'
import {
  checkCommentReadGate,
  notFoundResponse,
  resolveTableForListing,
} from './comment-handler-shared'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * `GET /api/tables/:tableId/records/:recordId/comments/count`: the record's
 * published comments, behind the same gates as its thread. Readable in a batch
 * (`POST /api/reads`), which is how a page reads its counts again.
 */
export function handleCommentCount(c: Context, app: App) {
  return runHandlerEffect(c, answerFailures(c, commentCountResponse(c, app)))
}

/** Gate and answer a record's published comment count, as one program. */
const commentCountResponse = (c: Context, app: App) =>
  Effect.gen(function* () {
    const { session } = getTableContext(c)
    const tableId = c.req.param('tableId')!
    const recordId = c.req.param('recordId')!
    const tableOrResponse = yield* resolveTableForListing(c, app, tableId)
    if (tableOrResponse instanceof Response) return tableOrResponse
    const table = tableOrResponse
    const gateError = yield* checkCommentReadGate(c, app, table, recordId)
    if (gateError) return gateError
    // effect-swallow: a count that cannot be read is answered as a missing record (S1); a
    // database failure is logged first, so the answer hides it from the caller, not the operator.
    const result = yield* Effect.result(
      countPublishedCommentsProgram({
        session,
        tableName: table.name,
        tableKeys: commentTableKeysOf(table, tableId),
        recordId,
      }).pipe(
        Effect.tapError((error) =>
          error._tag === 'NotFoundError'
            ? Effect.void
            : Effect.sync(() =>
                logError('[comments] a comment count could not be read; answered 404', error)
              )
        )
      )
    )
    if (result._tag === 'Failure') return notFoundResponse(c)
    // A count is read fresh every time: no cache, shared or the browser's, keeps it.
    c.header('Cache-Control', 'private, no-store')
    return yield* respondWith(c, Effect.succeed(result.success), commentCountResponseSchema)
  })
