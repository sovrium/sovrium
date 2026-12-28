/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `POST /api/agents/:name/execute` once its gates passed: the action itself,
 * inside a concurrency slot. The route owns the gates and the answers they give.
 */

import { Effect } from 'effect'
import { askedFrom } from '@/application/use-cases/agents/approval-organization'
import { openHeldCall } from '@/application/use-cases/agents/held-call-opening'
import { organizationOfRun } from '@/application/use-cases/automations/run/run-organization-reach'
import { ApiErrorCode } from '@/domain/models/api/error'
import { requiresApproval } from '@/domain/models/app/agents/agent-gate-validation'
import { buildApprovalRecord } from '@/domain/models/app/agents/approval-record-service'
import { agentCallRefusalResponse } from '@/presentation/api/runtime/agent-call-refusal'
import { errorBody } from '@/presentation/api/runtime/auth-helpers'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { recordAgentActivity } from './agent-activity-log'
import { callAgentAi } from './agent-ai-call'
import { withinLimitGates } from './agent-execution-gates'
import { answerCompleted, answerPendingApproval } from './approval-presenter'
import { recordFeedAction } from './approval-store-access'
import { agentAllowanceRefusal, memberTurnCharge } from './member-allowance-gate'
import type { HoldOutcome } from '@/application/use-cases/agents/held-call-opening'
import type { AdminRoleResolvable } from '@/domain/models/app'
import type { Agent } from '@/domain/models/app/agents/agent'
import type { Context } from 'hono'

export interface ExecuteRequestBody {
  readonly action?: unknown
  readonly message?: unknown
  readonly table?: unknown
  readonly recordId?: unknown
  readonly fields?: unknown
}

/**
 * An act on an account is not asked for here: this door writes what it is given
 * into a request before anybody reads it, and a password belongs in none. The
 * agent asks for the act itself, in a chat or in an automation.
 */
const accountActRefusal = (c: Context, action: string) =>
  action.startsWith('auth.')
    ? c.json(
        errorBody({
          error: `The action "${action}" acts on an account, so it cannot be asked for here. Ask the agent for it in a chat, or run it as a step of an automation.`,
          code: ApiErrorCode.BAD_REQUEST,
        }),
        400
      )
    : undefined

/**
 * A call that would wait is asked by somebody signed in: this door holds no
 * conversation in which a visitor could be told what became of it.
 */
const unaskedHoldRefusal = (c: Context, agent: Agent, action: string) =>
  requiresApproval(agent, action) && getSessionContext(c)?.userId === undefined
    ? c.json(
        errorBody({
          error: `The action "${action}" waits for an approval. Sign in to ask for it.`,
          code: ApiErrorCode.UNAUTHORIZED,
        }),
        401
      )
    : undefined

/**
 * Log an agent action in both activity sinks and return who started its run.
 *
 * The action appears in activity monitoring with
 * actor_type='agent' and actor_name set to the agent name. An AI agent perms spec
 * / -007: it also joins the `GET /api/activity` `entries` feed, alongside
 * approval decisions, carrying the table and row it targets — the records read
 * gate a non-admin reader is held to — and the account id of whoever started
 * the run, the one identity the feed's audience rule trusts.
 */
const logAgentAction = (c: Context, agentName: string, action: string, body: ExecuteRequestBody) =>
  Effect.gen(function* () {
    const targetTable = typeof body.table === 'string' ? body.table : undefined
    const recordId =
      typeof body.recordId === 'string' || typeof body.recordId === 'number'
        ? String(body.recordId)
        : undefined
    const startedById = getSessionContext(c as Context)?.userId
    yield* recordAgentActivity({ actorName: agentName, action, targetTable })
    yield* recordFeedAction({
      action,
      agentName,
      targetTable,
      recordId,
      runStartedById: startedById,
      ...(yield* organizationOfRun),
    })
    return startedById
  })

/**
 * Run the agent action once it has passed all pre-flight gates: perform the
 * observational AI round-trip, write the activity-log entry, and either
 * complete immediately or queue an approval request.
 */
export const runAgentAction = (
  c: Context,
  target: { readonly app: AdminRoleResolvable | undefined; readonly agent: Agent },
  body: ExecuteRequestBody,
  action: string
) =>
  Effect.gen(function* () {
    const { app, agent } = target

    const refusal = accountActRefusal(c, action) ?? unaskedHoldRefusal(c, agent, action)
    if (refusal !== undefined) return refusal

    // A member past her allowance (`limits.perMember`) → 429 before the provider is called.
    const overAllowance = yield* agentAllowanceRefusal(c, app ?? {}, agent)
    if (overAllowance) return overAllowance

    // Rate + concurrency gates. A `queued`
    // response is returned WITHOUT calling the AI provider — the action is
    // deferred, not executed. Past them, a concurrency slot is held for the
    // run and released on every exit path.
    return yield* withinLimitGates(c, agent, {}, executeWithinSlot(c, target, body, action))
  })

/** The answer of a call that had to wait and does not: nothing is held, and nothing ran. */
const notHeld = (c: Context, why: Exclude<HoldOutcome, 'held'>) =>
  why === 'asker-gone'
    ? c.json(
        errorBody({
          error: 'The account asking for this action no longer exists, so nothing was kept.',
          code: ApiErrorCode.UNAUTHORIZED,
        }),
        401
      )
    : c.json(
        errorBody({
          error:
            'The request for an approval could not be saved, so nothing waits and nothing ran. Try again in a moment.',
          code: ApiErrorCode.SERVICE_UNAVAILABLE,
        }),
        503
      )

/**
 * Execute the agent action while holding a concurrency slot: the AI
 * round-trip, admitted by the agent's daily budget before the model is asked,
 * the activity log, and the completed / approval-pending decision.
 */
const executeWithinSlot = (
  c: Context,
  { app, agent }: { readonly app: AdminRoleResolvable | undefined; readonly agent: Agent },
  body: ExecuteRequestBody,
  action: string
) =>
  Effect.gen(function* () {
    const { name: agentName } = agent
    const payload: Record<string, unknown> = {
      action,
      ...(typeof body.table === 'string' && { table: body.table }),
      ...(body.recordId !== undefined && { recordId: body.recordId }),
      ...(body.fields !== undefined && { fields: body.fields }),
    }

    // The AI round-trip is observational, and charged to the agent's day. A
    // day that cannot hold it refuses the action before the model is asked.
    // A member starting the action by hand spends her own allowance.
    const chargeMember = yield* memberTurnCharge(agent, getSessionContext(c)?.userId)
    const refused = yield* callAgentAi(agent, action, chargeMember)
    if (refused !== undefined) return agentCallRefusalResponse(c, refused)

    const startedById = yield* logAgentAction(c, agentName, action, body)

    if (!requiresApproval(agent, action)) {
      return answerCompleted(c, agentName)
    }

    const record = buildApprovalRecord({
      id: crypto.randomUUID(),
      nowMs: Date.now(),
      agent,
      action,
      payload,
      requestedById: startedById,
      ...(yield* askedFrom(app, { kind: 'execute' })),
    })
    const held = yield* openHeldCall(record)
    return held === 'held' ? answerPendingApproval(c, record.id, agentName) : notHeld(c, held)
  })
