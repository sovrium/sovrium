/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { check, index, integer, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { users } from './auth-tables'
import { systemTable } from './table-helpers'

/** SQLite mirror of `system.record_shares` (see the PostgreSQL schema for the contract). */
export const recordShares = systemTable(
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
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }),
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
