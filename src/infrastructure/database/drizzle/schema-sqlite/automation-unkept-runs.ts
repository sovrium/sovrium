/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { integer, primaryKey, text } from 'drizzle-orm/sqlite-core'
import { systemTable } from './table-helpers'

/** Automation Unkept Runs Table — sqlite-core mirror of `schema/automation-unkept-runs.ts`. */
export const automationUnkeptRuns = systemTable(
  'automation_unkept_runs',
  {
    automationName: text('automation_name').notNull(),
    hour: text('hour').notNull(),
    runs: integer('runs').notNull().default(0),
    clientErrors: integer('client_errors').notNull().default(0),
    totalMs: integer('total_ms').notNull().default(0),
    slowestMs: integer('slowest_ms').notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.automationName, table.hour] })]
)
