/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the harness sends a model, and how an answer comes back, per wire.
 *
 * Two wires. `openai`: `POST <base>/chat/completions`, every remote provider
 * and the fake. `ollama-native`: `POST <base>/api/chat`, for Ollama, because
 * its OpenAI-compatible endpoint CANNOT carry a context size ("The OpenAI API
 * does not have a way of setting the context size for a model", Ollama's
 * compatibility page): through it a model runs at the daemon's default, 4k
 * tokens on a machine with under 24 GiB of VRAM, and a 16k prompt is cut
 * silently. The native endpoint carries all three settings below: `options.
 * num_ctx`, `options.temperature`, and `think` (a boolean).
 *
 * The three settings mirror what the product must send a local model:
 *
 * - **context** (`num_ctx`), default {@link DEFAULT_SETTINGS}: the prompt must fit;
 * - **thinking** off: on by default for the Qwen and Gemma families, where it
 *   can interfere with tool calls;
 * - **temperature** 0.1: what model publishers recommend for tool use.
 *
 * A remote OpenAI-compatible provider takes the temperature only: it sizes
 * its own context, and has no portable thinking switch. A model that refuses a
 * temperature is sent none (`settingsForModel`, `eval-providers.ts`), as the
 * engine asks it. {@link sentSettings}
 * says exactly what reaches each wire, and is what the run header prints and
 * the cache key carries, so a setting that was not sent is never claimed.
 *
 * A fourth setting, the answer limit, goes on both wires (`max_tokens`,
 * `options.num_predict`) in the builder context only (`contextSettings`,
 * `eval-builder.ts`), because the builder sends one with every call.
 *
 * Every request is buffered, as the builder's own model calls are: no answer
 * is ever read from a stream. An answer's `content` is a string or, from a
 * reasoning model, a list of parts: {@link answerText} reads both.
 *
 * Pure: the loop (`eval-loop.ts`) does the I/O.
 */

import {
  LOCAL_MODEL_SETTINGS,
  type LocalModelSettings,
} from '@/domain/models/process-env/ai/local-model-settings'

export type Wire = 'openai' | 'ollama-native'

/** Context size, thinking and temperature: the shipped builder's own type; and the answer limit. */
export interface ModelSettings extends Omit<LocalModelSettings, 'temperature'> {
  /** Sampling temperature; absent, none is sent. */
  readonly temperature?: number
  /** The longest answer one call allows, in tokens; absent, none is sent. */
  readonly answerLimit?: number
}

/** The measured settings, read from the one module the shipped builder reads. */
export const DEFAULT_SETTINGS: LocalModelSettings = LOCAL_MODEL_SETTINGS

/** The settings one wire actually carries; an absent key was not sent. */
export interface SentSettings {
  readonly temperature?: number
  readonly numCtx?: number
  readonly think?: boolean
  readonly answerLimit?: number
}

export const sentSettings = (wire: Wire, settings: ModelSettings): SentSettings => ({
  ...(settings.temperature === undefined ? {} : { temperature: settings.temperature }),
  ...(wire === 'ollama-native' ? { numCtx: settings.numCtx, think: settings.think } : {}),
  ...(settings.answerLimit === undefined ? {} : { answerLimit: settings.answerLimit }),
})

const limitWords = ({ answerLimit }: SentSettings): string =>
  answerLimit === undefined ? '' : `, answer limit ${String(answerLimit)} tokens`

const temperatureWords = ({ temperature }: SentSettings): string =>
  temperature === undefined
    ? 'no temperature (this model refuses one)'
    : `temperature ${String(temperature)}`

/** One line for the run header and the cache key, stable for one wire and setting. */
export const describeSent = (wire: Wire, sent: SentSettings): string =>
  wire === 'ollama-native'
    ? `ollama /api/chat: num_ctx ${String(sent.numCtx)}, think ${sent.think === true ? 'on' : 'off'}, ${temperatureWords(sent)}${limitWords(sent)}`
    : `/chat/completions: ${temperatureWords(sent)}${limitWords(sent)} (context and thinking not sent: the endpoint carries neither)`

export const endpointOf = (wire: Wire, baseUrl: string): string =>
  wire === 'ollama-native' ? `${baseUrl}/api/chat` : `${baseUrl}/chat/completions`

/** One OpenAI-style chat message, as the loop keeps them. */
export type ChatMessage = Readonly<Record<string, unknown>>

const asRecord = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

const parseArguments = (raw: unknown): unknown => {
  if (typeof raw !== 'string') return raw ?? {}
  try {
    return JSON.parse(raw.length === 0 ? '{}' : raw)
  } catch {
    // Sent back as written: the model sees its own malformed call.
    return raw
  }
}

/**
 * The loop's OpenAI-shaped history as Ollama's native endpoint reads it: call
 * arguments as objects, no call ids, and a tool result named by the tool it
 * answers (`tool_name`), found through the id the loop gave the call.
 */
export const toNativeMessages = (
  messages: ReadonlyArray<ChatMessage>
): ReadonlyArray<ChatMessage> => {
  const nameOfCall = new Map<string, string>()
  return messages.map((message) => {
    if (message['role'] === 'assistant' && Array.isArray(message['tool_calls'])) {
      const calls = message['tool_calls'].map(asRecord)
      for (const call of calls) {
        const fn = asRecord(call['function'])
        if (typeof call['id'] === 'string' && typeof fn['name'] === 'string')
          nameOfCall.set(call['id'], fn['name'])
      }
      return {
        role: 'assistant',
        content: typeof message['content'] === 'string' ? message['content'] : '',
        tool_calls: calls.map((call) => {
          const fn = asRecord(call['function'])
          return { function: { name: fn['name'], arguments: parseArguments(fn['arguments']) } }
        }),
      }
    }
    if (message['role'] === 'tool') {
      const id = message['tool_call_id']
      const name = typeof id === 'string' ? nameOfCall.get(id) : undefined
      return {
        role: 'tool',
        content: message['content'],
        ...(name === undefined ? {} : { tool_name: name }),
      }
    }
    return message
  })
}

/** The request body for one turn. */
export const requestBody = (input: {
  readonly wire: Wire
  readonly model: string
  readonly messages: ReadonlyArray<ChatMessage>
  readonly tools: ReadonlyArray<unknown>
  readonly settings: ModelSettings
}): string => {
  const sent = sentSettings(input.wire, input.settings)
  return input.wire === 'ollama-native'
    ? JSON.stringify({
        model: input.model,
        messages: toNativeMessages(input.messages),
        tools: input.tools,
        stream: false,
        think: sent.think,
        options: {
          num_ctx: sent.numCtx,
          ...(sent.temperature === undefined ? {} : { temperature: sent.temperature }),
          ...(sent.answerLimit === undefined ? {} : { num_predict: sent.answerLimit }),
        },
      })
    : JSON.stringify({
        model: input.model,
        messages: input.messages,
        tools: input.tools,
        ...(sent.temperature === undefined ? {} : { temperature: sent.temperature }),
        ...(sent.answerLimit === undefined ? {} : { max_tokens: sent.answerLimit }),
      })
}

/**
 * The words of an assistant message's `content`: a plain string as it is, or
 * the text parts of a list, joined. Mistral's reasoning models answer with a
 * list (https://docs.mistral.ai/inference/conversations/reasoning):
 *
 *     [{ "type": "thinking", "thinking": [{ "type": "text", "text": "…" }] },
 *      { "type": "text", "text": "the answer" }]
 *
 * A `thinking` part is not the answer and is left out; so is a part of any
 * other type, or one with no text. No content (`null`) is no words.
 */
export const answerText = (content: unknown): string => {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map(asRecord)
    .map((part) =>
      part['type'] === 'text' && typeof part['text'] === 'string' ? part['text'] : ''
    )
    .join('')
}

export interface WireAnswer {
  /** The assistant message in the OpenAI shape the loop reads. */
  readonly message: Readonly<Record<string, unknown>>
  /** `undefined` when the answer stated no count (the loop estimates). */
  readonly promptTokens: number | undefined
  readonly completionTokens: number | undefined
  /** Set when the provider says the answer was cut at the answer limit. */
  readonly cut?: true
}

const cutWhen = (reason: unknown): { readonly cut?: true } =>
  reason === 'length' ? { cut: true } : {}

/**
 * An answer body, in the loop's shape; `undefined` when it carries no message.
 * A native call has no id (the wire defines none), so it gets `<idPrefix>_<n>`:
 * a missing id is the wire's design there, never the model's fault.
 */
export const readAnswer = (
  wire: Wire,
  parsed: Readonly<Record<string, unknown>>,
  idPrefix: string
): WireAnswer | undefined => {
  if (wire === 'openai') {
    const { choices } = parsed
    const choice = Array.isArray(choices) ? asRecord(choices[0]) : {}
    const message = asRecord(choice['message'])
    if (Object.keys(message).length === 0) return undefined
    const usage = asRecord(parsed['usage'])
    const prompt = usage['prompt_tokens']
    const completion = usage['completion_tokens']
    const stated = typeof prompt === 'number' && typeof completion === 'number'
    return {
      message,
      promptTokens: stated ? prompt : undefined,
      completionTokens: stated ? completion : undefined,
      ...cutWhen(choice['finish_reason']),
    }
  }
  const native = asRecord(parsed['message'])
  if (Object.keys(native).length === 0) return undefined
  const calls = Array.isArray(native['tool_calls']) ? native['tool_calls'].map(asRecord) : []
  const prompt = parsed['prompt_eval_count']
  const completion = parsed['eval_count']
  const stated = typeof prompt === 'number' && typeof completion === 'number'
  return {
    message: {
      role: 'assistant',
      content: typeof native['content'] === 'string' ? native['content'] : '',
      ...(calls.length === 0
        ? {}
        : {
            tool_calls: calls.map((call, index) => {
              const fn = asRecord(call['function'])
              const args = fn['arguments']
              return {
                id: `${idPrefix}_${String(index)}`,
                type: 'function',
                function: {
                  name: fn['name'],
                  arguments: typeof args === 'string' ? args : JSON.stringify(args ?? {}),
                },
              }
            }),
          }),
    },
    promptTokens: stated ? prompt : undefined,
    completionTokens: stated ? completion : undefined,
    ...cutWhen(parsed['done_reason']),
  }
}
