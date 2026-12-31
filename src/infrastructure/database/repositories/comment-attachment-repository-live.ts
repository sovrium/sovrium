/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { CommentAttachmentRepository } from '@/application/ports/repositories/comment-attachment-repository'
import { layerOverDatabase } from '@/infrastructure/database/drizzle/layer'
import {
  deleteCommentAttachments,
  findCommentAttachment,
  listCommentAttachments,
} from '@/infrastructure/database/table-queries/query-helpers/comment-attachment-queries'

/** Live implementation of {@link CommentAttachmentRepository} over the app's database. */
export const CommentAttachmentRepositoryLive = layerOverDatabase(CommentAttachmentRepository, {
  listForComments: (db) => (commentIds) => listCommentAttachments(db, commentIds),
  find: (db) => (input) => findCommentAttachment(db, input),
  deleteForComment: (db) => (commentId) => deleteCommentAttachments(db, commentId),
})
