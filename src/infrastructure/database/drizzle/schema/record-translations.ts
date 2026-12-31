/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { text, primaryKey } from 'drizzle-orm/pg-core'
import { systemSchema } from './migration-audit'

/**
 * Record Translations Table
 *
 * The memory of the AI translation step: for each record, field and target
 * language it translated, the sha256 of the source text, of the settings it
 * applied and of the value it wrote. HASHES ONLY, never a text, so the table
 * holds nothing the record does not. Keyed by the record alone (an instance
 * serves one app): renaming the app leaves it whole, and the migration that
 * renames a table or a field renames its rows. A row lasts as long as its
 * record: every path that removes a record for good removes it in the same
 * transaction, and the start-up and daily sweeps take those a record left
 * another way.
 */
export const recordTranslations = systemSchema.table(
  'record_translations',
  {
    tableName: text('table_name').notNull(),
    recordId: text('record_id').notNull(),
    fieldName: text('field_name').notNull(),
    language: text('language').notNull(),
    sourceHash: text('source_hash').notNull(),
    settingsHash: text('settings_hash').notNull(),
    valueHash: text('value_hash').notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.tableName, table.recordId, table.fieldName, table.language],
    }),
  ]
)
