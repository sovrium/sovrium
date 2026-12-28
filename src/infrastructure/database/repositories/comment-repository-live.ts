/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { CommentRepository } from '@/application/ports/repositories/comment-repository'
import { getCommentForAuth } from '@/infrastructure/database/table-queries/query-helpers/comment-auth-queries'
import {
  listCommentAuthorsForRecord,
  listCommentAuthorEmailsForRecord,
  getUserEmailById,
  getUserMetadataById,
} from '@/infrastructure/database/table-queries/query-helpers/comment-author-email-queries'
import { hasApprovedGuestComment } from '@/infrastructure/database/table-queries/query-helpers/comment-moderation-queries'
import {
  createComment,
  getCommentWithUser,
  deleteComment,
  listComments,
  getCommentsCount,
  updateComment,
  updateCommentStatus,
} from '@/infrastructure/database/table-queries/query-helpers/comment-queries'
import {
  markRecordCommentsRead,
  getUnreadCommentCount,
} from '@/infrastructure/database/table-queries/query-helpers/comment-read-state-queries'
import { countPublishedComments } from '@/infrastructure/database/table-queries/query-helpers/comment-summary-queries'
import {
  checkRecordExists,
  getUserById,
} from '@/infrastructure/database/table-queries/query-helpers/record-validation-queries'
import { layerWithinOrganization } from '@/infrastructure/database/table-queries/statement/tenant-relation'

/**
 * Live implementation of CommentRepository using comment-queries infrastructure
 *
 * Maps port method names to infrastructure function names.
 */
export const CommentRepositoryLive = layerWithinOrganization(CommentRepository, {
  create: (db, dialect) => (config) => createComment({ client: db, dialect }, config),
  getWithUser: (db, dialect) => (config) => getCommentWithUser({ client: db, dialect }, config),
  hasApprovedGuestComment: (db, dialect) => (config) =>
    hasApprovedGuestComment({ client: db, dialect }, config),
  checkRecordExists: (db, dialect) => (config) =>
    checkRecordExists({ client: db, dialect }, config),
  getForAuth: (db, dialect) => (config) => getCommentForAuth({ client: db, dialect }, config),
  getUserById: (db) => (config) => getUserById(db, config),
  remove: (db, dialect) => (config) => deleteComment({ client: db, dialect }, config),
  list: (db, dialect) => (config) => listComments({ client: db, dialect }, config),
  listAuthorsForRecord: (db, dialect) => (config) =>
    listCommentAuthorsForRecord({ client: db, dialect }, config),
  listAuthorEmailsForRecord: (db, dialect) => (config) =>
    listCommentAuthorEmailsForRecord({ client: db, dialect }, config),
  getUserEmailById: (db) => (config) => getUserEmailById(db, config),
  getUserMetadataById: (db) => (config) => getUserMetadataById(db, config),
  getCount: (db, dialect) => (config) => getCommentsCount({ client: db, dialect }, config),
  countPublished: (db, dialect) => (config) =>
    countPublishedComments({ client: db, dialect }, config),
  update: (db, dialect) => (config) => updateComment({ client: db, dialect }, config),
  updateStatus: (db, dialect) => (config) => updateCommentStatus({ client: db, dialect }, config),
  markRead: (db, dialect) => (config) => markRecordCommentsRead(db, dialect, config),
  countUnread: (db, dialect) => (config) => getUnreadCommentCount(db, dialect, config),
})
