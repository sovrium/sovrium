/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data } from 'effect'
import type { Effect } from 'effect'

/** A read or a write of `system.ai_agent_daily_usage` failed. */
export class AiAgentDailyUsageDatabaseError extends Data.TaggedError(
  'AiAgentDailyUsageDatabaseError'
)<{
  readonly cause: unknown
}> {}

/** One agent's spending on one UTC calendar day. */
export interface AiAgentDayKey {
  readonly agent: string
  /** The UTC calendar day, `YYYY-MM-DD`. */
  readonly day: string
}

/**
 * AI Agent Daily Usage Repository Port.
 *
 * What each agent spent toward its daily token budget (`limits.maxTokensPerDay`),
 * kept in `system.ai_agent_daily_usage` so a restart, every in-process server
 * and a second process on the same database read the same figure. Nothing is
 * counted in memory.
 */
export class AiAgentDailyUsageRepository extends Context.Service<
  AiAgentDailyUsageRepository,
  {
    /** The tokens the agent spent on the day; 0 when nothing was. */
    readonly spent: (key: AiAgentDayKey) => Effect.Effect<number, AiAgentDailyUsageDatabaseError>
    /**
     * Reserve `tokens` of the day for a model call about to start, in ONE
     * conditional statement: added only when the stored figure plus `tokens`
     * stays within `max`. Answers whether it was added; the database decides
     * between calls, processes and servers on one database.
     */
    readonly reserve: (
      key: AiAgentDayKey & { readonly tokens: number; readonly max: number }
    ) => Effect.Effect<boolean, AiAgentDailyUsageDatabaseError>
    /**
     * Add `tokens` (negative to give some back) to the day's figure in ONE
     * statement, without a condition: the settlement of a reserved call.
     */
    readonly add: (
      key: AiAgentDayKey & { readonly tokens: number }
    ) => Effect.Effect<void, AiAgentDailyUsageDatabaseError>
  }
>()('AiAgentDailyUsageRepository') {}
