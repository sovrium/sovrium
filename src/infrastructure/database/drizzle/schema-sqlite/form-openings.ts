/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { integer, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { systemTable } from './table-helpers'

/**
 * Form openings — sqlite-core mirror of `schema/form-openings.ts`.
 */
export const formOpenings = systemTable(
  'form_openings',
  {
    formName: text('form_name').notNull(),
    openingKey: text('opening_key').notNull(),
    at: integer('at', { mode: 'timestamp_ms' }).notNull(),
    isOpen: integer('is_open', { mode: 'boolean' }).notNull().default(false),
  },
  (table) => [uniqueIndex('form_openings_form_key_unique').on(table.formName, table.openingKey)]
)
