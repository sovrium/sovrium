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
  type WireRefusal,
  type WireReply,
} from '@/specs/helpers/chat-completions-provider'

/**
 * A PROVIDER THAT SIGNS ITS TOOL CALLS, on the OpenAI chat-completions wire.
 *
 * Gemini attaches a signature to the tool call it makes and refuses the next
 * request of the turn when the call comes back without it. On this wire the
 * signature travels in the call's `extra_content`. The shared fakes write a
 * call's id, name and arguments only, so this one exists to say what they
 * cannot: it answers the first request with the calls it is given, signed or
 * not, and every request that carries a tool result with a closing sentence.
 *
 * It never refuses a missing signature: a spec reads what came back from
 * `requests()`, so a red names the field and not a provider error.
 */

/** A call the provider makes; `signature` is what it attaches to it, when it does. */
export interface SignedToolCall {
  readonly id: string
  readonly name: string
  readonly arguments: Readonly<Record<string, unknown>>
  readonly signature?: string
}

/** A tool call as it travels on the wire, in either direction. */
export interface WireToolCall {
  readonly id?: string
  readonly function?: { readonly name?: string; readonly arguments?: string }
  readonly extra_content?: unknown
}

/** One chat request the provider received. */
export interface SignedProviderRequest extends ReceivedChatRequest {
  readonly messages: ReadonlyArray<{
    readonly role: string
    readonly tool_calls?: ReadonlyArray<WireToolCall>
  }>
}

export type SignedToolCallProvider = ChatCompletionsProvider<SignedProviderRequest>

/** The `extra_content` a signature travels in. */
export const signatureContent = (signature: string) => ({
  google: { thought_signature: signature },
})

/** The tool calls a request sends back to the provider, from its assistant messages. */
export const returnedToolCalls = (
  request: SignedProviderRequest | undefined
): ReadonlyArray<WireToolCall> =>
  (request?.messages ?? [])
    .filter((message) => message.role === 'assistant')
    .flatMap((message) => message.tool_calls ?? [])

const toWire = (call: SignedToolCall) => ({
  id: call.id,
  type: 'function',
  function: { name: call.name, arguments: JSON.stringify(call.arguments) },
  ...(call.signature === undefined ? {} : { extra_content: signatureContent(call.signature) }),
})

const callsReply = (signed: ReadonlyArray<SignedToolCall>): WireReply => {
  const calls = signed.map(toWire)
  return {
    message: { role: 'assistant', content: null, tool_calls: calls },
    deltas: [
      {
        role: 'assistant',
        content: null,
        tool_calls: calls.map((call, index) => ({ index, ...call })),
      },
    ],
    finish: 'tool_calls',
  }
}

/** Start the provider: `calls` answer the first request, `closing` the one after the results. */
export const startSignedToolCallProvider = (options: {
  readonly model: string
  readonly calls: ReadonlyArray<SignedToolCall>
  readonly closing: string
}): Promise<SignedToolCallProvider> =>
  startChatCompletionsProvider<SignedProviderRequest>({
    model: options.model,
    usage: { prompt_tokens: 40, completion_tokens: 12, total_tokens: 52 },
    reply: (request) =>
      request.messages.some((message) => message.role === 'tool')
        ? textReply(options.closing)
        : callsReply(options.calls),
  })

/** One turn of a scripted model: the calls it makes, its closing words, or a refusal. */
export type SigningTurn =
  | {
      readonly calls: ReadonlyArray<{
        readonly name: string
        readonly arguments: Readonly<Record<string, unknown>>
      }>
    }
  | { readonly text: string }
  | WireRefusal

/** What Gemini answers when a call of the current turn comes back without its signature. */
const missingSignature = (name: string): WireRefusal => ({
  status: 400,
  body: [
    {
      error: {
        code: 400,
        message: `Function call is missing a thought_signature in functionCall parts. This is required for tools to work correctly, and missing thought_signature may lead to degraded model performance. Additional data, function call \`${name}\`.`,
        status: 'INVALID_ARGUMENT',
      },
    },
  ],
})

/** The signature this provider puts on a call it makes first in a reply. */
const signatureOf = (id: string): string => `signed:${id}`

/**
 * The first unsigned call of the current turn (every message after the last
 * user message): each reply sent back must open with a call this provider
 * signed, its signature unchanged. The calls made beside it carry none.
 */
const unsignedCall = (request: SignedProviderRequest): WireToolCall | undefined => {
  const from = request.messages.findLastIndex((message) => message.role === 'user') + 1
  return request.messages
    .slice(from)
    .flatMap((message) => (message.tool_calls ?? []).slice(0, 1))
    .find(
      (call) =>
        JSON.stringify(call.extra_content) !==
        JSON.stringify(signatureContent(signatureOf(call.id ?? '')))
    )
}

/**
 * A model that signs the first call of each reply and refuses, as Gemini does,
 * a request that sends a call back without its signature. It plays `turns` in
 * order, one per request it accepts, and repeats the last one. A refused
 * request plays no turn.
 */
export const startStrictSigningProvider = (options: {
  readonly model: string
  readonly turns: readonly [SigningTurn, ...SigningTurn[]]
}): Promise<SignedToolCallProvider> => {
  let played = 0
  return startChatCompletionsProvider<SignedProviderRequest>({
    model: options.model,
    usage: { prompt_tokens: 40, completion_tokens: 12, total_tokens: 52 },
    reply: (request) => {
      const unsigned = unsignedCall(request)
      if (unsigned !== undefined) return missingSignature(unsigned.function?.name ?? 'unknown')
      const turn = options.turns[Math.min(played, options.turns.length - 1)] ?? options.turns[0]
      played += 1
      if ('status' in turn) return turn
      if ('text' in turn) return textReply(turn.text)
      return callsReply(
        turn.calls.map((call, index) => {
          const id = `call_${String(played)}_${String(index + 1)}`
          return { ...call, id, ...(index === 0 ? { signature: signatureOf(id) } : {}) }
        })
      )
    },
  })
}
