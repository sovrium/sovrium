/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The chat routes' side of a turn: the steps only a route can take, handed to
 * the turn's program (`application/use-cases/agents/chat-turn/run-chat-turn.ts`),
 * and that program composed into the handler's own, buffered or streamed.
 *
 * Every step is an Effect run inside the turn, on the request's services. A
 * step that fails fails the turn with a `ChatTurnStepError`, which the route
 * answers through the sanitized error envelope.
 */

import { Effect } from 'effect'
import {
  runChatTurn,
  type ChatTurnError,
  type ChatTurnSteps,
  type TurnOutcome,
} from '@/application/use-cases/agents/chat-turn/run-chat-turn'
import { NOBODY_BEHIND } from '@/domain/models/app/agents/administrator-act-validation'
import { conversationsWithheldFrom } from '@/domain/models/app/agents/withheld-conversation-service'
import {
  answerFailures,
  toErrorResponse,
  type HandlerAnswer,
} from '@/presentation/api/runtime/run-effect'
import { chatProviderFailure, chatTurnSpec } from './chat-agent-turn'
import { appendConversationTurn, getConversationHistory } from './chat-conversation-store'
import { keepReadableHits } from './chat-knowledge-citations'
import { isWriteCommand } from './chat-mutation-flow'
import { keepListedExchanges } from './chat-replay-scope'
import { respondWithTurnStream } from './chat-stream'
import { heldRecordWrites, respondWithActions, toolTurnActions } from './chat-tool-reply'
import { finishChatTurn, type ChatTurnInput } from './chat-turn-completion'
import { questionContent, readCarriedFiles, readStoredHistory } from './chat-turn-parts'
import type { AdmittedTurnParts } from './chat-turn-parts'
import type { AgentTurnSpec } from '@/application/use-cases/agents/agent-runtime'
import type { StepRequirements } from '@/application/use-cases/automations/run/types'
import type { App } from '@/domain/models/app'
import type { WithheldConversations } from '@/domain/models/app/agents/withheld-conversation-service'
import type { RequestServices } from '@/infrastructure/logging/request-effect'
import type { Context } from 'hono'

/** The past conversations the person chatting is not shown from her session. */
const withheldFromReader = (turn: ChatTurnInput): WithheldConversations | undefined =>
  conversationsWithheldFrom(turn.reader, turn.app)

/** The steps of a turn the chat routes run, for the caller its input names. */
const chatTurnSteps = (c: Context): ChatTurnSteps<ChatTurnInput, RequestServices> => ({
  sessionHistory: (turn) => Effect.sync(() => getConversationHistory(c, turn.sessionId)),
  withheld: withheldFromReader,
  keepListedExchanges: (turn, exchanges) =>
    keepListedExchanges({ app: turn.app, reader: turn.reader }, exchanges),
  replayExchanges: (turn, exchanges) => readStoredHistory(turn.actorName, exchanges),
  carriedFiles: (turn) =>
    readCarriedFiles(turn.actorName, turn.sessionId, withheldFromReader(turn)),
  // The caller's read gate, exactly as the search route runs it.
  keepReadable: (turn, app, hits) => keepReadableHits(app, turn.reader, hits),
  buildSpec: (turn, options) => chatTurnSpec(turn, options),
  // A declared agent's turn whose model called no tool, on a write she commands.
  writesFromMessage: (turn) =>
    isWriteCommand({
      app: turn.app,
      message: turn.message,
      userId: turn.actorName,
      userRole: turn.userRole,
      reader: turn.reader,
    }),
})

/** A stream bound to no agent: the caller's question alone, no tools, no history. */
export interface GenericStreamTurn {
  readonly message: string
  readonly sessionId: string
  readonly actorName: string
  readonly systemPrompt: string
  readonly app?: App | undefined
  readonly parts?: AdmittedTurnParts | undefined
  /** The past conversations the caller's session is not shown. */
  readonly withheld: WithheldConversations | undefined
}

/** The model's answer to the question alone, with the files sent earlier in its conversation. */
const genericStreamSpec = (
  turn: GenericStreamTurn,
  carried: Parameters<typeof questionContent>[2]
): AgentTurnSpec<StepRequirements> => ({
  surface: 'chat',
  ...NOBODY_BEHIND,
  app: turn.app,
  chatActor: turn.actorName,
  tools: { runAction: () => Effect.succeed({ ok: false, error: 'no actions' }) },
  messages: [{ role: 'user', content: questionContent(turn.message, turn.parts, carried) }],
  toolDefinitions: [],
  maxSteps: 1,
  stream: true,
})

/**
 * The steps of a generic stream: it replays no history and is bound to no
 * agent, so it reads no knowledge — only the files its conversation was sent.
 */
const genericStreamSteps: ChatTurnSteps<GenericStreamTurn, RequestServices> = {
  sessionHistory: () => Effect.succeed([]),
  withheld: (turn) => turn.withheld,
  keepListedExchanges: () => Effect.succeed([]),
  replayExchanges: () => Effect.succeed([]),
  carriedFiles: (turn) => readCarriedFiles(turn.actorName, turn.sessionId, turn.withheld),
  keepReadable: () => Effect.succeed([]),
  buildSpec: (turn, options) => Effect.succeed(genericStreamSpec(turn, options.carried)),
}

/** Answer a turn that failed: a provider's failure with its status, a step's as a fault. */
const answerTurnFailure = (c: Context, failure: ChatTurnError, actorName: string) =>
  failure._tag === 'ChatTurnStepError'
    ? Effect.succeed(toErrorResponse(c, failure.cause))
    : chatProviderFailure(c, failure, actorName)

/** Answer a buffered turn's outcome with the `{ reply, actions, sessionId }` envelope. */
const respondToOutcome = (
  c: Context,
  asked: ChatTurnInput,
  outcome: TurnOutcome<ChatTurnInput>
): Effect.Effect<Response, never, RequestServices> => {
  if (outcome.kind === 'prose')
    return answerFailures(c, finishChatTurn(c, outcome.turn, outcome.reply))
  if (outcome.kind === 'streamed')
    return Effect.die(new Error('A buffered chat turn cannot stream.'))
  appendConversationTurn(c, asked, asked.message, outcome.reply)
  return Effect.map(heldRecordWrites(outcome.toolResults), (pendingApprovals) =>
    respondWithActions(c, {
      reply: outcome.reply,
      actions: toolTurnActions(outcome.toolResults),
      sessionId: asked.sessionId,
      rateLimitRemaining: asked.rateLimitRemaining,
      citations: outcome.citations,
      pendingApprovals,
    })
  )
}

/**
 * One buffered chat turn, answered.
 *
 * A turn that called tools answers with the model's final reply and one action
 * per tool call. A turn that called none completes as it always has: a
 * generic turn's prose goes through the record-query / mutation /
 * automation-trigger completion, and an agent's prose is its answer — never a
 * table dump — unless the person's message commands a record write, which is
 * completed as the generic chat completes it.
 */
export const answerChatTurn = (
  c: Context,
  asked: ChatTurnInput
): Effect.Effect<Response, never, RequestServices> =>
  runChatTurn(asked, chatTurnSteps(c), { kind: 'buffered' }).pipe(
    Effect.matchEffect({
      onFailure: (failure) => answerTurnFailure(c, failure, asked.actorName),
      onSuccess: (outcome) => respondToOutcome(c, asked, outcome),
    })
  )

/** One streamed turn of the program, forwarded until the stream ends. */
const streamTurn = <I extends ChatTurnInput | GenericStreamTurn>(
  c: Context,
  handle: HandlerAnswer,
  turn: I,
  run: {
    readonly steps: ChatTurnSteps<I, RequestServices>
    readonly parentId: string | undefined
  }
): Effect.Effect<Response, never, RequestServices> =>
  respondWithTurnStream(c, handle, { userId: turn.actorName, sessionId: turn.sessionId }, (wire) =>
    runChatTurn(turn, run.steps, { kind: 'stream', wire, parentId: run.parentId })
  )

/** Stream an agent-bound turn: its prompt, its tools, its gates and its knowledge. */
export const streamAgentChatTurn = (
  c: Context,
  handle: HandlerAnswer,
  turn: ChatTurnInput,
  parentId: string | undefined
): Effect.Effect<Response, never, RequestServices> =>
  streamTurn(c, handle, turn, { steps: chatTurnSteps(c), parentId })

/** Stream a generic turn: the model's answer to the question alone. */
export const streamGenericChatTurn = (
  c: Context,
  handle: HandlerAnswer,
  turn: GenericStreamTurn,
  parentId: string | undefined
): Effect.Effect<Response, never, RequestServices> =>
  streamTurn(c, handle, turn, { steps: genericStreamSteps, parentId })
