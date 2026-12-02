/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { looseIsoDateTime } from '@/domain/kernel/config-parsing/formats'

/**
 * Account export — one fact an agent remembers about the caller
 *
 * A `system.ai_facts` row whose `user_id` is the caller: the long-term memory
 * an agent inferred about them, which is personal data by construction. The
 * row's `metadata` is the store's own bookkeeping and is left out.
 */
export const accountExportAiFactSchema = Schema.Struct({
  id: Schema.String.annotate({ description: 'Fact identifier' }),
  namespace: Schema.String.annotate({
    description: 'The memory namespace the agent keeps the fact in',
  }),
  agentName: Schema.String.annotate({ description: 'The agent that remembers the fact' }),
  fact: Schema.String.annotate({ description: 'The fact, as the agent stored it' }),
  learnedAt: looseIsoDateTime({ description: 'ISO 8601 timestamp the fact was stored' }),
}).annotate({ identifier: 'AccountExportAiFact' })

/**
 * Account export — what the caller spent with one agent in one allowance period
 *
 * A `system.ai_member_usage` row whose `user_id` is the caller: the tokens her
 * turns with an agent cost in one period of its allowance for each member.
 */
export const accountExportAiMemberUsageSchema = Schema.Struct({
  agentName: Schema.String.annotate({ description: 'The agent the tokens were spent with' }),
  periodStart: looseIsoDateTime({ description: 'ISO 8601 timestamp the period began (UTC)' }),
  tokens: Schema.Finite.annotate({ description: 'Tokens her turns cost in the period' }),
}).annotate({ identifier: 'AccountExportAiMemberUsage' })
