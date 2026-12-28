/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { text, timestamp, unique } from 'drizzle-orm/pg-core'
import { users } from '../../../auth/better-auth/schema'
import { systemSchema } from './migration-audit'

/**
 * Form clocks — when a signed-in respondent first opened a form with a time
 * limit (`availability.timeLimit`).
 *
 * One row per `(user_id, form_name)` in each customer organisation: `started_at` is the instant her
 * countdown counts from, so reopening the form, on this device or another,
 * continues it. Deleted when she submits. Personal data: listed in her account
 * export while it exists and deleted with her account (the foreign key
 * cascades).
 */
export const formClocks = systemSchema.table(
  'form_clocks',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    formName: text('form_name').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    organizationId: text('organization_id'),
  },
  (table) => [
    // One clock per person and form in each organisation; NULLS NOT DISTINCT keeps rows of no organisation unique too.
    unique('form_clocks_user_form_organization_unique')
      .on(table.userId, table.formName, table.organizationId)
      .nullsNotDistinct(),
  ]
)
