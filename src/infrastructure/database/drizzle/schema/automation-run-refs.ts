/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { index, primaryKey, text } from 'drizzle-orm/pg-core'
import { automationRuns } from './automation'
import { systemSchema } from './migration-audit'

/**
 * Automation Run Refs Table
 *
 * Which records each run read, by id — never a value: a record trigger's
 * captured record and the rows it links, a record step's records, an agent's
 * tool calls, a script's calls, and what a synchronous call's run read. Erasing
 * an account scrubs exactly the runs that read one of its records, a record
 * naming it, or a record removed with its own. `record_id` is `'*'` when a run
 * read a whole table, or read more than the per-run cap; a row with an empty
 * `table_name` marks a run recorded before runs kept refs. A name starting with
 * `@`, which no table can take, is a person's: `run-named-people-service.ts`.
 */
export const automationRunRefs = systemSchema.table(
  'automation_run_refs',
  {
    runId: text('run_id')
      .notNull()
      .references(() => automationRuns.id, { onDelete: 'cascade' }),
    tableName: text('table_name').notNull(),
    recordId: text('record_id').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.runId, table.tableName, table.recordId] }),
    index('automation_run_refs_record_idx').on(table.tableName, table.recordId),
  ]
)
