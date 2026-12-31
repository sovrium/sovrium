/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { text, primaryKey } from 'drizzle-orm/sqlite-core'
import { systemTable } from './table-helpers'

/** Record Translations Table — sqlite-core mirror of `schema/record-translations.ts`. */
export const recordTranslations = systemTable(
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
