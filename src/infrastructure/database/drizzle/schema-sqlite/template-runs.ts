/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { integer, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { systemTable } from './table-helpers'

/**
 * The repeat ledger of record templates — sqlite-core mirror of
 * `schema/template-runs.ts`.
 */
export const templateRuns = systemTable(
  'template_runs',
  {
    tableName: text('table_name').notNull(),
    templateName: text('template_name').notNull(),
    scheduledAt: integer('scheduled_at', { mode: 'timestamp_ms' }).notNull(),
    recordId: text('record_id'),
    organizationId: text('organization_id'),
  },
  (table) => [
    // One run per slot in each organisation; rows of no organisation stay unique through the `coalesce`.
    uniqueIndex('template_runs_slot_organization_unique').on(
      table.tableName,
      table.templateName,
      table.scheduledAt,
      sql`coalesce(organization_id, '')`
    ),
  ]
)
