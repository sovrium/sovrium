/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How the desktop builder calls its model, one step of `assist-turn.ts`.
 *
 * Ollama's "tool not found" 500 is read back as the call it refused, so the
 * model is told which tool does not exist. And when the last answer the model
 * read handed it a ready call (an operation name and its arguments, or its
 * arguments alone, as in {"thing": …}, as a refusal writes them) and the model
 * replies with words and no call, it is reminded once per request to make
 * that call or say why not: a small model
 * often answers a refusal by asking the person what the refusal already said.
 * A second reply without a call is kept, and the request ends on it.
 */

import { Effect, Ref } from 'effect'
import { AiService, messageText } from '@/application/ports/services/ai-service'
import { SHAPE_EXAMPLE_WORDS } from '@/application/use-cases/config/edit-operation-decode'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { CORE_EDIT_OPERATIONS } from '@/domain/models/api/config'
import { rejectedToolOf } from '@/domain/models/process-env/ai/local-model-settings'
import type {
  AiProviderFailure,
  ChatInput,
  ChatMessage,
  ChatReply,
} from '@/application/ports/services/ai-service'

/** The model's call to a tool that was not offered, read back from Ollama's refusal. */
const rejectedCallReply = (tool: string): ChatReply => ({
  content: '',
  model: '',
  toolCalls: [{ id: `rejected_${crypto.randomUUID()}`, name: tool, arguments: {} }],
  finishReason: 'tool-calls',
})

/**
 * One model call, with Ollama's "tool not found" 500 read as the call it
 * refused. Never retried: a refusal answered again is the same refusal, and a
 * provider that fails is said to the person rather than asked twice.
 */
const callModel = (input: ChatInput): Effect.Effect<ChatReply, AiProviderFailure, AiService> =>
  Effect.flatMap(Effect.service(AiService), (ai) =>
    ai.chat({ ...input, retry: false }).pipe(
      Effect.catchTag('AiProviderError', (error) => {
        const tool = rejectedToolOf(error.statusCode, error.message)
        return tool === undefined ? Effect.fail(error) : Effect.succeed(rejectedCallReply(tool))
      })
    )
  )

/**
 * A ready call in an answer: an operation's name, then its arguments
 * (`add_entities {…}`), or its arguments alone, however the answer introduces
 * them (`as in {"thing": …}`, `For example: {"thing": …}`).
 */
const READY_CALL = new RegExp(
  `\\b(?:${CORE_EDIT_OPERATIONS.map((operation) => operation.name).join('|')})\\b[^{}"]{0,12}\\{|\\{\\s*"\\w+"\\s*:`
)

/** An operation's own example call: a shape to fill, not a call handed to make. */
// The words hold no character a regular expression reads specially.
const SHAPE_EXAMPLE = new RegExp(`${SHAPE_EXAMPLE_WORDS} \\w+ \\{.*?\\}\\.`, 'g')

const withoutShape = (summary: string): string => summary.replace(SHAPE_EXAMPLE, '')

/** What the model reads when it answered a ready call with words. */
export const READY_CALL_REMINDER =
  'The last answer handed you a ready call. Make that call now, or say in one sentence why not.'

/**
 * Whether the last message the model read is an operation's answer handing it
 * a ready call. A change that was made is never followed up: a call a done
 * answer mentions is an offer for the person, not a step of this request.
 */
const handedReadyCall = (messages: ReadonlyArray<ChatMessage>): boolean => {
  const last = messages.at(-1)
  if (last?.role !== 'tool') return false
  const answer = parseJsonText(messageText(last.content))
  const { status, summary } = (typeof answer === 'object' && answer !== null ? answer : {}) as {
    readonly status?: unknown
    readonly summary?: unknown
  }
  return status !== 'done' && typeof summary === 'string' && READY_CALL.test(withoutShape(summary))
}

/**
 * The builder's model call for one request: `reminded` holds whether the
 * reminder was already sent in it, so it is sent at most once.
 */
export const builderModelCall =
  (reminded: Ref.Ref<boolean>) =>
  (input: ChatInput): Effect.Effect<ChatReply, AiProviderFailure, AiService> =>
    Effect.gen(function* () {
      const reply = yield* callModel(input)
      if ((reply.toolCalls ?? []).length > 0 || !handedReadyCall(input.messages)) return reply
      if (yield* Ref.getAndSet(reminded, true)) return reply
      return yield* callModel({
        ...input,
        messages: [
          ...input.messages,
          { role: 'assistant', content: reply.content },
          { role: 'user', content: READY_CALL_REMINDER },
        ],
      })
    }).pipe(Effect.withSpan('ai.assist-model-call'))
