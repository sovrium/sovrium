/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, asc, eq, inArray } from 'drizzle-orm'
import { Effect } from 'effect'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { recordCommentAttachments as attachmentsPg } from '@/infrastructure/database/drizzle/schema/record-comments'
import { recordCommentAttachments as attachmentsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/record-comments'
import { wrapDatabaseError } from '../statement/error-handling'
import type { CommentAttachmentRecord } from '@/application/ports/repositories/comment-attachment-repository'
import type { DatabaseError } from '@/domain/errors'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const attachments = resolveDialectSchema(attachmentsPg, attachmentsSqlite)

/** The columns a comment's file is read with. */
const attachmentFields = () => ({
  id: attachments.id,
  commentId: attachments.commentId,
  userId: attachments.userId,
  storageKey: attachments.storageKey,
  name: attachments.name,
  type: attachments.type,
  size: attachments.size,
  position: attachments.position,
})

/** The files of `commentIds`, each comment's in the order attached. */
export const listCommentAttachments = (
  db: PortableDb,
  commentIds: readonly string[]
): Effect.Effect<readonly CommentAttachmentRecord[], DatabaseError> =>
  commentIds.length === 0
    ? Effect.succeed([])
    : Effect.tryPromise({
        try: () =>
          db
            .select(attachmentFields())
            .from(attachments)
            .where(inArray(attachments.commentId, [...commentIds]))
            .orderBy(asc(attachments.commentId), asc(attachments.position)),
        catch: wrapDatabaseError('Failed to read comment attachments'),
      })

/** One file of one comment. */
export const findCommentAttachment = (
  db: PortableDb,
  input: { readonly commentId: string; readonly attachmentId: string }
): Effect.Effect<CommentAttachmentRecord | undefined, DatabaseError> =>
  Effect.tryPromise({
    try: async () => {
      const rows = await db
        .select(attachmentFields())
        .from(attachments)
        .where(
          and(eq(attachments.id, input.attachmentId), eq(attachments.commentId, input.commentId))
        )
        .limit(1)
      return rows[0]
    },
    catch: wrapDatabaseError('Failed to read a comment attachment'),
  })

/** Delete the rows of a comment's files, answering them. */
export const deleteCommentAttachments = (
  db: PortableDb,
  commentId: string
): Effect.Effect<readonly CommentAttachmentRecord[], DatabaseError> =>
  Effect.tryPromise({
    try: () =>
      db
        .delete(attachments)
        .where(eq(attachments.commentId, commentId))
        .returning(attachmentFields()),
    catch: wrapDatabaseError('Failed to delete comment attachments'),
  })
