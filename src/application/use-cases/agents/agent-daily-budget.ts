/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An agent's daily token budget (`limits.maxTokensPerDay`): the figure the
 * usage route reads.
 *
 * The figure is read from `system.ai_agent_daily_usage` every time, never
 * counted in memory, so a restart and a second server process on the same
 * database read the same one. It holds what settled calls cost and the
 * estimates of calls still in flight, which each call reserves before it
 * starts (`AgentGuard.reserveTokens`, through `meterModelStep`).
 */

import { DateTime, Effect } from 'effect'
import { AiAgentDailyUsageRepository } from '@/application/ports/repositories/ai/ai-agent-daily-usage-repository'
import { agentBudgetDay } from '@/domain/models/app/agents/agent-daily-budget-service'

/** The agent's figures for the current UTC day. */
export interface AgentDayFigure {
  readonly tokensUsedToday: number
  readonly maxTokensPerDay: number
  /** The UTC calendar day, `YYYY-MM-DD`. */
  readonly day: string
}

/** What the agent spent on the current UTC day, reservations in flight included. */
export const readAgentDay = Effect.fn('agents.daily-budget.read')(function* (
  agentName: string,
  maxTokensPerDay: number
) {
  const usage = yield* AiAgentDailyUsageRepository
  const day = agentBudgetDay(yield* DateTime.now)
  const tokensUsedToday = yield* usage.spent({ agent: agentName, day })
  const figure: AgentDayFigure = { tokensUsedToday, maxTokensPerDay, day }
  return figure
})
