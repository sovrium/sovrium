/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { text, timestamp, integer, index, primaryKey } from 'drizzle-orm/pg-core'
import { users } from '../../../auth/better-auth/schema'
import { systemSchema } from './migration-audit'

/**
 * AI Member Usage Table
 *
 * What each signed-in member spent with an agent in one allowance period
 * (`agents[].limits.perMember`): one row per agent, member and period, its
 * `tokens` added to in one statement after each turn. The period's first
 * instant is the key, so a new period starts a new row. Deleted with the
 * account on erasure; rows of past periods go after 400 days.
 */
export const aiMemberUsage = systemSchema.table(
  'ai_member_usage',
  {
    agent: text('agent').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    periodStart: timestamp('period_start', { withTimezone: true }).notNull(),
    tokens: integer('tokens').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.agent, table.userId, table.periodStart] }),
    index('ai_member_usage_user_id_idx').on(table.userId),
  ]
)
