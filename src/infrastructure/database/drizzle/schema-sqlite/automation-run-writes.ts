/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { text, integer, index, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { automationRuns } from './automation'
import { systemTable } from './table-helpers'

/**
 * Automation Run Writes Table (SQLite mirror of `schema/automation-run-writes.ts`)
 *
 * The record writes a run of an automation with `onFailure: rollback` made, in
 * order, so a failed run can undo them newest first. Rows live as long as the run.
 */
export const automationRunWrites = systemTable(
  'automation_run_writes',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    runId: text('run_id')
      .notNull()
      .references(() => automationRuns.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    tableName: text('table_name').notNull(),
    recordId: text('record_id'),
    kind: text('kind').notNull(),
    previous: text('previous').notNull(),
    bytes: integer('bytes').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    uniqueIndex('automation_run_writes_run_seq_unique').on(table.runId, table.seq),
    index('automation_run_writes_record_idx').on(table.tableName, table.recordId),
  ]
)
