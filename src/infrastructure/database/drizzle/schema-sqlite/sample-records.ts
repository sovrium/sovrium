/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { index, integer, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { systemTable } from './table-helpers'

/**
 * The records and accounts a seed run created — sqlite-core mirror of
 * `schema/sample-records.ts`, physical table `system_sample_records`, whose
 * `noted_at` is an epoch in milliseconds, SQLite having no `timestamptz`.
 */
export const sampleRecords = systemTable(
  'sample_records',
  {
    kind: text('kind').notNull(),
    tableName: text('table_name').notNull().default(''),
    recordId: text('record_id').notNull(),
    email: text('email'),
    organizationId: text('organization_id'),
    notedAt: integer('noted_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    uniqueIndex('sample_records_entry_unique').on(table.kind, table.tableName, table.recordId),
    index('sample_records_organization_idx').on(table.organizationId),
  ]
)
