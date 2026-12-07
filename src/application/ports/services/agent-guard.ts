/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, type Effect } from 'effect'
import type { AgentCallRefused } from './ai-service'

/** Why the guard refused one agent action. */
export type AgentGuardRefusal =
  /** The agent tripped its action rate limit (role ceiling, or the shared chat limiter). */
  | 'rate-limited'
  /** The agent spent its `maxActionsPerMinute` window: the action is deferred, not run. */
  | 'queued'

/** What a model call reserved of its agent's day: the agent, the UTC day and the estimate. */
export interface TokenReservation {
  readonly agent: string
  /** The UTC calendar day, `YYYY-MM-DD`, the estimate was added to. */
  readonly day: string
  readonly tokens: number
}

/** Whether a check counts the attempt (the default) or only asks. */
export interface AgentLimitCheck {
  /** `false`: decide without recording, for a gate whose run is charged later. */
  readonly record?: boolean
}

/** An agent's rate-limit decision. */
export interface AgentRateDecision {
  readonly limited: boolean
  /** Whole seconds until the window admits the agent again (a refusal only). */
  readonly retryAfter: number
}

/**
 * Agent Guard Port
 *
 * The process-wide counters an agent's declared limits are checked against:
 * its action rate limit, its per-minute action window, its in-flight task
 * slots, and its daily token budget, reserved before each model call and
 * settled after it. The DECISIONS
 * (what a limit resolves to, which role gets which ceiling) are domain rules;
 * this port is the state they are applied to, so every surface that runs an
 * agent counts against the same windows ([internal ref] D2).
 */
export class AgentGuard extends Context.Service<
  AgentGuard,
  {
    /**
     * Admit one agent action through the rate limit, then the action window.
     * An admitted action is recorded; a refused one is not.
     */
    readonly admitAction: (agent: {
      readonly name: string
      readonly role: string
      readonly maxActionsPerMinute: number
    }) => Effect.Effect<AgentGuardRefusal | undefined>
    /**
     * The agent's action rate limit alone: the shared chat limiter, keyed by
     * the agent's name, when the operator set `AI_CHAT_RATE_LIMIT`; the
     * ceiling of its role otherwise. An admitted attempt is recorded unless
     * `record` is `false`; a refused one never is.
     */
    readonly checkRateLimit: (
      agent: { readonly name: string; readonly role: string },
      options: AgentLimitCheck
    ) => Effect.Effect<AgentRateDecision>
    /**
     * The agent's `maxActionsPerMinute` window alone: `true` when it is spent
     * (the action is deferred). An admitted action is recorded unless
     * `record` is `false`; a deferred one never is.
     */
    readonly checkActionWindow: (
      agent: { readonly name: string; readonly maxActionsPerMinute: number },
      options: AgentLimitCheck
    ) => Effect.Effect<boolean>
    /**
     * Take one of the agent's `maxConcurrentTasks` slots: `false`, taking
     * nothing, when every slot is held. A slot taken is owed one
     * `releaseTaskSlot`.
     */
    readonly acquireTaskSlot: (agent: {
      readonly name: string
      readonly maxConcurrentTasks: number
    }) => Effect.Effect<boolean>
    /** Give back a slot `acquireTaskSlot` took. */
    readonly releaseTaskSlot: (agentName: string) => Effect.Effect<void>
    /**
     * Reserve a model call's estimate of the agent's day before the call
     * starts: added only while the stored day plus the estimate stays within
     * `maxTokensPerDay`. Fails with `AgentCallRefused` when it does not fit
     * (`budget-exhausted`) or the day cannot be read or written
     * (`budget-unreadable`); either way nothing was reserved.
     */
    readonly reserveTokens: (call: {
      readonly agent: string
      readonly maxTokensPerDay: number
      readonly tokens: number
    }) => Effect.Effect<TokenReservation, AgentCallRefused>
    /**
     * Settle a reserved call once it ended: its cost replaces its estimate,
     * the difference added to the day it was reserved on, once. A settlement
     * that cannot be written is logged and leaves the reservation counted.
     */
    readonly settleTokens: (reservation: TokenReservation, cost: number) => Effect.Effect<void>
  }
>()('AgentGuard') {}
