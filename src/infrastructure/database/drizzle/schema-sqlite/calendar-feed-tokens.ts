/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { integer, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { users } from './auth-tables'
import { systemTable } from './table-helpers'

/**
 * sqlite-core mirror of `schema/calendar-feed-tokens.ts` — physical table
 * `system_calendar_feed_tokens`. See the pg module for why only a digest is
 * stored and why a mint replaces the row.
 */
export const calendarFeedTokens = systemTable(
  'calendar_feed_tokens',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tableName: text('table_name').notNull(),
    tokenDigest: text('token_digest').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    organizationId: text('organization_id'),
  },
  (table) => [
    // One address per person and table in each organisation; rows of no organisation stay unique through the `coalesce`.
    uniqueIndex('calendar_feed_tokens_user_table_organization_unique').on(
      table.userId,
      table.tableName,
      sql`coalesce(organization_id, '')`
    ),
    uniqueIndex('calendar_feed_tokens_digest_unique').on(table.tokenDigest),
  ]
)
