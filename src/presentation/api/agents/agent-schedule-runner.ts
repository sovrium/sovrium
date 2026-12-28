/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One scheduled agent run, with no HTTP shape attached.
 *
 * Two callers reach this module and they arrive by very different routes:
 *
 *  - `POST /api/agents/:name/schedule/trigger` — an EXTERNAL caller asking for
 *    the task to be run now. Subject to `permissions.trigger` and to every
 *    operational gate `/execute` enforces, all applied by the route handler
 *    before it gets here.
 *  - the live cron scheduler — not a caller at all. `permissions.trigger`
 *    governs who may invoke an agent from outside; a timer is inside, so it is
 *    deliberately NOT gated by it. A scheduler that posted to its own
 *    `/schedule/trigger` over loopback would arrive with no session and be
 *    refused by the very grant the agent declares — which is exactly what
 *    an AI agent schedule spec measures, and why the cron path calls
 *    {@link fireAgentSchedule} in-process instead, the way
 *    `registerAccountPurgeScheduler` calls `purgeDueAccounts` directly.
 *
 * Keeping the run itself context-free is what lets both share it: the HTTP
 * envelope belongs to the route, the work belongs here.
 */

import { Context as EffectContext, Effect, Option } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { dispatchAgentAction } from '@/application/use-cases/agents/agent-action-dispatch'
import { withAgentTaskSlot } from '@/application/use-cases/agents/agent-run-limits'
import {
  runAgentTurnToEnd,
  type AgentTurnResult,
} from '@/application/use-cases/agents/agent-runtime'
import { computerReachOf } from '@/application/use-cases/agents/computer-reach'
import { organizationOfRun } from '@/application/use-cases/automations/run/run-organization-reach'
import { resolveAgentLimits } from '@/domain/models/app/agents/agent-gate-validation'
import {
  buildAgentActionTools,
  buildAgentSystemPrompt,
  isAgentActionName,
} from '@/domain/models/app/agents/agent-turn-service'
import { agentOfferedUnder } from '@/domain/models/app/agents/computer-agent-service'
import { isAiProviderConfigured } from '@/domain/models/process-env/ai/ai-providers'
import { logError, logWarning } from '@/infrastructure/logging/logger'
import { runOnDomain } from '@/infrastructure/logging/request-effect'
import { recordAgentActivity } from './agent-activity-log'
import { recordFeedAction } from './approval-store-access'
import type { AgentCallRefused } from '@/application/ports/services/ai-service'
import type { App } from '@/domain/models/app'
import type { PersonStanding } from '@/domain/models/app/agents/administrator-act-validation'
import type { Agent } from '@/domain/models/app/agents/agent'
import type { RequestContext } from '@/infrastructure/logging/request-effect'

/** Generic action label recorded for a scheduled agent run. */
export const SCHEDULE_ACTION = 'agent.scheduled'

/** Model calls a scheduled run may make before it stops asking for tools. */
const SCHEDULE_MAX_STEPS = 10

/** What a completed scheduled run decided, before any HTTP mapping. */
export type ScheduledRunOutcome = (
  | { readonly kind: 'completed' }
  | { readonly kind: 'pending_approval'; readonly approvalId: string }
  | {
      /** A model call the agent's day refused: before the first, nothing ran or was recorded. */
      readonly kind: 'refused'
      readonly refused: AgentCallRefused
      readonly beforeFirstCall: boolean
    }
) & {
  /** Actions the run took past the agent's rate and window gates — each charged as it passed. */
  readonly actionsCharged: number
}

/** Agent actions a run's gates admitted: each one was charged to the agent's counters. */
const chargedActions = (turn: AgentTurnResult | undefined): number =>
  (turn?.toolResults ?? []).filter(
    (result) => isAgentActionName(result.name) && result.outcome !== 'denied'
  ).length

/**
 * Charge each model call of a run a member started by hand to her allowance
 * (`limits.perMember`); the schedule's own runs pass none and count toward no member.
 */
type MemberCharge = ((tokens: number) => Effect.Effect<void>) | undefined

/** The person who started a run by hand; the schedule's own runs have none. */
export interface RunStarter {
  /** Judged for the acts only an administrator may ask of an agent. */
  readonly standing: PersonStanding
  readonly charge: MemberCharge
}

/** How a scheduled run ended: its turn, the call the agent's day refused, or neither (a failure). */
interface ScheduledTurn {
  readonly turn?: AgentTurnResult | undefined
  readonly refused?: AgentCallRefused | undefined
  readonly beforeFirstCall?: boolean | undefined
}

/** The scheduled run itself, on the agent runtime, each model call admitted by the agent's day. */
const scheduledTurn = (agent: Agent, taskPrompt: string, app: App, starter?: RunStarter) =>
  Effect.flatMap(ProcessEnv, (env) =>
    runAgentTurnToEnd({
      surface: 'schedule',
      agent,
      app,
      caller: undefined,
      setGoingBy: starter?.standing,
      chargeMember: starter?.charge,
      tools: {
        runAction: (action, props) =>
          dispatchAgentAction({ app, agentName: agent.name, action, props }),
      },
      messages: [
        { role: 'system', content: buildAgentSystemPrompt(agent, app.name) },
        { role: 'user', content: taskPrompt },
      ],
      // Its computer tools only where they can act.
      toolDefinitions: buildAgentActionTools(agentOfferedUnder(agent, computerReachOf(env))),
      maxSteps: SCHEDULE_MAX_STEPS,
      model: { temperature: agent.temperature, maxTokens: agent.maxTokens },
    }).pipe(
      Effect.map((turn): ScheduledTurn => ({
        turn,
        refused: turn.refused,
        beforeFirstCall: false,
      })),
      Effect.catchTag('AgentCallRefused', (refused) =>
        Effect.succeed<ScheduledTurn>({ refused, beforeFirstCall: true })
      ),
      Effect.tapCause((cause) =>
        Effect.sync(() => {
          logError('[agents] scheduled run failed', cause, { agent: agent.name })
        })
      ),
      // effect-swallow: a run whose provider failed is still a run the schedule fired — it is recorded like any other, and the failure is logged above.
      Effect.catchCause(() => Effect.succeed<ScheduledTurn>({}))
    )
  )

/** Record a scheduled run of `agentName` as itself on both activity feeds. */
const recordScheduledRun = (agentName: string) =>
  Effect.gen(function* () {
    yield* recordAgentActivity({
      actorName: agentName,
      action: SCHEDULE_ACTION,
      targetTable: undefined,
      surface: 'schedule',
    })
    yield* recordFeedAction({
      action: SCHEDULE_ACTION,
      agentName,
      targetTable: undefined,
      recordId: undefined,
      runStartedById: undefined,
      ...(yield* organizationOfRun),
    })
  })

/**
 * Run the scheduled task once, on the agent runtime: `taskPrompt` is the user
 * message, the agent's allowlisted actions are its tools, and each call the
 * model makes runs through the agent's gates. Approval is per CALL: a run
 * starts at once, and only an action the agent's approval rule covers waits for
 * a human — the run's outcome is then `pending_approval`, naming it.
 *
 * The run is charged to the agent's daily token budget, and to the allowance
 * of the member who started it by hand when a `starter` is given, and recorded on the
 * activity feeds as `agent.scheduled`; each action it took is recorded as
 * itself. The caller owns the concurrency slot.
 */
export const scheduledAgentTask = (
  agent: Agent,
  taskPrompt: string,
  app: App | undefined,
  starter?: RunStarter
) =>
  Effect.gen(function* () {
    const agentName = agent.name
    const ran: ScheduledTurn =
      app === undefined ? {} : yield* scheduledTurn(agent, taskPrompt, app, starter)
    // Refused before its first call, the run did nothing: nothing is recorded.
    if (ran.refused !== undefined && ran.beforeFirstCall === true) {
      const skipped: ScheduledRunOutcome = {
        kind: 'refused',
        refused: ran.refused,
        beforeFirstCall: true,
        actionsCharged: 0,
      }
      return skipped
    }
    const { turn } = ran

    yield* recordScheduledRun(agentName)

    const pending = turn?.toolResults.find((result) => result.approvalId !== undefined)
    const actionsCharged = chargedActions(turn)
    if (ran.refused !== undefined) {
      const refused: ScheduledRunOutcome = {
        kind: 'refused',
        refused: ran.refused,
        beforeFirstCall: false,
        actionsCharged,
      }
      return refused
    }
    const outcome: ScheduledRunOutcome =
      pending?.approvalId === undefined
        ? { kind: 'completed', actionsCharged }
        : { kind: 'pending_approval', approvalId: pending.approvalId, actionsCharged }
    return outcome
  })

/**
 * The cron entry point: fire one scheduled run in-process, or skip it silently.
 *
 * Skips — rather than erroring — when the agent has no schedule, is disabled
 * the deployment has no AI provider (the inert-AI-agent boot rule: a
 * declared agent is then INERT, and recording an `agent.scheduled` row for a
 * run that reached no provider would report work the deployment cannot have
 * done), or the agent is already at `maxConcurrentTasks` — which is what stops
 * a fast cron piling up in-flight runs behind a slow provider.
 *
 * Deliberately NOT subject to `permissions.trigger`, nor to the caller-facing
 * action rate limiter: the cron expression the operator wrote IS the rate.
 */
export const fireAgentSchedule = async (
  agent: Agent,
  services: RequestContext,
  app: App
): Promise<void> => {
  const { schedule } = agent
  if (schedule === undefined || agent.enabled === false) return
  if (!isAiProviderConfigured(EffectContext.get(services, ProcessEnv))) return

  const { maxConcurrentTasks } = resolveAgentLimits(agent.limits)
  // The one run site of this directory: a cron tick has no request to run on.
  // The run holds a concurrency slot, released however it ends; with none free
  // the firing is skipped.
  const ran = await runOnDomain(
    services,
    withAgentTaskSlot(
      { name: agent.name, maxConcurrentTasks },
      scheduledAgentTask(agent, schedule.taskPrompt, app)
    )
  )
  if (Option.isNone(ran)) return
  const outcome = ran.value
  // A firing the agent's day refused before its first call is skipped: no model call, no row.
  if (outcome.kind === 'refused' && outcome.beforeFirstCall) {
    logWarning(`[agents] scheduled run skipped: ${outcome.refused.message}`, {
      agent: agent.name,
    })
  }
}
