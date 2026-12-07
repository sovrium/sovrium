/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The operational pre-flight gates every agent run passes through.
 *
 * Shared by BOTH caller-facing entry points — `POST /api/agents/:name/execute`
 * and `POST /api/agents/:name/schedule/trigger`. They live in one module rather
 * than being re-stated per route on purpose: the manual schedule trigger is a
 * second way to run the same agent under the same privileged identity, and for
 * as long as it carried no gates of its own an operator who capped an agent at
 * two actions a minute got that cap on `/execute` and no cap at all here
 * Sharing the code is what makes "the same
 * gates" true by construction instead of by two copies staying in step.
 *
 * The counters themselves are the `AgentGuard` port's, reached through the
 * agent-limit use-cases: these gates only turn a decision into an answer.
 */

import { Effect, Option } from 'effect'
import {
  chargeAgentRun,
  checkAgentRunRate,
  isAgentRunDeferred,
  withAgentTaskSlot,
} from '@/application/use-cases/agents/agent-run-limits'
import { executeResultSchema } from '@/domain/models/api/agents/agents'
import { ApiErrorCode } from '@/domain/models/api/error'
import { resolveAgentLimits } from '@/domain/models/app/agents/agent-gate-validation'
import { errorBody } from '@/presentation/api/runtime/auth-helpers'
import { shapedJson } from '@/presentation/api/runtime/run-effect'
import type { AgentLimitCheck } from '@/application/ports/services/agent-guard'
import type { Agent } from '@/domain/models/app/agents/agent'
import type { Context } from 'hono'

/**
 * Disabled-agent and action-rate-limit gates.
 *
 * Answers a short-circuit `Response` when the run must be denied — a disabled
 * agent (CROSS-004, SCHEDULE-007) or one that has tripped its action rate limit
 * (CROSS-005, SCHEDULE-010). Both run BEFORE the request body is parsed and
 * before any AI round-trip, so the provider is never called on a denied
 * request. Answers `undefined` when the run may proceed.
 *
 * When the operator configured the shared AI-chat rate limit
 * (`AI_CHAT_RATE_LIMIT`), an agent is throttled under the SAME limiter as human
 * chat, keyed by its name; otherwise under the role-proportional ceiling.
 */
export const checkExecutionGates = (c: Context, agent: Agent, options: AgentLimitCheck = {}) =>
  Effect.gen(function* () {
    if (agent.enabled === false) {
      return c.json(
        errorBody({
          error: `Agent '${agent.name}' is disabled and cannot execute actions.`,
          code: ApiErrorCode.FORBIDDEN,
        }),
        403
      )
    }
    const rate = yield* checkAgentRunRate(agent, options)
    if (!rate.limited) return undefined
    return c.json(
      errorBody({
        error: `Agent '${agent.name}' has exceeded its action rate limit.`,
        code: ApiErrorCode.RATE_LIMITED,
      }),
      429,
      { 'Retry-After': rate.retryAfter.toString() }
    )
  })

/** The 202 a deferred run answers: the action is queued, not dropped. */
const queued = (c: Context, agent: Agent, reason: string): Response =>
  shapedJson(c, { status: 'queued', agent: agent.name, reason }, executeResultSchema, 202)

/**
 * Operational-limit gate around one run.
 *
 * Checked BEFORE the AI round-trip so an over-budget action never reaches the
 * provider. Answers a 202 `queued` response when the agent has exhausted its
 * `maxActionsPerMinute` window or has no free `maxConcurrentTasks` slot;
 * otherwise runs `program` while holding a concurrency slot, released on
 * every exit.
 *
 * A `maxActionsPerMinute` refusal claims no action-window place; neither
 * refusal claims a concurrency slot — the action is deferred, not dropped.
 */
export const withinLimitGates = <E, R>(
  c: Context,
  agent: Agent,
  options: AgentLimitCheck,
  program: Effect.Effect<Response, E, R>
) =>
  Effect.gen(function* () {
    const limits = resolveAgentLimits(agent.limits)
    const deferred = yield* isAgentRunDeferred(
      { name: agent.name, maxActionsPerMinute: limits.maxActionsPerMinute },
      options
    )
    if (deferred) return queued(c, agent, 'maxActionsPerMinute exceeded')
    const ran = yield* withAgentTaskSlot(
      { name: agent.name, maxConcurrentTasks: limits.maxConcurrentTasks },
      program
    )
    return Option.getOrElse(ran, () => queued(c, agent, 'maxConcurrentTasks reached'))
  })

/**
 * Charge one run to the counters {@link checkExecutionGates} and
 * {@link withinLimitGates} read — for a run the gates only ASKED about
 * (`record: false`) and whose actions charged nothing on their own.
 *
 * A run on the agent runtime charges each action it takes, through the same
 * counters, as that action passes the agent's gates. Charging the run too
 * would count its first action twice, so a gate in front of such a run only
 * asks, and the run is charged here when it took no action at all — which is
 * what keeps a stream of action-less runs under the same cap.
 */
export const chargeRun = (agent: Agent) =>
  chargeAgentRun({
    name: agent.name,
    role: agent.role,
    maxActionsPerMinute: resolveAgentLimits(agent.limits).maxActionsPerMinute,
  })
