/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { text, integer, primaryKey } from 'drizzle-orm/sqlite-core'
import { systemTable } from './table-helpers'

/** AI Agent Daily Usage Table — sqlite-core mirror of `schema/ai-agent-daily-usage.ts`. */
export const aiAgentDailyUsage = systemTable(
  'ai_agent_daily_usage',
  {
    agent: text('agent').notNull(),
    day: text('day').notNull(),
    tokens: integer('tokens').notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.agent, table.day] })]
)
