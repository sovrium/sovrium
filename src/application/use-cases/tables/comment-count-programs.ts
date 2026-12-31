/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { CommentRepository } from '@/application/ports/repositories/comment-repository'
import { NotFoundError } from '@/domain/errors'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { DatabaseError } from '@/domain/errors'

/**
 * A record's published comment count: approved and not deleted, the same
 * number for every caller the route's gate admitted. Fails as a missing
 * record when the record is not there for this caller, so a refused read and
 * an unknown record answer alike (S1).
 */
export const countPublishedCommentsProgram = (config: {
  readonly session: Readonly<UserSession>
  readonly tableName: string
  readonly tableKeys: readonly string[]
  readonly recordId: string
}): Effect.Effect<
  { readonly count: number },
  DatabaseError | NotFoundError,
  CommentRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const comments = yield* CommentRepository
    const { session, tableName, tableKeys, recordId } = config
    const exists = yield* comments.checkRecordExists({ session, tableName, recordId })
    if (!exists) return yield* Effect.fail(new NotFoundError('Record not found'))
    const count = yield* comments.countPublished({ tableKeys, recordId })
    return { count }
  }).pipe(Effect.withSpan('tables.count-published-comments-program'))
