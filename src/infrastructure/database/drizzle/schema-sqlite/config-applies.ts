/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { integer, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { systemTable } from './table-helpers'

/**
 * The configurations a database recorded — sqlite-core mirror of
 * `schema/config-applies.ts`, physical table `system_config_applies`. The two
 * maps are `text(…, { mode: 'json' })` and `applied_at` an epoch in
 * milliseconds, SQLite having neither `jsonb` nor `timestamptz`.
 */
export const configApplies = systemTable(
  'config_applies',
  {
    version: text('version').notNull(),
    previousVersion: text('previous_version').notNull().default(''),
    generation: integer('generation').notNull(),
    source: text('source').notNull(),
    appliedAt: integer('applied_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    pageHashes: text('page_hashes', { mode: 'json' }).notNull(),
    fileHashes: text('file_hashes', { mode: 'json' }),
  },
  (table) => [uniqueIndex('config_applies_version_unique').on(table.version)]
)

/** The runs an apply queued and no process started yet — mirror of `schema/config-applies.ts`. */
export const configApplyRuns = systemTable('config_apply_runs', {
  runId: text('run_id').primaryKey(),
  version: text('version').notNull(),
  queuedAt: integer('queued_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
})
