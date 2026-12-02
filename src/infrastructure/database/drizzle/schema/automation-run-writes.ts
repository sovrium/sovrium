/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { text, timestamp, integer, index, uniqueIndex } from 'drizzle-orm/pg-core'
import { automationRuns } from './automation'
import { systemSchema } from './migration-audit'

/**
 * Automation Run Writes Table
 *
 * The record writes a run of an automation with `onFailure: rollback` made,
 * one row per create, update or deletion, in the order it made them (`seq`),
 * so a failed run can undo them newest first. `previous` holds, as JSON text,
 * the values the write replaced and the values it left, for the columns it
 * changed only; `bytes` is its size, counted against the run's bound. Rows
 * live as long as the run: they are deleted when it ends, by a `flow/commit`
 * step for the writes before it, and with the run itself.
 */
export const automationRunWrites = systemSchema.table(
  'automation_run_writes',
  {
    id: text('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    runId: text('run_id')
      .notNull()
      .references(() => automationRuns.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    tableName: text('table_name').notNull(),
    recordId: text('record_id'),
    kind: text('kind').notNull(),
    previous: text('previous').notNull(),
    bytes: integer('bytes').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('automation_run_writes_run_seq_unique').on(table.runId, table.seq),
    index('automation_run_writes_record_idx').on(table.tableName, table.recordId),
  ]
)
