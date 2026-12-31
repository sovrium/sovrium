/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { integer, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { users } from './auth-tables'
import { systemTable } from './table-helpers'

/**
 * Form clocks — sqlite-core mirror of `schema/form-clocks.ts`.
 */
export const formClocks = systemTable(
  'form_clocks',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    formName: text('form_name').notNull(),
    startedAt: integer('started_at', { mode: 'timestamp_ms' }).notNull(),
    organizationId: text('organization_id'),
  },
  (table) => [
    // One clock per person and form in each organisation; rows of no organisation stay unique through the `coalesce`.
    uniqueIndex('form_clocks_user_form_organization_unique').on(
      table.userId,
      table.formName,
      sql`coalesce(organization_id, '')`
    ),
  ]
)
