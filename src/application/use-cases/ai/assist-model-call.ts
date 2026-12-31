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
 *
 * A call the model wrote in its words instead of making it is never the
 * person's to read: it is made when it is plainly one call, else the model is
 * asked once more, and a reply that still holds one is no word at all.
 */

import { Effect, Ref } from 'effect'
import { AiService, messageText } from '@/application/ports/services/ai-service'
import { SHAPE_EXAMPLE_WORDS } from '@/application/use-cases/config/edit-operation-decode'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { CORE_EDIT_OPERATIONS } from '@/domain/models/api/config'
import {
  showsMachinery,
  writtenCallIn,
  type WrittenCall,
} from '@/domain/models/app/edit-operation-written-call-service'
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

/** What the model reads when it wrote a call in its words, or named a tool in them. */
export const WRITTEN_CALL_REMINDER =
  'Nothing was done by that answer: it writes a tool call as text, or names a tool. Call the tool itself, or, if nothing is left to do, tell the person in plain words what changed.'

/** `call` as the model's own: the provider's id is nine letters or digits, as the strictest asks. */
const madeOf = (reply: ChatReply, call: WrittenCall): ChatReply => ({
  ...reply,
  content: '',
  toolCalls: [{ ...call, id: crypto.randomUUID().replaceAll('-', '').slice(0, 9) }],
  finishReason: 'tool-calls',
})

/** Whether the request already made `call`: written again, it is no new one. */
const alreadyMade = (messages: ReadonlyArray<ChatMessage>, call: WrittenCall): boolean =>
  messages.some((message) =>
    (message.toolCalls ?? []).some(
      (made) =>
        made.name === call.name && JSON.stringify(made.arguments) === JSON.stringify(call.arguments)
    )
  )

/**
 * The reply with no call left in its words: the call made when it is plainly
 * one, `undefined` when the words hold one that is not.
 */
const readable = (input: ChatInput, reply: ChatReply): ChatReply | undefined => {
  const tools = (input.tools ?? []).map((tool) => tool.function.name)
  if ((reply.toolCalls ?? []).length > 0 || !showsMachinery(reply.content, tools)) return reply
  const call = writtenCallIn(reply.content, tools)
  return call === undefined || alreadyMade(input.messages, call) ? undefined : madeOf(reply, call)
}

/** The conversation with the model's own reply, when it said a word, then `reminder`. */
const askedAgain = (input: ChatInput, reply: ChatReply, reminder: string): ChatInput => ({
  ...input,
  messages: [
    ...input.messages,
    ...(reply.content === '' ? [] : [{ role: 'assistant' as const, content: reply.content }]),
    { role: 'user', content: reminder },
  ],
})

/** One model call whose reply holds no call in its words: the model is asked once more when one does. */
const callInWords = (input: ChatInput): Effect.Effect<ChatReply, AiProviderFailure, AiService> =>
  Effect.gen(function* () {
    const reply = yield* callModel(input)
    const read = readable(input, reply)
    if (read !== undefined) return read
    const second = yield* callModel(askedAgain(input, reply, WRITTEN_CALL_REMINDER))
    return readable(input, second) ?? { ...second, content: '' }
  })

/**
 * The builder's model call for one request: `reminded` holds whether the
 * reminder of a ready call was already sent in it, so it is sent at most once.
 */
export const builderModelCall =
  (reminded: Ref.Ref<boolean>) =>
  (input: ChatInput): Effect.Effect<ChatReply, AiProviderFailure, AiService> =>
    Effect.gen(function* () {
      const reply = yield* callInWords(input)
      if ((reply.toolCalls ?? []).length > 0 || !handedReadyCall(input.messages)) return reply
      if (yield* Ref.getAndSet(reminded, true)) return reply
      return yield* callInWords(askedAgain(input, reply, READY_CALL_REMINDER))
    }).pipe(Effect.withSpan('ai.assist-model-call'))
