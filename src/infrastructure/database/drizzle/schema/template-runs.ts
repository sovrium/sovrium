/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { text, timestamp, unique } from 'drizzle-orm/pg-core'
import { systemSchema } from './migration-audit'

/**
 * The repeat ledger of record templates: one row per run of a repeating
 * template, keyed by its table, its template, the minute its cron named and the
 * customer organisation it ran for.
 *
 * The row is inserted only if absent, in the same transaction as the record
 * the run creates, so two ticks racing on one minute, two servers on one
 * database, or the token-gated route beside the timer, create a slot's record
 * once. A run that fails rolls its row back with it.
 *
 * Holds identifiers only: the table, the template, the minute and the id of
 * the record created. Nothing here names a person.
 */
export const templateRuns = systemSchema.table(
  'template_runs',
  {
    tableName: text('table_name').notNull(),
    templateName: text('template_name').notNull(),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }).notNull(),
    recordId: text('record_id'),
    organizationId: text('organization_id'),
  },
  (table) => [
    // One run per slot in each organisation; NULLS NOT DISTINCT keeps rows of no organisation unique too.
    unique('template_runs_slot_organization_unique')
      .on(table.tableName, table.templateName, table.scheduledAt, table.organizationId)
      .nullsNotDistinct(),
  ]
)
