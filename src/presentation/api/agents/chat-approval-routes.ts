/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Deciding, from the chat window, on a call the agent held for approval —
 * `POST /api/ai/chat/approvals/:approvalId` with `{ decision }`.
 *
 * A streamed chat turn whose agent calls an action its approval rule covers
 * ends as `done { stopReason: 'awaiting_input' }`, the held call reported as
 * `tool_result { outcome: 'pending-approval', approvalId }`. The person the
 * turn answered decides it here, and the answer IS the rest of the turn, as a
 * new stream of the same events: approved, the call runs (as her, under the
 * agent's gates) and the agent goes on; rejected, nothing runs, the model is
 * told so, and it answers.
 *
 * Only she decides, and some calls she may only reject: someone else approves
 * them (`refusesApproval`). A call on somebody's account waits for an
 * administrator, and an email, a web request or a file change she asked for
 * waits for somebody else unless she administers the app from this session. What
 * follows her decision has the powers of the session she decided from. For anyone
 * else — another member, an admin, a visitor — the approval does not exist: 404,
 * as for an unknown id (S1). An approval decided elsewhere (the agent approvals
 * API), closed by an erasure, or past its timeout, answers 409 and runs nothing.
 * The paused turn lives in this process: a decision takes it, so a second
 * decision finds nothing (404), and so does one made after the server restarted.
 * A decision that could not be saved answers 503 and gives the turn back: the
 * call waits on, and she decides again.
 *
 * The decision lands where every approval decision does: on the approval
 * itself, its database mirror and the activity feed.
 */

import { Effect, Schema } from 'effect'
import {
  resumeDecidedTurn,
  type HeldCallDecision,
} from '@/application/use-cases/agents/agent-approval-decision-stream'
import { forwardChatTurnStream } from '@/application/use-cases/agents/chat-turn/stream-chat-turn'
import { readKeptApproval } from '@/application/use-cases/agents/kept-approvals'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { ApiErrorCode } from '@/domain/models/api/error'
import {
  isAgentClosedTo,
  type PersonStanding,
} from '@/domain/models/app/agents/administrator-act-validation'
import {
  approvalRefused,
  recordApprovalOutcome,
  refusesApproval,
} from '@/presentation/api/agents/approval-decision'
import { answerUnsavedDecision } from '@/presentation/api/agents/approval-presenter'
import { withChatTurnReads } from '@/presentation/api/agents/chat-reader-rows'
import { respondWithTurnStream } from '@/presentation/api/agents/chat-stream'
import {
  holdChatTurn,
  holdsChatTurn,
  takeHeldChatTurn,
  type HeldChatTurn,
} from '@/presentation/api/agents/chat-stream-events'
import { errorBody, notFound } from '@/presentation/api/runtime/auth-helpers'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import {
  answerFailures,
  runHandlerStream,
  type HandlerAnswer,
} from '@/presentation/api/runtime/run-effect'
import { validateRequest } from '@/presentation/api/runtime/validate-request'
import type { App } from '@/domain/models/app'
import type { ApprovalRecord } from '@/domain/models/app/agents/approval-record-service'
import type { Context, Hono, TypedResponse } from 'hono'

const decisionBodySchema = Schema.Struct({
  decision: Schema.Literals(['approve', 'reject']),
})

const NOT_FOUND = 'Approval not found.'

/** The 409 for an approval that is no longer pending: nothing runs. */
const noLongerPending = (c: Context, status: ApprovalRecord['status']) =>
  c.json(
    errorBody({
      error: `This approval is ${status} and can no longer be decided.`,
      code: ApiErrorCode.CONFLICT,
    }),
    409
  )

/** Stream the rest of the held turn, after its decision. */
const streamDecidedTurn = (
  c: Context,
  handle: HandlerAnswer,
  input: {
    readonly approvalId: string
    readonly decision: HeldCallDecision
    readonly held: HeldChatTurn
    /** The session she decided from, and whether the agent is closed to it: the turn then ends here. */
    readonly session: Pick<PersonStanding, 'signInMethod'>
    readonly endsHere: boolean
  }
) => {
  const { held } = input
  return respondWithTurnStream(c, handle, held, (wire) =>
    forwardChatTurnStream(
      {
        ...held,
        resumed: resumeDecidedTurn({
          approvalId: input.approvalId,
          decision: input.decision,
          session: input.session,
          endsHere: input.endsHere,
          spec: held.spec,
        }),
      },
      wire
    )
  )
}

/**
 * Decide on the held call. An approval that is not hers to give is refused
 * (403) before the turn is taken, so the turn stays held for whoever may
 * approve it, or for her to reject.
 */
const handleChatApproval = async (
  c: Context,
  app: App | undefined
): Promise<Response | TypedResponse<unknown>> => {
  const userId = getSessionContext(c)?.userId
  if (requestEnv(c)['AI_PROVIDER'] === undefined || userId === undefined)
    return notFound(c, NOT_FOUND)
  const body = await validateRequest(c, decisionBodySchema)
  if (!body.success) return body.response
  const approvalId = c.req.param('approvalId') ?? ''
  if (!holdsChatTurn(approvalId, userId)) return notFound(c, NOT_FOUND)
  const decided = { approvalId, userId, decision: body.data.decision }
  return runHandlerStream(c, (handle) =>
    answerFailures(c, withChatTurnReads(decideHeldCall(c, handle, { app, ...decided })))
  )
}

/** The answer of a decision that came too late: what the approval reads as now, if it is there. */
const answerClosed = (c: Context, app: App | undefined, approvalId: string) =>
  Effect.map(readKeptApproval(approvalId, app), (current) =>
    current === undefined ? notFound(c, NOT_FOUND) : noLongerPending(c, current.status)
  )

/** The decision on a call held for this person, once her turn is known to be held. */
const decideHeldCall = (
  c: Context,
  handle: HandlerAnswer,
  input: {
    readonly app: App | undefined
    readonly approvalId: string
    readonly userId: string
    readonly decision: HeldCallDecision
  }
) =>
  Effect.gen(function* () {
    const { app, approvalId, userId, decision } = input
    const record = yield* readKeptApproval(approvalId, app)
    if (record === undefined) return notFound(c, NOT_FOUND)
    if (record.status !== 'pending') return noLongerPending(c, record.status)
    const role = yield* getUserRole(userId, app ?? {})
    const approver = { id: userId, role }
    if (refusesApproval(c, { app, record, decision, approver })) {
      return approvalRefused(c, record, approver)
    }
    const held = takeHeldChatTurn(approvalId, userId)
    if (held === undefined) return notFound(c, NOT_FOUND)
    // The pending check above was read before two awaits: a decision made
    // meanwhile on the agent approvals API wins, as its expiry or an erasure
    // does, and this one runs nothing. A rejected call must not run here, and an
    // approved one runs only there.
    const decided = yield* recordApprovalOutcome({ app, record, decision, decidedById: userId })
    if (decided === 'unwritten') {
      holdChatTurn(approvalId, held)
      return answerUnsavedDecision(c)
    }
    if (decided === 'closed') return yield* answerClosed(c, app, approvalId)
    const signInMethod = getSessionContext(c)?.signInMethod
    const endsHere = isAgentClosedTo(held.spec.agent, { role, signInMethod }, app)
    const session = { signInMethod }
    return yield* streamDecidedTurn(c, handle, { approvalId, decision, held, session, endsHere })
  })

/** Chain `POST /api/ai/chat/approvals/:approvalId` onto the chat routes. */
export const chainAiChatApprovalRoutes = (honoApp: Hono, app?: App): Hono =>
  honoApp.post('/api/ai/chat/approvals/:approvalId', (c) => handleChatApproval(c, app))
