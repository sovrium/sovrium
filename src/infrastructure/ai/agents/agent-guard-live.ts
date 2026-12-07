/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { DateTime, Effect, Layer, type Cause } from 'effect'
import { AiAgentDailyUsageRepository } from '@/application/ports/repositories/ai/ai-agent-daily-usage-repository'
import {
  AgentGuard,
  type AgentLimitCheck,
  type AgentRateDecision,
  type TokenReservation,
} from '@/application/ports/services/agent-guard'
import { AgentCallRefused } from '@/application/ports/services/ai-service'
import {
  agentBudgetDay,
  agentCallRefusalSentence,
  secondsUntilNextUtcDay,
  type AgentCallRefusalReason,
} from '@/domain/models/app/agents/agent-daily-budget-service'
import {
  checkChatRateLimit,
  resolveChatRateLimitConfig,
} from '@/infrastructure/ai/agents/chat-rate-limit'
import { AiAgentDailyUsageRepositoryLive } from '@/infrastructure/database/repositories/ai/ai-agent-daily-usage-repository-live'
import { logError } from '@/infrastructure/logging/logger'
import {
  acquireConcurrencySlot,
  checkActionRateLimit,
  releaseConcurrencySlot,
} from './agent-limits'
import { checkAgentRateLimit } from './agent-rate-limit'

/** Log a stored-budget failure by its kind and the agent, never with the query. */
const logBudgetFailure =
  (what: string, agent: string) =>
  (cause: Cause.Cause<unknown>): Effect.Effect<void> =>
    Effect.sync(() =>
      logError(
        `[agents] ${what}`,
        new Error(
          cause.reasons
            .map((reason) =>
              reason._tag === 'Fail' && typeof reason.error === 'object' && reason.error !== null
                ? String((reason.error as { readonly _tag?: unknown })._tag ?? 'Fail')
                : reason._tag
            )
            .join(', ')
        ),
        { agent }
      )
    )

/** The refusal of a call whose day could not hold it (saying when it starts again), or could not be read. */
const refused = (
  agent: string,
  reason: AgentCallRefusalReason,
  now?: DateTime.Utc
): AgentCallRefused =>
  new AgentCallRefused({
    agent,
    reason,
    message: agentCallRefusalSentence(agent, reason),
    ...(now === undefined ? {} : { retryAfterSeconds: secondsUntilNextUtcDay(now) }),
  })

/**
 * The agent's action rate limit: the shared chat limiter, keyed by its name,
 * when the operator set `AI_CHAT_RATE_LIMIT`; the ceiling of its role
 * otherwise. One synchronous decide-and-record, so no second request slips in
 * between the check and the count.
 */
const agentRateLimit = (
  agent: { readonly name: string; readonly role: string },
  options: AgentLimitCheck
): AgentRateDecision => {
  const { limited, retryAfter } =
    resolveChatRateLimitConfig().limit !== undefined
      ? checkChatRateLimit(`agent:${agent.name}`, options)
      : checkAgentRateLimit(agent.name, agent.role, options)
  return { limited, retryAfter }
}

/**
 * The agent counters.
 *
 * The rate limit mirrors the run-level gate the agent routes apply: when the
 * operator configured the shared chat limiter (`AI_CHAT_RATE_LIMIT`) an agent
 * is throttled under it, keyed by its name; otherwise under the ceiling of the
 * role it acts with. The action window then applies `maxActionsPerMinute`.
 * Both are process-local windows of a minute; the in-flight task slots
 * (`maxConcurrentTasks`) are process-local too. The daily token budget is
 * stored (`system.ai_agent_daily_usage`): a call's estimate is reserved by one
 * conditional statement before it starts, and its cost replaces the estimate
 * once it ended.
 */
const agentGuard = Effect.map(AiAgentDailyUsageRepository, (usage) =>
  AgentGuard.of({
    admitAction: (agent) =>
      Effect.sync(() => {
        if (agentRateLimit(agent, {}).limited) return 'rate-limited' as const
        return checkActionRateLimit(agent.name, agent.maxActionsPerMinute).queued
          ? ('queued' as const)
          : undefined
      }),
    checkRateLimit: (agent, options) => Effect.sync(() => agentRateLimit(agent, options)),
    checkActionWindow: (agent, options) =>
      Effect.sync(
        () => checkActionRateLimit(agent.name, agent.maxActionsPerMinute, options).queued
      ),
    acquireTaskSlot: (agent) =>
      Effect.sync(() => acquireConcurrencySlot(agent.name, agent.maxConcurrentTasks)),
    releaseTaskSlot: (agentName) => Effect.sync(() => releaseConcurrencySlot(agentName)),
    reserveTokens: ({ agent, maxTokensPerDay, tokens }) =>
      Effect.flatMap(DateTime.now, (now) => {
        const day = agentBudgetDay(now)
        return usage.reserve({ agent, day, tokens, max: maxTokensPerDay }).pipe(
          Effect.tapCause(logBudgetFailure('a daily token budget could not be read', agent)),
          Effect.mapError(() => refused(agent, 'budget-unreadable')),
          Effect.flatMap((admitted) =>
            admitted
              ? Effect.succeed<TokenReservation>({ agent, day, tokens })
              : Effect.fail(refused(agent, 'budget-exhausted', now))
          )
        )
      }).pipe(Effect.withSpan('agents.daily-budget.reserve')),
    settleTokens: (reservation, cost) =>
      cost === reservation.tokens
        ? Effect.void
        : usage
            .add({
              agent: reservation.agent,
              day: reservation.day,
              tokens: Math.max(0, cost) - reservation.tokens,
            })
            .pipe(
              Effect.tapCause(
                logBudgetFailure(
                  'a daily token budget settlement was not written',
                  reservation.agent
                )
              ),
              // effect-swallow: the reservation stays counted, so a settlement that cannot be written never makes the day stop growing.
              Effect.orElseSucceed(() => undefined),
              Effect.withSpan('agents.daily-budget.settle')
            ),
  })
)

/** The agent counters, over whichever daily-usage store the context holds. */
export const AgentGuardOverUsage = Layer.effect(AgentGuard, agentGuard)

/** The agent counters, over the stored daily usage. */
export const AgentGuardLive = AgentGuardOverUsage.pipe(
  Layer.provide(AiAgentDailyUsageRepositoryLive)
)
