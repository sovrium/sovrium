/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One model call an agent lends its model to, with NO tool offered: a page's
 * summary of a view (`openAiSummary`) and its drafts of records
 * (`openAiDrafts`). The call is metered as a turn's call is
 * (`meterModelStep`): its cost is charged once to the agent's daily budget
 * and, when a member started it with an agent that counts her tokens, to her
 * allowance, by `settle` when the reply arrives, or by the stream's finalizer
 * when the request is abandoned while the model writes.
 */

import { Effect, Stream } from 'effect'
import { AiProviderError } from '@/application/ports/services/ai-service'
import { bufferedStep } from './agent-model-step'
import { meterModelStep, type ChargedTurn } from './agent-turn-charges'
import type { AgentGuard } from '@/application/ports/services/agent-guard'
import type {
  AiError,
  AiService,
  ChatInput,
  ChatMessage,
  ChatReply,
} from '@/application/ports/services/ai-service'

/** What a tool-less call sends: the messages and the agent's sampling settings. */
export interface ToolLessCallInput {
  readonly messages: ReadonlyArray<ChatMessage>
  readonly temperature?: number
  readonly maxTokens?: number
}

/**
 * The provider request of a tool-less call: exactly the messages and the
 * model settings, and no `tools` key whatever the caller passed.
 */
export const toolLessChatInput = (input: ToolLessCallInput): ChatInput => ({
  messages: input.messages,
  ...(input.temperature === undefined ? {} : { temperature: input.temperature }),
  ...(input.maxTokens === undefined ? {} : { maxTokens: input.maxTokens }),
})

/**
 * Ask the model once with exactly `request`, metered as a turn's call is: its
 * estimate reserved of the agent's day before the model is asked (a refusal
 * fails with `AgentCallRefused`), its cost charged once to the day and, when
 * the turn counts it, to the member's allowance. Answers the model's reply.
 * A tool that asks a model on a turn's behalf asks it through this.
 */
export const meteredModelCall =
  (charged: ChargedTurn) =>
  (request: ChatInput): Effect.Effect<ChatReply, AiError, AiService | AgentGuard> =>
    Effect.scoped(
      Effect.flatMap(meterModelStep(charged, request.messages, request.tools ?? []), (meter) =>
        meter.track(bufferedStep(undefined, request)).pipe(
          Stream.tap((item) => (item.kind === 'reply' ? meter.settle(item.reply) : Effect.void)),
          Stream.runFold(
            (): ChatReply | undefined => undefined,
            (last, item) => (item.kind === 'reply' ? item.reply : last)
          )
        )
      )
    ).pipe(
      Effect.filterOrFail(
        (reply): reply is ChatReply => reply !== undefined,
        () => new AiProviderError({ statusCode: 502, message: 'the model sent no reply' })
      ),
      Effect.withSpan('agents.metered-model-call')
    )

/** Ask the model once, offering no tool, and charge what it cost once; answers its text. */
export const callModelWithoutTools = Effect.fn('agents.call-model-without-tools')(function* (
  charged: ChargedTurn,
  input: ToolLessCallInput
) {
  const reply = yield* meteredModelCall(charged)(toolLessChatInput(input))
  return reply.content
})
