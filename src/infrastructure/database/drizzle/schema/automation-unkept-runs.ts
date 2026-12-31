/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { bigint, integer, primaryKey, text } from 'drizzle-orm/pg-core'
import { systemSchema } from './migration-audit'

/**
 * Automation Unkept Runs Table
 *
 * The runs counted rather than kept in the run history (a read-only webhook
 * run, any successful run of a `history: none` trigger), one row per
 * automation and UTC hour: how many, how many answered 4xx, their total and
 * their longest duration, each added to in one statement as a run ends. `hour`
 * is the UTC hour as text (`YYYY-MM-DDTHH`), never a timestamp column, so no
 * driver can shift it by a time zone. A row names an automation and an hour,
 * never a person or a value. Rows go with the run history's retention.
 */
export const automationUnkeptRuns = systemSchema.table(
  'automation_unkept_runs',
  {
    automationName: text('automation_name').notNull(),
    hour: text('hour').notNull(),
    runs: integer('runs').notNull().default(0),
    clientErrors: integer('client_errors').notNull().default(0),
    totalMs: bigint('total_ms', { mode: 'number' }).notNull().default(0),
    slowestMs: integer('slowest_ms').notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.automationName, table.hour] })]
)
