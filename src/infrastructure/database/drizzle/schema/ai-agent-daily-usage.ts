/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { text, integer, primaryKey } from 'drizzle-orm/pg-core'
import { systemSchema } from './migration-audit'

/**
 * AI Agent Daily Usage Table
 *
 * What each agent spent toward its daily token budget (`limits.maxTokensPerDay`)
 * on one UTC calendar day: one row per agent and day, its `tokens` added to in
 * one statement after each model call. `day` is the UTC day as text
 * (`YYYY-MM-DD`), never a `date` column, so no driver can shift it by a time
 * zone. A row names an agent and a day, never a person. Rows of past days go
 * after 400 days.
 */
export const aiAgentDailyUsage = systemSchema.table(
  'ai_agent_daily_usage',
  {
    agent: text('agent').notNull(),
    day: text('day').notNull(),
    tokens: integer('tokens').notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.agent, table.day] })]
)
