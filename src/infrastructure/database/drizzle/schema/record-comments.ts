/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { boolean, integer, text, timestamp, index } from 'drizzle-orm/pg-core'
import { users } from '../../../auth/better-auth/schema'
import { systemSchema } from './migration-audit'

/**
 * Record Comments Table Schema
 *
 * Enables users to add comments to records in any table, similar to Airtable/Notion.
 * Supports authenticated comments, guest comments, single-level threading, and moderation.
 *
 * Features:
 * - Authenticated comments: user_id set for logged-in users
 * - Guest comments: user_id is null, guestName/guestEmail identify the commenter
 * - Single-level threading: parentId references another comment for replies
 * - Moderation queue: status field (pending/approved/rejected) for content moderation
 * - Soft delete: deleted_at for restoration capability
 * - @mentions: Stored as user IDs in content (e.g., @[user_123])
 * - Table validation: Comments tied to specific table_id for validation
 *
 * Authorization:
 * - Read: Same permissions as the record itself (if you can read the record, you can read comments)
 * - Create: Authenticated users or guests (if guest comments enabled)
 * - Update: Only comment author can edit their own comments
 * - Delete: Comment author OR admins can delete comments
 * - Moderate: Admins can approve/reject comments
 *
 * Optimized for:
 * - Fetching all comments for a record (most common query)
 * - User activity lookups (all comments by a user)
 * - Soft delete filtering (excluding deleted comments by default)
 * - Moderation queue (filtering by status)
 * - Threading (fetching replies by parentId)
 */
export const recordComments = systemSchema.table(
  'record_comments',
  {
    // Primary key - UUID for distributed systems compatibility
    id: text('id').primaryKey(),

    // Record identification
    recordId: text('record_id').notNull(),
    tableId: text('table_id').notNull(),

    // User who created the comment (null for guest comments)
    userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),

    // Guest comment fields (used when userId is null)
    guestName: text('guest_name'),
    guestEmail: text('guest_email'),

    // The app itself wrote it (an automation step running as the system, a
    // seed comment naming no author): drawn under the app's name. Its user
    // and guest columns are then null.
    postedByApp: boolean('posted_by_app').notNull().default(false),

    // Comment content - supports @mentions as @[user_id] format
    // Max length enforced at application layer
    content: text('content').notNull(),

    // Single-level threading (null = top-level comment, set = reply)
    parentId: text('parent_id'),

    // Moderation status. The column default is 'approved' so a row written
    // outside the create-comment gate is visible rather than silently stuck in
    // a queue; the gate itself always resolves an explicit verdict and writes
    // it, so the default is a floor, not the normal path.
    status: text('status').notNull().default('approved'),
    moderatedAt: timestamp('moderated_at', { withTimezone: true }),
    moderatedBy: text('moderated_by').references(() => users.id, { onDelete: 'set null' }),

    // Timestamps
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),

    // Soft delete support
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    organizationId: text('organization_id'),
  },
  (table) => [
    // Composite index for fetching all comments on a record (most common query)
    // Supports: GET /api/tables/:tableId/records/:recordId/comments
    // Ordered by createdAt for chronological display
    index('record_comments_record_created_idx').on(table.tableId, table.recordId, table.createdAt),

    // Composite index for user activity queries
    // Supports: GET /api/users/:userId/comments
    index('record_comments_user_created_idx').on(table.userId, table.createdAt),

    // Index for soft delete filtering
    // Supports: WHERE deleted_at IS NULL (default query behavior)
    index('record_comments_deleted_at_idx').on(table.deletedAt),

    // Index for threading queries (fetching replies to a comment)
    index('record_comments_parentId_idx').on(table.parentId),

    // Index for moderation queue (filtering by status)
    index('record_comments_status_idx').on(table.status),

    // Composite index for the `autoApprove.previouslyApproved` rung
    // "does this guest email already have an
    // approved comment on THIS table?". All three columns are equality-matched
    // by the probe, so the index answers it directly; without it the lookup is
    // a sequential scan over every comment in the app, on a table that grows
    // with every comment ever posted.
    index('record_comments_guest_email_status_idx').on(
      table.tableId,
      table.guestEmail,
      table.status
    ),
  ]
)

// Type exports for consumers
export type RecordComment = typeof recordComments.$inferSelect
export type NewRecordComment = typeof recordComments.$inferInsert

/**
 * Record Comment Attachments Table Schema
 *
 * The files an author attached to a comment, in the order attached. The bytes
 * sit in the storage catalogue (`system.file_storage_metadata`, bound to no
 * bucket, with the author as uploader) under `storage_key`; this row says which
 * comment holds them. A comment and its files are written together, and
 * deleting the comment deletes its files; the row cascades with the comment
 * and with its author's account.
 *
 * `type` is the media type the content was judged to be when it was stored,
 * which the file is served as.
 */
export const recordCommentAttachments = systemSchema.table(
  'record_comment_attachments',
  {
    id: text('id').primaryKey(),
    commentId: text('comment_id')
      .notNull()
      .references(() => recordComments.id, { onDelete: 'cascade' }),
    // Whose file it is; null once the sample account that sent it is removed
    // (`sovrium seed --remove`) while the comment stays.
    userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
    storageKey: text('storage_key').notNull().unique(),
    name: text('name').notNull(),
    type: text('type').notNull(),
    size: integer('size').notNull(),
    position: integer('position').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('record_comment_attachments_comment_idx').on(table.commentId, table.position),
    index('record_comment_attachments_user_idx').on(table.userId),
  ]
)

export type RecordCommentAttachment = typeof recordCommentAttachments.$inferSelect
