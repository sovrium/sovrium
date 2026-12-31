/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { index, integer, text } from 'drizzle-orm/sqlite-core'
import { systemTable } from './table-helpers'

/** SQLite mirror of `system.booking_links` (see the PostgreSQL schema for the contract). */
export const bookingLinks = systemTable(
  'booking_links',
  {
    digest: text('digest').primaryKey(),
    formName: text('form_name').notNull(),
    question: text('question').notNull(),
    tableName: text('table_name').notNull(),
    recordId: text('record_id').notNull(),
    language: text('language'),
    moves: integer('moves').notNull().default(0),
    startsAt: integer('starts_at', { mode: 'timestamp_ms' }).notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    index('booking_links_record_idx').on(table.tableName, table.recordId),
    index('booking_links_starts_at_idx').on(table.startsAt),
  ]
)
