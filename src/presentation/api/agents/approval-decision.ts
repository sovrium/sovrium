/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Deciding on an agent's pending approval, once `approval-routes.ts` has let
 * the caller through the agent's trigger grant and found the approval pending:
 * the approver needs a session (401) and a role level at least the agent's
 * (404 otherwise). An approved action executes under the AGENT's identity,
 * never the approver's, from what its request stores, and the answer reports
 * what it did after it ran (`execution`). Every decision is recorded in the
 * activity log.
 */

import { Effect } from 'effect'
import { dispatchAgentAction } from '@/application/use-cases/agents/agent-action-dispatch'
import {
  resumeApprovedTurn,
  type CallApprover,
} from '@/application/use-cases/agents/agent-approval-resume'
import { mirrorApprovalUpdate } from '@/application/use-cases/agents/approval'
import { ledByMessageOf } from '@/application/use-cases/agents/approval-message-run'
import { inReachOfRequest } from '@/application/use-cases/agents/approval-organization'
import { closedCallOf, dropPausedTurn } from '@/application/use-cases/agents/held-call-closing'
import { readKeptApproval, rowTakesDecision } from '@/application/use-cases/agents/kept-approvals'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { ApiErrorCode } from '@/domain/models/api/error'
import { isApprovalForSomeoneElse } from '@/domain/models/app/agents/administrator-act-validation'
import {
  mayApproveOwnRequest,
  mayReadHeldCall,
} from '@/domain/models/app/agents/agent-gate-validation'
import {
  APPROVAL_CANNOT_RUN,
  settledApproval,
} from '@/domain/models/app/agents/approval-execution-service'
import { NO_GRANT_ROLE } from '@/domain/models/app/auth/permission-evaluation'
import { logError } from '@/infrastructure/logging/logger'
import { callerAdministers } from '@/presentation/api/runtime/administrator-door'
import { errorBody, notFoundBody } from '@/presentation/api/runtime/auth-helpers'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { resolveRoleLevel } from './agent-roles'
import { mirrorBestEffort, toMirrorRecord } from './approval-mirror'
import { answerApproval, answerUnsavedDecision } from './approval-presenter'
import {
  decideApproval,
  readApproval,
  recordApprovalDecision,
  settleApproval,
} from './approval-store-access'
import type { App } from '@/domain/models/app'
import type { Agent } from '@/domain/models/app/agents/agent'
import type {
  ApprovalExecution,
  ApprovalRecord,
  ApprovalStatus,
} from '@/domain/models/app/agents/approval-record-service'
import type { Context } from 'hono'

export type Decision = 'approve' | 'reject'

interface DecisionInput {
  readonly app: App | undefined
  readonly agent: Agent
  readonly record: ApprovalRecord
  readonly decision: Decision
}

/**
 * The decision itself, once the caller is inside the trigger grant and the
 * approval is pending: it needs a session (401) and a role level at least the
 * agent's (404 otherwise).
 */
export const decideAsApprover = (
  c: Readonly<Context>,
  { app, agent, record, decision }: DecisionInput
) =>
  Effect.gen(function* () {
    const session = getSessionContext(c as Context)
    const approver = yield* resolveApprover(session?.userId, app)
    if (!approver) {
      return c.json(
        errorBody({
          error: 'Authentication is required to decide on an approval.',
          code: ApiErrorCode.UNAUTHORIZED,
        }),
        401
      )
    }

    const agentLevel = resolveRoleLevel(app, agent.role)
    const approverLevel = resolveRoleLevel(app, approver.role)
    if (approverLevel < agentLevel) {
      return c.json(
        notFoundBody(
          `Role level ${approverLevel.toString()} is insufficient to decide on an agent with role level ${agentLevel.toString()}.`
        ),
        404
      )
    }

    if (refusesApproval(c, { app, record, decision, approver })) {
      return approvalRefused(c, record, approver)
    }

    return yield* applyDecision(c, { record, decision, approver, agent, app })
  })

/**
 * Whether the caller may decide the agent's requests: signed in, with a role
 * level at least the agent's. Only she reads a request's arguments and origin.
 */
export const readerMayDecide = (c: Readonly<Context>, app: App | undefined, agent: Agent) =>
  Effect.gen(function* () {
    const userId = getSessionContext(c as Context)?.userId
    if (userId === undefined) return false
    const role = yield* getUserRole(userId, app ?? {})
    return resolveRoleLevel(app, role) >= resolveRoleLevel(app, agent.role)
  })

/**
 * The reader of an agent's approvals: her account, and whether she administers
 * the app here (`callerAdministers`). A caller with no session, or on an app
 * with no auth, is a visitor.
 */
const approvalsReader = (c: Readonly<Context>, app: App | undefined) =>
  Effect.gen(function* () {
    const userId = getSessionContext(c as Context)?.userId
    if (userId === undefined || app === undefined) return { userId, adminEquivalent: false }
    const role = yield* getUserRole(userId, app)
    return { userId, adminEquivalent: callerAdministers(c as Context, role, app) }
  })

const heldCallOf = (record: ApprovalRecord) => ({
  action: record.action,
  originKind: record.origin?.kind,
  requestedById: record.requestedById,
})

/** The approvals of `records` this caller may see (`mayReadHeldCall`). */
export const keepVisibleApprovals = (
  c: Readonly<Context>,
  app: App | undefined,
  records: ReadonlyArray<ApprovalRecord>
) =>
  Effect.map(approvalsReader(c, app), (reader) =>
    records.filter((record) => mayReadHeldCall(heldCallOf(record), reader))
  )

/**
 * The approval `approvalId` of `agent` as this caller may see it: `undefined`
 * when it does not exist, belongs to another agent, or was held in someone
 * else's chat, and every one of those is answered alike ({@link unknownApproval}).
 */
export const readVisibleApproval = (
  c: Readonly<Context>,
  app: App | undefined,
  agent: Agent,
  approvalId: string
) =>
  Effect.gen(function* () {
    const record = yield* readKeptApproval(approvalId, app)
    if (!record || record.agentName !== agent.name) return undefined
    const [visible] = yield* keepVisibleApprovals(c, app, [record])
    return visible
  })

/** The 404 for an approval this caller may not see, whether or not it exists. */
export const unknownApproval = (c: Readonly<Context>): Response =>
  c.json(notFoundBody('Approval not found.'), 404)

/**
 * Must somebody else approve this held call? Two rules, and she may always
 * reject it:
 *
 * - a call on somebody's account waits for an administrator, and a call of an
 *   agent that reaches the server's files for the session the app accepts of
 *   one, whoever asked for it (`isApprovalForSomeoneElse`);
 * - her own request through the execute endpoint, or for an email, a web request
 *   or a file change in a chat, unless she administers the app here
 *   (`mayApproveOwnRequest`, `callerAdministers`).
 */
export const refusesApproval = (
  c: Readonly<Context>,
  input: {
    readonly app: App | undefined
    readonly record: ApprovalRecord
    readonly decision: Decision
    readonly approver: { readonly id: string; readonly role: string }
  }
): boolean => {
  const { app, record, decision, approver } = input
  if (decision !== 'approve') return false
  const agent = app?.agents?.find((candidate) => candidate.name === record.agentName)
  const { role } = approver
  const { signInMethod } = getSessionContext(c as Context) ?? { signInMethod: undefined }
  const held = { action: record.action, agent }
  if (isApprovalForSomeoneElse(held, { role, signInMethod }, app)) return true
  if (approver.id !== record.requestedById) return false
  const administers = app !== undefined && callerAdministers(c as Context, approver.role, app)
  return !mayApproveOwnRequest(heldCallOf(record), administers)
}

/**
 * Whether the person reading a chat may only reject the call it holds, so the
 * chat offers her no approval the server would refuse: the answer
 * {@link refusesApproval} gives her decision, asked before she takes it.
 */
export const readerMayOnlyReject = (
  c: Readonly<Context>,
  app: App | undefined,
  approvalId: string
) =>
  Effect.gen(function* () {
    const userId = getSessionContext(c as Context)?.userId
    const record = yield* readApproval(approvalId)
    if (userId === undefined || record === undefined) return false
    const role = yield* getUserRole(userId, app ?? {}).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => logError('[ai] could not read who may approve a held call', cause))
      ),
      // effect-swallow: logged above; a role that cannot be read grants nothing, so she is offered what anybody is, and her decision reads it again.
      Effect.orElseSucceed(() => NO_GRANT_ROLE)
    )
    return refusesApproval(c, {
      app,
      record,
      decision: 'approve',
      approver: { id: userId, role },
    })
  })

/** The 409 for a decision on an approval that is no longer pending. */
export const approvalConflict = (
  c: Readonly<Context>,
  approvalId: string,
  status: ApprovalStatus
): Response =>
  c.json(
    {
      ...errorBody({
        error: `Approval '${approvalId}' is already ${status}.`,
        code: ApiErrorCode.CONFLICT,
      }),
      status,
    },
    409
  )

/**
 * The 403 for {@link refusesApproval}: the approval stays pending. She reads the
 * request, so a 404 would hide nothing.
 */
export const approvalRefused = (
  c: Readonly<Context>,
  record: ApprovalRecord,
  approver: { readonly id: string }
): Response =>
  c.json(
    errorBody({
      error:
        approver.id === record.requestedById
          ? 'A call you asked an agent for is approved by someone else. You can reject it.'
          : 'This call is approved by someone else. You can reject it.',
      code: ApiErrorCode.FORBIDDEN,
    }),
    403
  )

interface Approver {
  readonly id: string
  readonly role: string
}

/** Resolve the approving user from the session, with her role. */
const resolveApprover = (userId: string | undefined, app: App | undefined) =>
  Effect.gen(function* () {
    if (userId === undefined) return undefined
    const role = yield* getUserRole(userId, app ?? {})
    return { id: userId, role } satisfies Approver
  })

/**
 * Record a decision where every approval decision lands: on the approval
 * itself, its database mirror and the activity feed. An approved action is
 * recorded as executed under the AGENT's identity, never the approver's.
 * Answers the approval as it now reads; `closed` when it was no longer pending,
 * here or on its row (a concurrent decision took it first, or an erasure closed
 * it); `unwritten` when its row could not be written, and it waits on. Nothing is
 * recorded in either case, and nothing may run: the row is written first.
 *
 * Decided, the request keeps its call without its secrets, here and on its row:
 * an approved call runs from `record`, which the caller still holds. Of who
 * decided, the feed keeps her account id alone.
 */
export const recordApprovalOutcome = (input: {
  readonly app: App | undefined
  readonly record: ApprovalRecord
  readonly decision: Decision
  readonly decidedById: string
}) =>
  Effect.gen(function* () {
    const { app, record, decision, decidedById } = input
    const nextStatus: ApprovalStatus = decision === 'approve' ? 'approved' : 'rejected'
    // What the approved call did is written once it ran (`settleApproved`), never before.
    const decided = yield* decideApproval(record.id, {
      status: nextStatus,
      ...closedCallOf(app, record),
    })
    if (decided === undefined) return 'closed' as const
    const written = yield* rowTakesDecision(record, decided)
    if (written !== 'stands') return written
    yield* recordApprovalDecision({
      action: decision === 'approve' ? 'approval.approved' : 'approval.rejected',
      approvalId: decided.id,
      agentName: decided.agentName,
      decidedById,
      runStartedById: decided.requestedById,
      organizationId: decided.organizationId,
    })
    return decided
  })

const applyDecision = (
  c: Readonly<Context>,
  input: {
    readonly record: ApprovalRecord
    readonly decision: Decision
    readonly approver: Approver
    readonly agent: Agent
    readonly app: App | undefined
  }
) =>
  Effect.gen(function* () {
    const { app, record, decision, approver } = input
    const next = yield* recordApprovalOutcome({ app, record, decision, decidedById: approver.id })
    if (next === 'unwritten') return answerUnsavedDecision(c)
    if (next === 'closed') {
      const current = yield* readKeptApproval(record.id, app)
      return current === undefined
        ? unknownApproval(c)
        : approvalConflict(c, record.id, current.status)
    }
    if (decision !== 'approve') {
      yield* dropPausedTurn(next.id)
      return answerApproval(c, next, { app, mayDecide: true })
    }
    // The call runs with the values it was written with, which the request keeps no more.
    const approved = { ...next, actionPayload: record.actionPayload }
    const execution = yield* runApproved(input.agent, app, approved, {
      ...approver,
      signInMethod: getSessionContext(c as Context)?.signInMethod,
    })
    return answerApproval(c, yield* settleApproved(next, execution), { app, mayDecide: true })
  })

/** The answer of an approval whose app is gone: nothing can run its call. */
const NO_APP: ApprovalExecution = {
  outcome: 'not-run',
  code: APPROVAL_CANNOT_RUN,
  message: 'The app is not running, so the approved call did not run.',
}

/**
 * Run the approved call from what its request stores, under the agent's
 * identity and in the organisation it was asked in, and finish the turn it
 * paused where the server still holds one.
 */
const runApproved = (
  agent: Agent,
  app: App | undefined,
  record: ApprovalRecord,
  approver: CallApprover
) =>
  app === undefined
    ? Effect.succeed(NO_APP)
    : resumeApprovedTurn({
        record,
        agent,
        app,
        approver,
        runActionFor: (caller) => (action, props) =>
          dispatchAgentAction({ app, agentName: agent.name, action, props, caller }),
      }).pipe(ledByMessageOf(app, record), inReachOfRequest(app, record))

/** Write what the approved call did on the request and its row, and read it back. */
const settleApproved = (record: ApprovalRecord, execution: ApprovalExecution) =>
  Effect.gen(function* () {
    const settled = (yield* settleApproval(record.id, settledApproval(record, execution))) ?? {
      ...record,
      ...settledApproval(record, execution),
    }
    yield* mirrorBestEffort(mirrorApprovalUpdate(toMirrorRecord(settled)))
    return settled
  })
