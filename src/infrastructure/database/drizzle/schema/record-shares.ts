/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { check, index, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'
import { users } from '../../../auth/better-auth/schema'
import { systemSchema } from './migration-audit'

/**
 * Record shares — one record of a table shared at run time with one account
 * or one declared group, at a level (`view`, `comment`, `edit`, `full`).
 *
 * A share is data, never config: the table's `permissions.share` says who may
 * make one. Exactly one of `recipient_user_id` and `recipient_group` is set,
 * and a record holds at most one row per recipient (the two unique indexes).
 * `shared_by` is the account that made the share or last changed it: its
 * access to the record caps the share at every request. Both accounts cascade:
 * erasing either deletes the share.
 */
export const recordShares = systemSchema.table(
  'record_shares',
  {
    id: text('id').primaryKey(),
    tableName: text('table_name').notNull(),
    recordId: text('record_id').notNull(),
    recipientUserId: text('recipient_user_id').references(() => users.id, {
      onDelete: 'cascade',
    }),
    recipientGroup: text('recipient_group'),
    level: text('level').notNull(),
    sharedBy: text('shared_by')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    organizationId: text('organization_id'),
  },
  (table) => [
    uniqueIndex('record_shares_user_uidx').on(
      table.tableName,
      table.recordId,
      table.recipientUserId
    ),
    uniqueIndex('record_shares_group_uidx').on(
      table.tableName,
      table.recordId,
      table.recipientGroup
    ),
    index('record_shares_recipient_user_idx').on(table.recipientUserId),
    index('record_shares_shared_by_idx').on(table.sharedBy),
    check(
      'record_shares_one_recipient_check',
      sql`(${table.recipientUserId} IS NULL) <> (${table.recipientGroup} IS NULL)`
    ),
    check('record_shares_level_check', sql`${table.level} IN ('view', 'comment', 'edit', 'full')`),
  ]
)
