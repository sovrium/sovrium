/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { integer, primaryKey, text } from 'drizzle-orm/sqlite-core'
import { systemTable } from './table-helpers'

/** Automation Cron Ticks Table — sqlite-core mirror of `schema/automation-cron-ticks.ts`. */
export const automationCronTicks = systemTable(
  'automation_cron_ticks',
  {
    automationName: text('automation_name').notNull(),
    entry: text('entry').notNull(),
    tickAt: integer('tick_at', { mode: 'timestamp_ms' }).notNull(),
    claimedAt: integer('claimed_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [primaryKey({ columns: [table.automationName, table.entry, table.tickAt] })]
)
