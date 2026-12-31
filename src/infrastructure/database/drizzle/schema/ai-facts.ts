/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { text, timestamp, jsonb, index } from 'drizzle-orm/pg-core'
import { users } from '../../../auth/better-auth/schema'
import { systemSchema } from './migration-audit'

/**
 * AI Facts Table
 *
 * Persistent learned facts extracted from agent conversations
 * Each row is an atomic fact scoped by
 * `namespace` (declared on the agent's `memory.facts.namespace`),
 * `agentName`, and `userId` so a fact stays in its namespace and with its person.
 *
 * The `maxFacts` cap declared on the agent is enforced FIFO by `created_at`.
 */
export const aiFacts = systemSchema.table(
  'ai_facts',
  {
    id: text('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    namespace: text('namespace').notNull(),
    agentName: text('agent_name').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    fact: text('fact').notNull(),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    organizationId: text('organization_id'),
  },
  (table) => [
    index('ai_facts_namespace_idx').on(table.namespace),
    index('ai_facts_agentName_idx').on(table.agentName),
    index('ai_facts_userId_idx').on(table.userId),
    index('ai_facts_createdAt_idx').on(table.createdAt),
  ]
)
