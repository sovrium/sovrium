/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, type Option } from 'effect'
import {
  AgentGuard,
  type AgentLimitCheck,
  type AgentRateDecision,
} from '@/application/ports/services/agent-guard'

/**
 * The agent's action rate limit for one run: the shared chat limiter when the
 * operator set `AI_CHAT_RATE_LIMIT`, the ceiling of the agent's role otherwise.
 * `record: false` asks without counting.
 */
export const checkAgentRunRate = (
  agent: { readonly name: string; readonly role: string },
  options: AgentLimitCheck = {}
): Effect.Effect<AgentRateDecision, never, AgentGuard> =>
  Effect.flatMap(Effect.service(AgentGuard), (guard) => guard.checkRateLimit(agent, options)).pipe(
    Effect.withSpan('agents.limits.rate', { attributes: { agent: agent.name } })
  )

/**
 * The agent's `maxActionsPerMinute` window for one run: `true` when it is
 * spent and the run is deferred. A deferred run takes no place in the window.
 */
export const isAgentRunDeferred = (
  agent: { readonly name: string; readonly maxActionsPerMinute: number },
  options: AgentLimitCheck = {}
): Effect.Effect<boolean, never, AgentGuard> =>
  Effect.flatMap(Effect.service(AgentGuard), (guard) =>
    guard.checkActionWindow(agent, options)
  ).pipe(Effect.withSpan('agents.limits.action-window', { attributes: { agent: agent.name } }))

/**
 * Run `program` while holding one of the agent's `maxConcurrentTasks` slots,
 * or answer `None` without running it when every slot is taken. A slot taken
 * is released however the program ends: success, failure or interruption.
 */
export const withAgentTaskSlot = <A, E, R>(
  agent: { readonly name: string; readonly maxConcurrentTasks: number },
  program: Effect.Effect<A, E, R>
): Effect.Effect<Option.Option<A>, E, R | AgentGuard> =>
  Effect.flatMap(Effect.service(AgentGuard), (guard) =>
    Effect.acquireUseRelease(
      guard.acquireTaskSlot(agent),
      (held) => (held ? Effect.asSome(program) : Effect.succeedNone),
      (held) => (held ? guard.releaseTaskSlot(agent.name) : Effect.void)
    )
  ).pipe(Effect.withSpan('agents.limits.task-slot', { attributes: { agent: agent.name } }))

/**
 * Charge one run to the agent's rate limit and action window, whatever they
 * answer: for a run whose gates only asked, and whose actions charged nothing.
 */
export const chargeAgentRun = (agent: {
  readonly name: string
  readonly role: string
  readonly maxActionsPerMinute: number
}): Effect.Effect<void, never, AgentGuard> =>
  Effect.flatMap(Effect.service(AgentGuard), (guard) =>
    Effect.andThen(guard.checkRateLimit(agent, {}), guard.checkActionWindow(agent, {}))
  ).pipe(
    Effect.asVoid,
    Effect.withSpan('agents.limits.charge-run', { attributes: { agent: agent.name } })
  )
