/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { index, integer, text, timestamp } from 'drizzle-orm/pg-core'
import { systemSchema } from './migration-audit'

/**
 * Booking links — the private link an appointment question's booking is
 * managed from (cancel, move), one row per live link.
 *
 * Only the SHA-256 digest of the link's token is kept, never the token. The
 * row names the form, its question, the table and the record the booking is,
 * the language the visitor booked in, how many times the booking moved, and
 * when the booking starts, so a daily sweep removes the rows of bookings that
 * started. It holds no personal data: the visitor's answers are the record's.
 * A cancel, a move and the record's permanent delete remove the row.
 */
export const bookingLinks = systemSchema.table(
  'booking_links',
  {
    digest: text('digest').primaryKey(),
    formName: text('form_name').notNull(),
    question: text('question').notNull(),
    tableName: text('table_name').notNull(),
    recordId: text('record_id').notNull(),
    language: text('language'),
    moves: integer('moves').notNull().default(0),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('booking_links_record_idx').on(table.tableName, table.recordId),
    index('booking_links_starts_at_idx').on(table.startsAt),
  ]
)
