/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The OpenAI-compatible provider, through `@effect/ai-openai-compat`
 * (ADR-046 D1).
 *
 * Every configured cloud provider — OpenAI, Mistral, Anthropic through its
 * compatible endpoint, any self-hosted server — is reached here, at
 * `${AI_BASE_URL}/chat/completions`, over the bounded `HttpClient` of D5.
 *
 * The request is `model`, `messages`, `temperature`, the answer limit, `tools`
 * when the call advertises any, and a structured-output constraint as
 * `response_format`, VERBATIM. Three of these follow the provider. A
 * `temperature` is sent only to a model that accepts one
 * ({@link acceptsTemperature}): recent Claude and Mistral 5 models do not.
 * `anthropic` is never sent a `response_format`, which it takes only in a
 * strict form most schemas are refused in (the prompt carries the schema). The
 * answer limit ({@link answerLimitOf}) is `max_completion_tokens` on `openai`,
 * whose current models refuse `max_tokens`, and `max_tokens` everywhere else,
 * the name compatible servers read. The constraint
 * rides as a custom request property rather than through `generateObject`:
 * its schema is the caller's JSON Schema (an `ai:extract` field list), not an
 * Effect Schema, and the provider package forwards an unknown config key to
 * the wire unchanged. Two differences remain on the wire: each tool carries
 * `strict: false` (the package states strictness explicitly; `false` is what
 * an absent field meant), and a streamed request asks for usage
 * (`stream_options.include_usage`).
 */

import { OpenAiClient, OpenAiLanguageModel } from '@effect/ai-openai-compat'
import { Effect, Layer, Redacted, Stream } from 'effect'
import { HttpClient, HttpClientResponse } from 'effect/http'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import {
  HOSTED_STRUCTURED_ANSWER_CAP,
  resolveAnswerCap,
} from '@/domain/models/app/agents/answer-cap-service'
import { boundedHttpClientLayer } from '@/infrastructure/egress/bounded-http-client'
import type { ProviderCallFor } from './language-model-chat'
import type { ChatInput } from '@/application/ports/services/ai-service'
import type { SupportedAiProvider } from '@/domain/models/process-env/ai/ai-providers'
import type * as LanguageModel from 'effect/ai/LanguageModel'

/** A resolved OpenAI-compatible endpoint. */
export interface OpenAiCompatConnection {
  readonly baseUrl: string
  readonly apiKey: string
  readonly defaultModel: string
  /** Whether the endpoint is on this computer: then it is reached directly, never through a proxy. */
  readonly direct?: boolean
}

/** The `text` parts of a list, joined in order; every other part adds nothing. */
const textOfParts = (parts: readonly unknown[]): string =>
  parts
    .map((part) =>
      isRecord(part) && part['type'] === 'text' && typeof part['text'] === 'string'
        ? part['text']
        : ''
    )
    .join('')

/** The `thinking` parts of a list, joined in order: each holds a list of text parts. */
const thinkingOfParts = (parts: readonly unknown[]): string =>
  parts
    .map((part) =>
      isRecord(part) && part['type'] === 'thinking' && Array.isArray(part['thinking'])
        ? textOfParts(part['thinking'])
        : ''
    )
    .join('')

/** A message, or a streamed piece of one, in the form the provider package decodes. */
const readableMessage = (message: Readonly<Record<string, unknown>>): unknown => {
  const { tool_calls: calls, ...others } = message
  const kept = calls === null ? others : message
  const { content } = message
  if (!Array.isArray(content)) return kept
  const thinking = thinkingOfParts(content)
  return {
    ...kept,
    content: textOfParts(content),
    ...(thinking !== '' && { reasoning_content: thinking }),
  }
}

/**
 * A reply's usage with every token the provider bills in one of its two parts.
 * Gemini counts the thinking of a reply in `total_tokens` alone: what the total
 * holds beyond the two parts is output. It only ever raises a count.
 */
const wholeUsage = (usage: Readonly<Record<string, unknown>>): unknown => {
  const { prompt_tokens: input, completion_tokens: output, total_tokens: total } = usage
  if (typeof input !== 'number' || typeof total !== 'number') return usage
  const counted = typeof output === 'number' ? output : 0
  return total > input + counted ? { ...usage, completion_tokens: total - input } : usage
}

/**
 * A chat reply, whole or one streamed event of it, in the form the provider
 * package decodes; anything else is returned as it came.
 *
 * Its usage is made whole ({@link wholeUsage}). Two shapes differ from it.
 * Mistral sends `"tool_calls": null` on every plain answer where OpenAI omits
 * the key: the null is dropped. A model that thinks
 * may send `content` as a list of parts where the package takes a string: the
 * `text` parts become the content, and the `thinking` parts the
 * `reasoning_content` field in which other servers send the same thing. The
 * shape decides, not the provider.
 */
export const readableReply = (payload: unknown): unknown => {
  if (!isRecord(payload) || !Array.isArray(payload['choices'])) return payload
  const { usage } = payload
  return {
    ...payload,
    ...(isRecord(usage) && { usage: wholeUsage(usage) }),
    choices: payload['choices'].map((choice: unknown) => {
      if (!isRecord(choice)) return choice
      const { message, delta } = choice
      return {
        ...choice,
        ...(isRecord(message) && { message: readableMessage(message) }),
        ...(isRecord(delta) && { delta: readableMessage(delta) }),
      }
    }),
  }
}

/** Only a line that may hold a list of parts, or a usage, is parsed: any other costs one search. */
const REREAD_LINE = /"content"\s*:\s*\[|"usage"\s*:\s*\{/

const readableEventLine = (line: string): string => {
  if (!line.startsWith('data:') || !REREAD_LINE.test(line)) return line
  const payload = parseJsonText(line.slice('data:'.length))
  return payload === undefined ? line : `data: ${JSON.stringify(readableReply(payload))}`
}

/**
 * The bytes of a streamed reply, each event in the form {@link readableReply}
 * gives. A line is read once it is whole, however the network cut it.
 */
export const readableEvents = <E>(bytes: Stream.Stream<Uint8Array, E>) =>
  bytes.pipe(
    Stream.decodeText,
    Stream.splitLines,
    Stream.map((line) => `${readableEventLine(line)}\n`),
    Stream.encodeText
  )

/** Give the provider package every reply, buffered or streamed, through {@link readableReply}. */
const readReplies = (client: HttpClient.HttpClient): HttpClient.HttpClient =>
  HttpClient.transformResponse(client, (effect) =>
    Effect.flatMap(effect, (response) => {
      const type = response.headers['content-type'] ?? ''
      const rebuilt = (body: BodyInit, contentType: string) =>
        HttpClientResponse.fromWeb(
          response.request,
          new Response(body, {
            status: response.status,
            headers: { 'content-type': contentType },
          })
        )
      if (type.includes('text/event-stream')) {
        return Effect.succeed(
          rebuilt(Stream.toReadableStream(readableEvents(response.stream)), type)
        )
      }
      if (!type.includes('application/json')) return Effect.succeed(response)
      return Effect.map(response.json, (payload) =>
        rebuilt(JSON.stringify(readableReply(payload)), 'application/json')
      )
    })
  )

/** The `LanguageModel` for one endpoint, over the bounded client. */
export const openAiCompatLanguageModelLayer = (
  conn: OpenAiCompatConnection
): Layer.Layer<LanguageModel.LanguageModel> =>
  OpenAiLanguageModel.layer({ model: conn.defaultModel }).pipe(
    Layer.provide(
      OpenAiClient.layer({
        apiUrl: conn.baseUrl,
        apiKey: Redacted.make(conn.apiKey),
        transformClient: readReplies,
      })
    ),
    // A provider is an outside party: no trace header leaves with its requests.
    Layer.provide(
      boundedHttpClientLayer({
        traceContext: false,
        ...(conn.direct === true ? { proxy: false } : {}),
      })
    )
  )

/** Sampling defaults the adapter applies when a call names none. */
export interface SamplingDefaults {
  readonly temperature: number
  /** The instance's `AI_MAX_TOKENS`, when set; the answer cap resolver supplies the rest. */
  readonly maxTokens: number | undefined
}

/** Claude 4.6 and earlier, with or without a release date: every later Claude refuses a temperature. */
const CLAUDE_WITH_TEMPERATURE = /^claude-(3-.+|(opus|sonnet|haiku)-4(-[0-6])?(-\d{8})?)$/

/** The Mistral 5 models, which refuse any temperature but their own. */
const MISTRAL_WITHOUT_TEMPERATURE = /^mistral-5(-|$)/

/**
 * Whether `model` may be sent a `temperature`, whoever set it. On `anthropic`
 * the models that take one are named, never the ones that refuse it, so a model
 * released later is asked without one rather than refused. On `mistral`, which
 * serves many models that nearly all take one, the generation that refuses it
 * is named instead.
 */
const acceptsTemperature = (provider: SupportedAiProvider, model: string): boolean => {
  if (provider === 'anthropic') return CLAUDE_WITH_TEMPERATURE.test(model)
  return provider !== 'mistral' || !MISTRAL_WITHOUT_TEMPERATURE.test(model)
}

/**
 * The answer limit one call is sent with. A provider's limit covers the
 * thinking a model does before its first word, so a structured question, whose
 * own budget is the size of its answer alone, gets the instance's limit when
 * that is larger. With no `AI_MAX_TOKENS`, that is
 * {@link HOSTED_STRUCTURED_ANSWER_CAP} on a hosted provider, and the ordinary
 * default on `openai-compatible`: nothing says how long an answer the model
 * behind such a server can write, and it may refuse a request that asks for
 * more. A limit is a ceiling: a short answer costs no more under it.
 */
export const answerLimitOf = (
  provider: SupportedAiProvider,
  defaults: Pick<SamplingDefaults, 'maxTokens'>,
  input: Pick<ChatInput, 'maxTokens' | 'structured'>
): number => {
  const own = resolveAnswerCap(input.maxTokens, defaults.maxTokens)
  if (input.structured !== true) return own
  const unset = provider === 'openai-compatible' ? undefined : HOSTED_STRUCTURED_ANSWER_CAP
  return Math.max(own, resolveAnswerCap(defaults.maxTokens, unset))
}

/**
 * One call's settings as the provider package takes them. The package writes
 * `max_output_tokens` to the wire as `max_tokens`, and a key it does not know,
 * such as `max_completion_tokens`, unchanged.
 */
export const openAiCompatSettings = (
  provider: SupportedAiProvider,
  defaults: SamplingDefaults,
  input: Pick<ChatInput, 'temperature' | 'maxTokens' | 'structured' | 'responseFormat'>,
  model: string
) => {
  const answerLimit = answerLimitOf(provider, defaults, input)
  return {
    model,
    ...(acceptsTemperature(provider, model) && {
      temperature: input.temperature ?? defaults.temperature,
    }),
    ...(provider === 'openai'
      ? { max_completion_tokens: answerLimit }
      : { max_output_tokens: answerLimit }),
    strictJsonSchema: false,
    ...(provider !== 'anthropic' &&
      input.responseFormat !== undefined && { response_format: input.responseFormat }),
  }
}

/**
 * Scope one call's settings onto the provider: the per-call model, sampling and
 * output budget, the structured-output constraint, and non-strict tools.
 */
export const openAiCompatCall =
  (provider: SupportedAiProvider, defaults: SamplingDefaults): ProviderCallFor =>
  (input, model) => {
    const overrides = openAiCompatSettings(provider, defaults, input, model)
    return {
      answerLimit: answerLimitOf(provider, defaults, input),
      effect: (self) => OpenAiLanguageModel.withConfigOverride(self, overrides),
      stream: (self) => Stream.provideService(self, OpenAiLanguageModel.Config, overrides),
    }
  }
