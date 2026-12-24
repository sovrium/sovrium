/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { primaryKey, text, timestamp } from 'drizzle-orm/pg-core'
import { systemSchema } from './migration-audit'

/**
 * Automation Cron Ticks Table
 *
 * The scheduled ticks of a cron entry that a server has claimed, one row per
 * automation, entry and tick. Every server on one PostgreSQL database wakes on
 * the same tick; the first to insert its row runs it, and the others find the
 * row there and let the tick pass. `tick_at` is the instant the schedule named,
 * never the instant a server woke, so every server derives the same key. A
 * claim deletes its entry's rows older than an hour in the same statement, so
 * the table holds at most an hour of ticks per entry. SQLite runs one process
 * and claims nothing: its twin stays empty.
 */
export const automationCronTicks = systemSchema.table(
  'automation_cron_ticks',
  {
    automationName: text('automation_name').notNull(),
    entry: text('entry').notNull(),
    tickAt: timestamp('tick_at', { withTimezone: true }).notNull(),
    claimedAt: timestamp('claimed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.automationName, table.entry, table.tickAt] })]
)
