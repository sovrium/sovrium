/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** The HTTP half of a bucket listing once its caller is admitted: the query, the page, the shape. */

import { Effect } from 'effect'
import { listBucketFilesForCaller } from '@/application/use-cases/buckets/list-bucket-files'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  bucketFileListQuerySchema,
  bucketFileListResponseSchema,
} from '@/domain/models/api/buckets/files'
import { CURSOR_MAX_LENGTH } from '@/domain/models/api/text-parameter-bounds'
import { declaresBucketFileRule } from '@/domain/models/app/buckets/bucket-file-rule-service'
import { bucketNotFound } from '@/presentation/api/buckets/write-gate'
import { storageErrorBody } from '@/presentation/api/runtime/auth-helpers'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import {
  answerFailures,
  respondWith,
  runHandlerEffect,
} from '@/presentation/api/runtime/run-effect'
import { queryBoundsRefusal } from '@/presentation/api/runtime/text-parameter-refusal'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type {
  AuthDatabaseError,
  AuthRepository,
} from '@/application/ports/repositories/auth/auth-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { BucketFileRuleCaller } from '@/application/use-cases/buckets/file-rule-judgement'
import type { App } from '@/domain/models/app'
import type { Bucket } from '@/domain/models/app/buckets'
import type { Context } from 'hono'

/**
 * Answer one page of the listing for an admitted caller: 400 for a query the
 * contract refuses, else the page, shaped through the API schema.
 */
export const answerFileListing = (c: Context, caller: BucketFileRuleCaller) =>
  Effect.gen(function* () {
    const overBound = queryBoundsRefusal(c, {
      prefix: CURSOR_MAX_LENGTH,
      cursor: CURSOR_MAX_LENGTH,
    })
    if (overBound) return overBound
    const query = decodeSafe(bucketFileListQuerySchema)(c.req.query())
    if (!query.success) {
      return c.json(storageErrorBody('Invalid listing query', 'BAD_REQUEST'), 400)
    }
    const { prefix, cursor, limit } = query.data
    return yield* respondWith(
      c,
      listBucketFilesForCaller(caller, { prefix, cursor, limit }),
      bucketFileListResponseSchema
    )
  })

/**
 * Handle GET /api/buckets/:bucketName/files - List the files the caller may download
 *
 * Opened only on a bucket the app declares that states a download condition,
 * and gated as a download is (`mayDownload`, the route's own role check), with two differences: `public: true` grants no
 * listing (a public bucket serves a file to whoever knows its key, never the
 * list of keys), and an undeclared `download` asks for a session. An unknown
 * bucket, an unlisted one, a visitor and a refused role all get the same 404.
 * The bucket's download condition then narrows the page itself
 * (`answerFileListing`).
 */
export function createHandleListBucketFiles(
  app: App,
  mayDownload: (
    bucket: Bucket,
    session: UserSession
  ) => Effect.Effect<boolean, AuthDatabaseError, AuthRepository | OrganizationBoundary>
) {
  return (c: Context): Promise<Response> | Response => {
    // Only a bucket the app declares, and only one that states a download
    // condition: the built-in `system` bucket, the engine's avatar bucket and a
    // bucket without a condition are answered as an unknown bucket, to everyone.
    const name = c.req.param('bucketName')
    const bucket = app.buckets?.find((declared) => declared.name === name)
    const session = getSessionContext(c)
    if (!bucket || !declaresBucketFileRule(bucket, 'download') || session === undefined) {
      return bucketNotFound(c)
    }
    return runHandlerEffect(
      c,
      answerFailures(
        c,
        Effect.gen(function* () {
          const allowed = yield* mayDownload(bucket, session)
          if (!allowed) return bucketNotFound(c)
          return yield* answerFileListing(c, { app, bucket, userId: session.userId })
        })
      )
    )
  }
}
