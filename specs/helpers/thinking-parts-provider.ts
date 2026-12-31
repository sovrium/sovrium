/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  startChatCompletionsProvider,
  textReply,
  type ChatCompletionsProvider,
  type ReceivedChatRequest,
  type WireReply,
} from '@/specs/helpers/chat-completions-provider'

/**
 * A PROVIDER THAT ANSWERS WITH A LIST OF PARTS, on the OpenAI chat-completions wire:
 * the shape Mistral documents for a model that reasons
 * (https://docs.mistral.ai/inference/conversations/reasoning).
 *
 * - **A whole reply**: `content` is a list, a `thinking` part holding a list of
 *   its own, then the answer in `text` parts. A `reference` part may sit between
 *   two of them, where the answer cites a source.
 * - **A streamed reply**: `content` changes shape on the way. A list holding a
 *   `thinking` part while the model thinks; ONE list holding the last
 *   `thinking` part and the first `text` part; then plain strings.
 *
 * The page shows no tool call from a model that reasons. This provider writes
 * one the way the message schema allows: the thinking in `content`, the calls
 * in `tool_calls`.
 */

/** What the model thinks and says in one reply, each in the pieces it arrives in. */
export interface ThinkingReply {
  readonly thinking: readonly [string, ...string[]]
  /** The answer, in order; empty for a reply that only makes calls. */
  readonly text: readonly string[]
  readonly calls?: ReadonlyArray<{
    readonly id: string
    readonly name: string
    readonly arguments: Readonly<Record<string, unknown>>
  }>
}

/** The tokens every reply reports: the thinking is inside `completion_tokens`. */
export const THINKING_USAGE = { prompt_tokens: 40, completion_tokens: 412, total_tokens: 452 }

const thinkingPart = (text: string) => ({ type: 'thinking', thinking: [{ type: 'text', text }] })
const textPart = (text: string) => ({ type: 'text', text })
const REFERENCE_PART = { type: 'reference', reference_ids: [1] }

const toReply = ({ thinking, text, calls = [] }: ThinkingReply): WireReply => {
  const toolCalls = calls.map((call) => ({
    id: call.id,
    type: 'function',
    function: { name: call.name, arguments: JSON.stringify(call.arguments) },
  }))
  const [firstWords, ...otherWords] = text
  return {
    message: {
      role: 'assistant',
      content: [
        thinkingPart(thinking.join('')),
        ...text.flatMap((words, index) =>
          index === 0 ? [textPart(words)] : [REFERENCE_PART, textPart(words)]
        ),
      ],
      tool_calls: toolCalls.length > 0 ? toolCalls : null,
    },
    deltas: [
      { role: 'assistant', content: '' },
      ...thinking.slice(0, -1).map((piece) => ({ content: [thinkingPart(piece)] })),
      {
        content: [
          thinkingPart(thinking.at(-1) ?? ''),
          ...(firstWords === undefined ? [] : [textPart(firstWords)]),
        ],
      },
      ...otherWords.map((words) => ({ content: words })),
      ...(toolCalls.length > 0
        ? [{ tool_calls: toolCalls.map((call, index) => ({ index, ...call })) }]
        : []),
    ],
    finish: toolCalls.length > 0 ? 'tool_calls' : 'stop',
  }
}

/** Start the provider: `first` answers every request, `afterTools` the ones carrying a tool result. */
export const startThinkingPartsProvider = (options: {
  readonly model: string
  readonly first: ThinkingReply
  readonly afterTools?: ThinkingReply
}): Promise<ChatCompletionsProvider<ReceivedChatRequest>> =>
  startChatCompletionsProvider<ReceivedChatRequest>({
    model: options.model,
    usage: THINKING_USAGE,
    reply: (request) =>
      toReply(
        request.messages.some((message) => message.role === 'tool')
          ? (options.afterTools ?? options.first)
          : options.first
      ),
  })

/** The limit a request sets on its answer, whichever name it travels under. */
export const answerLimitOf = (request: ReceivedChatRequest | undefined): number | undefined =>
  request?.max_completion_tokens ?? request?.max_tokens

/** What a reply of `completion` tokens, thinking included, reports for a 40-token question. */
const usageOf = (completion: number) => ({
  prompt_tokens: 40,
  completion_tokens: completion,
  total_tokens: 40 + completion,
})

/**
 * A model that spends `thinkingTokens` before its first word, inside the
 * request's limit, as the thinking models of Mistral, Google and OpenAI do. A
 * limit the thinking uses up gets an empty answer cut at `length`, a success
 * for HTTP; a larger one gets `answer`.
 */
export const startThinkingInsideLimitProvider = (options: {
  readonly model: string
  readonly thinkingTokens: number
  readonly answer: string
}): Promise<ChatCompletionsProvider<ReceivedChatRequest>> => {
  return startChatCompletionsProvider<ReceivedChatRequest>({
    model: options.model,
    usage: usageOf(options.thinkingTokens + 24),
    reply: (request) => {
      const limit = answerLimitOf(request) ?? Number.POSITIVE_INFINITY
      return limit > options.thinkingTokens
        ? textReply(options.answer)
        : { ...textReply(''), finish: 'length', usage: usageOf(limit) }
    },
  })
}
