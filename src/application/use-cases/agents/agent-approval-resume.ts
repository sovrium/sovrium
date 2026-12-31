/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Run an approved call, and resume the agent turn it paused when there is one.
 *
 * The held call runs from what its request stores, under the agent's
 * identity, never the approver's, and as the person who asked when one did
 * (in a chat or through the execute endpoint), through the same execution and
 * activity log as any other call. When the server still holds the paused turn, its result is handed to
 * the model with the rest of the conversation and the turn goes on with the
 * steps it had left; a turn a restart lost, or a request the execute endpoint
 * opened, ends with the call.
 */

import { Effect, Option } from 'effect'
import { AgentApprovalStore } from '@/application/ports/services/agent-approval-store'
import { recordAiActivity } from '@/application/use-cases/ai/record-ai-activity'
import {
  APPROVAL_CANNOT_RUN,
  approvalCannotRun,
  executionOfOutcome,
  storedApprovalCall,
} from '@/domain/models/app/agents/approval-execution-service'
import { agentHeldOnMailRun } from '@/domain/models/app/agents/mail-run-hold-service'
import { logError } from '@/infrastructure/logging/logger'
import { runAgentTurnToEnd, type AgentTurnRequirements } from './agent-runtime'
import { runApprovedToolCall, type AgentActionRunner } from './agent-tool-call'
import { NOT_RUN_CONTENT } from './agent-turn-calls'
import { lookupApproverEmail } from './approval'
import { withAgentMcpTools } from './mcp-agent-tools'
import type {
  AgentCaller,
  AgentSurface,
  ApprovalContinuation,
} from '@/application/ports/services/agent-approval-store'
import type { ChatMessage } from '@/application/ports/services/ai-service'
import type { App } from '@/domain/models/app'
import type { PersonStanding } from '@/domain/models/app/agents/administrator-act-validation'
import type { Agent } from '@/domain/models/app/agents/agent'
import type {
  ApprovalExecution,
  ApprovalRecord,
} from '@/domain/models/app/agents/approval-record-service'

/** Answer every call of the paused step the continuation holds no result for. */
export const answerUnanswered = (
  messages: ReadonlyArray<ChatMessage>,
  approvedId: string
): ReadonlyArray<ChatMessage> => {
  const answered = new Set(messages.flatMap((message) => message.toolCallId ?? []))
  const calls = messages.findLast((message) => message.role === 'assistant')?.toolCalls ?? []
  return calls
    .filter((call) => call.id !== approvedId && !answered.has(call.id))
    .map((call) => ({
      role: 'tool' as const,
      content: NOT_RUN_CONTENT,
      toolCallId: call.id,
    }))
}

/**
 * The person a paused turn answers, as the session that lets it go on: what
 * follows has the powers of that session, not of the one it was asked from.
 */
export const letOnFrom = (
  caller: AgentCaller | undefined,
  session: Pick<PersonStanding, 'signInMethod'>
): AgentCaller | undefined =>
  caller === undefined
    ? undefined
    : {
        ...caller,
        grantOn: (table) => ({ ...caller.grantOn(table), signInMethod: session.signInMethod }),
      }

/** Who approved a held call: her account, and how she stands on the session she approved it from. */
export interface CallApprover extends PersonStanding {
  readonly id: string
}

/** What resumes an approved turn. */
interface ResumeApprovedTurnInput<R> {
  /** The approved request: what its call runs from when no paused turn holds it. */
  readonly record: ApprovalRecord
  readonly agent: Agent
  readonly app: App
  /**
   * How an action runs, for the person who asked (none for a scheduled run,
   * an automation or a mail run).
   */
  readonly runActionFor: (
    caller: { readonly userId: string | undefined } | undefined
  ) => AgentActionRunner<R>
  /** Who approved it: judged for the call and for the rest of the turn, named on a failed run's row. */
  readonly approver: CallApprover
}

/** The activity row of a resumed run the agent's daily budget refused. */
export const RESUMED_RUN_FAILED_ACTION = 'ai.agent.run.failed'

/**
 * Record a resumed run the agent's day refused in the agent's activity; never
 * fails. The address of whoever approved is read as the row is written, the turn
 * having gone on since: an account that is gone by then is not named.
 */
const recordRefusedRun = (
  error: { readonly _tag: string },
  run: { readonly agent: Agent; readonly approver: CallApprover },
  surface: AgentSurface
) =>
  error._tag !== 'AgentCallRefused'
    ? Effect.void
    : lookupApproverEmail(run.approver.id).pipe(
        Effect.flatMap((email) =>
          recordAiActivity({
            actorType: 'agent',
            actorName: run.agent.name,
            action: RESUMED_RUN_FAILED_ACTION,
            ...(email === '' ? {} : { userEmail: email }),
            surface,
          })
        ),
        Effect.tapCause((cause) =>
          Effect.sync(() => {
            logError('[agent-runtime] a refused resumed run could not be recorded', cause)
          })
        ),
        // effect-swallow: the activity row is monitoring; the refusal itself is logged by the caller.
        Effect.ignore
      )

/** The surface a request was raised on, for a call no paused turn holds. */
const surfaceOfOrigin = (record: ApprovalRecord): AgentSurface =>
  record.origin?.kind === 'chat' || record.origin?.kind === 'schedule'
    ? record.origin.kind
    : 'automation'

/**
 * The person who asked, in a chat or through the execute endpoint, when no
 * paused turn holds her: the call still runs as her, with her table and field
 * permissions, whoever approved it.
 */
const storedCaller = (record: ApprovalRecord) =>
  (record.origin?.kind === 'chat' || record.origin?.kind === 'execute') &&
  record.requestedById !== undefined
    ? { userId: record.requestedById }
    : undefined

/** A request whose origin was not kept, and whose turn is gone: nothing tells how to run it. */
const NOT_KEPT: ApprovalExecution = {
  outcome: 'not-run',
  code: APPROVAL_CANNOT_RUN,
  message: 'This request was made before its call was kept, so the approved call did not run.',
}

/**
 * Run the approved call of `record` from what the request stores, and answer
 * what it did, after it ran. The paused turn, when the server still holds it,
 * is the call's caller and conversation: it goes on afterwards with the
 * result, except on a run started from received mail, where nothing continues
 * the agent's turn. A resumed run the agent's day refuses, at a later call,
 * is recorded failed in the agent's activity (`ai.agent.run.failed`, naming
 * the member who decided while she has an account), and its sentence goes to the operator log.
 */
export const resumeApprovedTurn = <R>(
  input: ResumeApprovedTurnInput<R>
): Effect.Effect<ApprovalExecution, never, R | AgentTurnRequirements> =>
  Effect.gen(function* () {
    const store = yield* AgentApprovalStore
    const { record } = input
    const continuation = Option.getOrUndefined(yield* store.takeContinuation(record.id))
    const cannotRun = approvalCannotRun(input.agent, record, input.app)
    if (cannotRun !== undefined) return cannotRun
    if (continuation === undefined && record.origin === undefined) return NOT_KEPT
    const ran = yield* runStoredCall(input, continuation)
    const goesOn =
      continuation !== undefined &&
      continuation.remainingSteps > 0 &&
      record.origin?.kind !== 'mail'
    if (goesOn) yield* continueTurn(input, continuation, ran)
    return ran.execution
  }).pipe(Effect.withSpan('agents.resume-approved-turn'))

/** Whom the approved turn answers: judged on the approver's session when she is the same person. */
const callerOnceApproved = (
  asked: AgentCaller | undefined,
  approver: CallApprover
): AgentCaller | undefined => (asked?.userId === approver.id ? letOnFrom(asked, approver) : asked)

/**
 * The agent as it asked: the calls of an approved script are judged as those of
 * the run that held it, and on one received mail started, every write and
 * outbound call waits for a person.
 */
const agentAsAsked = (agent: Agent, record: ApprovalRecord): Agent =>
  record.origin?.kind === 'mail' ? agentHeldOnMailRun(agent, []) : agent

/** Run the approved call, as the paused turn would have, or from what the request stores. */
const runStoredCall = <R>(
  input: ResumeApprovedTurnInput<R>,
  continuation: ApprovalContinuation | undefined
) =>
  Effect.gen(function* () {
    const { record, approver } = input
    const caller = callerOnceApproved(continuation?.caller, approver)
    // The approved call may be an external MCP tool, which `runOther` runs.
    const external = yield* withAgentMcpTools(input.agent, {
      runAction: input.runActionFor(caller ?? storedCaller(record)),
    })
    const agent = agentAsAsked(input.agent, record)
    const context = {
      surface: continuation?.surface ?? surfaceOfOrigin(record),
      agent,
      app: input.app,
      caller,
      setGoingBy: approver,
      // A call the resumed turn holds again is still the person's request.
      requestedById: caller?.userId ?? record.requestedById,
      // And it still comes from the run the first one came from, which an erasure finds it by.
      origin: record.origin,
      tools: external.tools,
    }
    const call = continuation?.call ?? storedApprovalCall(record)
    const result = yield* runApprovedToolCall(agent, call, context)
    return { context, call, result, execution: executionOfOutcome(result.outcome, result.content) }
  })

/** The paused turn, going on with the approved call's result and the steps it had left. */
const continueTurn = <R>(
  input: ResumeApprovedTurnInput<R>,
  continuation: ApprovalContinuation,
  ran: Effect.Success<ReturnType<typeof runStoredCall<R>>>
) => {
  const { messages, tools, remainingSteps } = continuation
  const { context, call, result } = ran
  return runAgentTurnToEnd({
    ...context,
    messages: [
      ...messages,
      ...answerUnanswered(messages, call.id),
      { role: 'tool', content: result.content, toolCallId: call.id },
    ],
    toolDefinitions: tools,
    maxSteps: remainingSteps,
    model: {
      temperature: input.agent.temperature,
      maxTokens: input.agent.maxTokens,
    },
  }).pipe(
    // A later call the agent's day refused ends the resumed run as failed, with its sentence.
    Effect.tap((turn) => (turn.refused === undefined ? Effect.void : Effect.fail(turn.refused))),
    Effect.tapError((error) => recordRefusedRun(error, input, context.surface)),
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        logError('[agent-runtime] resumed turn failed after its approved call ran', cause)
      })
    ),
    // effect-swallow: the approved call has run and been logged; a failure summarising it afterwards must not undo the approval.
    Effect.catchCause(() => Effect.void)
  )
}
