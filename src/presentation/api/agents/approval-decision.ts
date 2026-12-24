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
import { resumeApprovedTurn } from '@/application/use-cases/agents/agent-approval-resume'
import { mirrorApprovalUpdate } from '@/application/use-cases/agents/approval'
import { readKeptApproval } from '@/application/use-cases/agents/kept-approvals'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { ApiErrorCode } from '@/domain/models/api/error'
import {
  mayApproveOwnRequest,
  mayReadHeldCall,
} from '@/domain/models/app/agents/agent-gate-validation'
import {
  APPROVAL_CANNOT_RUN,
  settledApproval,
} from '@/domain/models/app/agents/approval-execution-service'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { errorBody, notFoundBody } from '@/presentation/api/runtime/auth-helpers'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { resolveRoleLevel } from './agent-roles'
import { approverIdentityOrBlank, mirrorBestEffort, toMirrorRecord } from './approval-mirror'
import { answerApproval } from './approval-presenter'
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

    if (refusesOwnApproval({ app, record, decision, approver })) return ownApprovalRefused(c)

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
 * the app. A caller with no session, or on an app with no auth, is a visitor.
 */
const approvalsReader = (c: Readonly<Context>, app: App | undefined) =>
  Effect.gen(function* () {
    const userId = getSessionContext(c as Context)?.userId
    if (userId === undefined || app === undefined) return { userId, adminEquivalent: false }
    const role = yield* getUserRole(userId, app)
    return { userId, adminEquivalent: isAdminEquivalent(role, app) }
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
 * Is this the person who asked for a held call, approving it herself? A call
 * asked for through the execute endpoint, or an email, a web request or a file
 * change asked for in a chat, is approved by someone else, unless she is
 * admin-equivalent (`mayApproveOwnRequest`). She may always reject it.
 */
export const refusesOwnApproval = (input: {
  readonly app: App | undefined
  readonly record: ApprovalRecord
  readonly decision: Decision
  readonly approver: { readonly id: string; readonly role: string }
}): boolean => {
  const { app, record, decision, approver } = input
  if (decision !== 'approve' || approver.id !== record.requestedById) return false
  const adminEquivalent = app !== undefined && isAdminEquivalent(approver.role, app)
  return !mayApproveOwnRequest(heldCallOf(record), adminEquivalent)
}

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

/** The 403 for {@link refusesOwnApproval}: the approval stays pending. */
export const ownApprovalRefused = (c: Readonly<Context>): Response =>
  c.json(
    errorBody({
      error: 'A call you asked an agent for is approved by someone else. You can reject it.',
      code: ApiErrorCode.FORBIDDEN,
    }),
    403
  )

interface Approver {
  readonly id: string
  readonly name: string
  readonly email: string
  readonly role: string
}

/** Resolve the approving user from the session, including role, name + email. */
const resolveApprover = (userId: string | undefined, app: App | undefined) =>
  Effect.gen(function* () {
    if (userId === undefined) return undefined
    const role = yield* getUserRole(userId, app ?? {})
    const { email, name } = yield* approverIdentityOrBlank(userId)
    return { id: userId, name, email, role } satisfies Approver
  })

/**
 * Record a decision where every approval decision lands: on the approval
 * itself, its database mirror and the activity feed. An approved action is
 * recorded as executed under the AGENT's identity, never the approver's.
 * Answers the approval as it now reads, or `undefined` when it was no longer
 * pending (a concurrent decision took it first): nothing is recorded then.
 */
export const recordApprovalOutcome = (input: {
  readonly record: ApprovalRecord
  readonly decision: Decision
  readonly approver: Omit<Approver, 'role'>
}) =>
  Effect.gen(function* () {
    const { record, decision, approver } = input
    const nextStatus: ApprovalStatus = decision === 'approve' ? 'approved' : 'rejected'
    // What the approved call did is written once it ran (`settleApproved`), never before.
    const decided = yield* decideApproval(record.id, {
      status: nextStatus,
      approvedByEmail: approver.email,
    })
    if (decided === undefined) return undefined
    const next = decided

    yield* mirrorBestEffort(mirrorApprovalUpdate(toMirrorRecord(next)))

    yield* recordApprovalDecision({
      action: decision === 'approve' ? 'approval.approved' : 'approval.rejected',
      approvalId: next.id,
      agentName: next.agentName,
      actor: { id: approver.id, name: approver.name, email: approver.email },
      runStartedById: next.requestedById,
    })
    return next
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
    const { record, decision, approver } = input
    const next = yield* recordApprovalOutcome({ record, decision, approver })
    if (next === undefined) {
      const current = yield* readApproval(record.id)
      return approvalConflict(c, record.id, current?.status ?? record.status)
    }
    if (decision !== 'approve') return answerApproval(c, next, true)
    const execution = yield* runApproved(input.agent, input.app, next, approver.email)
    return answerApproval(c, yield* settleApproved(next, execution), true)
  })

/** The answer of an approval whose app is gone: nothing can run its call. */
const NO_APP: ApprovalExecution = {
  outcome: 'not-run',
  code: APPROVAL_CANNOT_RUN,
  message: 'The app is not running, so the approved call did not run.',
}

/**
 * Run the approved call from what its request stores, under the agent's
 * identity, and finish the turn it paused where the server still holds one.
 */
const runApproved = (
  agent: Agent,
  app: App | undefined,
  record: ApprovalRecord,
  decidedByEmail: string
) =>
  app === undefined
    ? Effect.succeed(NO_APP)
    : resumeApprovedTurn({
        record,
        agent,
        app,
        decidedByEmail,
        runActionFor: (caller) => (action, props) =>
          dispatchAgentAction({ app, agentName: agent.name, action, props, caller }),
      })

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
