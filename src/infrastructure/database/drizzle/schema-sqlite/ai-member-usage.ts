/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { text, integer, index, primaryKey } from 'drizzle-orm/sqlite-core'
import { users } from './auth-tables'
import { systemTable } from './table-helpers'

/** AI Member Usage Table — sqlite-core mirror of `schema/ai-member-usage.ts`. */
export const aiMemberUsage = systemTable(
  'ai_member_usage',
  {
    agent: text('agent').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    periodStart: integer('period_start', { mode: 'timestamp_ms' }).notNull(),
    tokens: integer('tokens').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.agent, table.userId, table.periodStart] }),
    index('ai_member_usage_user_id_idx').on(table.userId),
  ]
)
