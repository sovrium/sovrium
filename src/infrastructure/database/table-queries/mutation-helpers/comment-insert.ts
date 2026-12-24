/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import {
  recordCommentAttachments as attachmentsPg,
  recordComments as recordCommentsPg,
} from '@/infrastructure/database/drizzle/schema/record-comments'
import {
  recordCommentAttachments as attachmentsSqlite,
  recordComments as recordCommentsSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/record-comments'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import { wrapDatabaseError } from '../statement/error-handling'
import type { NewCommentAttachment } from '@/application/ports/repositories/comment-attachment-repository'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { NewRecordComment } from '@/infrastructure/database/drizzle/schema/record-comments'

const attachments = resolveDialectSchema(attachmentsPg, attachmentsSqlite)
const recordComments = resolveDialectSchema(recordCommentsPg, recordCommentsSqlite)

/**
 * Insert a comment's row and, when it carries files, their rows, in one
 * transaction: a comment and its files are written together or not at all.
 */
export const insertCommentRow = (
  db: PortableDb,
  values: NewRecordComment & { readonly id: string },
  files: readonly NewCommentAttachment[]
) =>
  files.length === 0
    ? Effect.tryPromise({
        try: () => db.insert(recordComments).values(values).returning(),
        catch: wrapDatabaseError('Failed to create comment'),
      })
    : withPromiseTransaction(
        db,
        async (tx) => {
          const inserted = await tx.insert(recordComments).values(values).returning()
          await tx
            .insert(attachments)
            .values(files.map((file, position) => ({ ...file, commentId: values.id, position })))
          return inserted
        },
        wrapDatabaseError('Failed to create comment')
      )
