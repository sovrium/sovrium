/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { AiService } from '@/application/ports/services/ai-service'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { resolveAnswerCap } from '@/domain/models/app/agents/answer-cap-service'
import {
  classificationAnswerBudget,
  declaredPropertyCount,
  extractionAnswerBudget,
  structuredAnswerSampling,
} from '@/domain/models/app/structured-ai-answer'
import { categoryOfCutReply, cutAnswerError } from './ai-answer-cut'
import { aiErrorOutcome, classifyAiError } from './ai-error-envelope'
import { actionAttributes, numberProp, stringProp } from './shared'
import type { ActionHandler, ActionOutcome } from './shared'
import type { ChatInput, ChatMessage, ChatReply } from '@/application/ports/services/ai-service'

// ---------------------------------------------------------------------------
// Shared `ai:*` action plumbing
//
// `ai/generate` is the first of three AI action handlers (`ai/classify` and
// `ai/extract` follow the same pattern). The helpers below own the parts that
// every AI handler needs identically — message-list construction, per-action
// model/sampling overrides, and the `AiError` → failed-step mapping — so
// the later handlers compose them rather than copy-pasting the orchestration.
// Each handler keeps only its operator-specific bits: which user content it
// sends, and how it shapes `output` from the reply.
// ---------------------------------------------------------------------------

/**
 * Build the OpenAI-compatible message list for an `ai:*` step.
 *
 * The run loop already resolved `{{trigger.*}}` / `{{steps.*}}` / `$env.*`
 * in `props.prompt` and `props.systemPrompt` via `resolveTriggerInValue`, so
 * by the time a handler runs they are concrete strings. The system prompt
 * (when present and non-empty) is prepended so providers that distinguish it
 * (OpenAI, Anthropic) receive it in the canonical `system` role slot.
 *
 * `userContent` lets a handler override the user message body — `ai/classify`
 * and `ai/extract` augment `props.prompt` with the category list / extraction
 * schema before sending. When omitted the resolved `props.prompt` is used
 * verbatim (the `ai/generate` case).
 */
const buildMessages = (
  props: Readonly<Record<string, unknown>>,
  userContent?: string
): ReadonlyArray<ChatMessage> => {
  const systemPrompt = stringProp(props, 'systemPrompt')
  const userMessage: ChatMessage = {
    role: 'user',
    content: userContent ?? stringProp(props, 'prompt'),
  }
  return systemPrompt !== ''
    ? [{ role: 'system', content: systemPrompt }, userMessage]
    : [userMessage]
}

/**
 * A numeric prop that should only be forwarded when explicitly present.
 * `numberProp`'s NaN sentinel is dropped so a malformed value falls back to
 * the AiService env default rather than reaching the provider as `NaN`.
 */
const finiteProp = (props: Readonly<Record<string, unknown>>, key: string): number | undefined => {
  if (props[key] === undefined) return undefined
  const value = numberProp(props, key, Number.NaN)
  return Number.isFinite(value) ? value : undefined
}

/**
 * Per-action sampling overrides (`temperature`, `maxTokens`). Each key is
 * forwarded only when the prop is present and finite; otherwise the
 * AiService applies its `AI_TEMPERATURE` / `AI_MAX_TOKENS` env defaults.
 */
const optionalSampling = (
  props: Readonly<Record<string, unknown>>
): Pick<ChatInput, 'temperature' | 'maxTokens'> => {
  const temperature = finiteProp(props, 'temperature')
  const maxTokens = finiteProp(props, 'maxTokens')
  return {
    ...(temperature !== undefined ? { temperature } : {}),
    ...(maxTokens !== undefined ? { maxTokens } : {}),
  }
}

/**
 * Assemble a {@link ChatInput} from an `ai:*` action's resolved `props`:
 * the message list (system + user) and optional sampling overrides. No step
 * names a model: the `AiService` asks the operator's `AI_MODEL`, else its
 * provider's default. `userContent` is threaded to {@link buildMessages}.
 */
export const buildChatInput = (
  props: Readonly<Record<string, unknown>>,
  userContent?: string
): ChatInput => ({
  messages: buildMessages(props, userContent),
  ...optionalSampling(props),
})

/**
 * Run an `AiService.chat` call and reduce the result to either the reply
 * (on success) or the failed {@link ActionOutcome} of its classified
 * {@link AiErrorEnvelope}. Provider failures and the "AI not configured" case
 * (`AiProviderError` / `AiConfigError`) both fail the step.
 *
 * The success branch returns the raw {@link ChatReply}; the caller decides
 * how to shape `output` (`ai/generate` → `{ text }`, `ai/classify` →
 * `{ category }`, `ai/extract` → the parsed object's own fields at the TOP
 * level, etc.).
 *
 * `ai/extract` is spelled out because a `{ data }` wrapper is easy to assume.
 * There is none: the handler spreads the parsed object straight into
 * `output`, and every config reading `{{steps.X.<field>}}` depends on that.
 *
 * `instanceLimit` is the answer limit the instance sets, for the words of an
 * answer that was cut.
 */
export const runAiChat = (
  input: ChatInput
): Effect.Effect<
  { readonly ok: true; readonly reply: ChatReply; readonly instanceLimit: number } | ActionOutcome,
  never,
  AiService
> =>
  Effect.gen(function* () {
    const ai = yield* AiService
    const result = yield* Effect.result(ai.chat(input))
    return result._tag === 'Failure'
      ? aiErrorOutcome(classifyAiError(result.failure))
      : {
          ok: true as const,
          reply: result.success,
          instanceLimit: resolveAnswerCap(undefined, ai.callBounds?.().maxTokens),
        }
  }).pipe(Effect.withSpan('automations.run-ai-chat'))

// ---------------------------------------------------------------------------
// `ai/generate`
// ---------------------------------------------------------------------------

/**
 * `ai/generate` handler — sends a templated prompt to the configured LLM
 * provider (via the `AiService` port, which reads `AI_PROVIDER` / `AI_BASE_URL`
 * / `AI_API_KEY` / `AI_MODEL` from env) and surfaces the generated text as
 * `output: { text }`. A text shortened by its limit is a success, since that is
 * what a small `maxTokens` asks for; one cut before its first word is a failure.
 */
export const handleAiGenerate: ActionHandler = (action, _app, _automation) =>
  Effect.gen(function* () {
    const props = (action['props'] as Record<string, unknown> | undefined) ?? {}
    if (stringProp(props, 'prompt') === '') {
      return { status: 'failure', error: 'ai.generate requires a prompt' } as const
    }

    const chatInput = buildChatInput(props)
    const outcome = yield* runAiChat(chatInput)
    if (!('ok' in outcome)) return outcome

    const text = outcome.reply.content
    const cut =
      text.trim() === ''
        ? cutAnswerError('generate', outcome.reply, {
            step: chatInput.maxTokens,
            instance: outcome.instanceLimit,
          })
        : undefined
    return cut === undefined
      ? ({ status: 'success', output: { text } } as const)
      : aiErrorOutcome(cut)
  }).pipe(
    Effect.withSpan('automations.handle-ai-generate', { attributes: actionAttributes(action) })
  )

// ---------------------------------------------------------------------------
// `ai/classify`
// ---------------------------------------------------------------------------

/**
 * Read `props.categories` as a non-empty list of trimmed strings. Anything
 * that is not an array, or an array with no usable entries, yields `[]` so
 * the handler can presence-guard before sending a malformed prompt.
 */
const classifyCategories = (props: Readonly<Record<string, unknown>>): ReadonlyArray<string> => {
  const raw = props['categories']
  if (!Array.isArray(raw)) return []
  return raw.map((c) => String(c).trim()).filter((c) => c !== '')
}

/**
 * Build the user message body for an `ai:classify` step: the optional
 * `props.prompt` instruction (when present), the resolved `input` text, and
 * the category list — phrased so the provider returns exactly one label.
 * The run loop has already substituted `{{trigger.*}}` / `{{steps.*}}` /
 * `$env.*` in `props.input`, so `input` is a concrete string here.
 */
const classifyUserContent = (
  props: Readonly<Record<string, unknown>>,
  input: string,
  categories: ReadonlyArray<string>
): string => {
  const instruction = stringProp(props, 'prompt')
  const lines = [
    ...(instruction !== '' ? [instruction] : []),
    `Input: ${input}`,
    `Categories: ${categories.join(', ')}`,
    'Respond with exactly one of the categories listed above and nothing else.',
  ]
  return lines.join('\n\n')
}

/**
 * `ai/classify` handler — categorises `props.input` into one of
 * `props.categories` using the configured LLM provider (via `AiService`),
 * surfacing the chosen label as `output: { category }`.
 *
 * The provider request carries the full category list + the interpolated
 * input so the model is constrained to the allowed set; the reply is then
 * matched (case-insensitively) back to one of the configured categories. A
 * reply that names none of them is reported as a graceful failure rather
 * than passed through as an out-of-set value. A reply cut at its limit answers
 * only when it opens with a whole category.
 */
export const handleAiClassify: ActionHandler = (action, _app, _automation) =>
  Effect.gen(function* () {
    const props = (action['props'] as Record<string, unknown> | undefined) ?? {}
    const input = stringProp(props, 'input')
    const categories = classifyCategories(props)
    if (input === '' || categories.length === 0) {
      return {
        status: 'failure',
        error: 'ai.classify requires an input and a non-empty categories list',
      } as const
    }

    // A classification is structured: temperature 0 and a one-label budget,
    // whatever the step or the instance declares.
    const outcome = yield* runAiChat({
      ...buildChatInput(props, classifyUserContent(props, input, categories)),
      ...structuredAnswerSampling(classificationAnswerBudget()),
    })
    if (!('ok' in outcome)) return outcome

    const cut = cutAnswerError('classify', outcome.reply, { instance: outcome.instanceLimit })
    if (cut !== undefined) {
      const category = categoryOfCutReply(outcome.reply.content, categories)
      return category === undefined
        ? aiErrorOutcome(cut)
        : ({ status: 'success', output: { category } } as const)
    }

    const reply = outcome.reply.content.trim()
    const lowered = reply.toLowerCase()
    const matched =
      categories.find((c) => c.toLowerCase() === lowered) ??
      categories.find((c) => lowered.includes(c.toLowerCase()))
    if (matched === undefined) {
      return {
        status: 'failure',
        error: `ai.classify: response did not match any category (got "${reply}", expected one of ${categories.join(', ')})`,
      } as const
    }

    return { status: 'success', output: { category: matched } } as const
  }).pipe(
    Effect.withSpan('automations.handle-ai-classify', { attributes: actionAttributes(action) })
  )

// ---------------------------------------------------------------------------
// `ai/extract`
// ---------------------------------------------------------------------------

/**
 * The name `ai:extract` gives its JSON Schema constraint. Providers with strict
 * structured output (Mistral, OpenAI strict mode) refuse a `json_schema`
 * without one, and the value itself carries no meaning for them beyond being a
 * stable identifier — so it is a constant rather than derived from the step,
 * which keeps it within their `^[a-zA-Z0-9_-]{1,64}$` rule for every automation.
 */
const EXTRACT_SCHEMA_NAME = 'extract'

/**
 * Read `props.schema` as a non-empty JSON Schema object. A missing schema, a
 * non-object value, or an object with no keys yields `undefined` so the
 * handler can presence-guard before sending a malformed extraction request.
 */
const extractSchema = (
  props: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> | undefined => {
  const raw = props['schema']
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const obj = raw as Record<string, unknown>
  return Object.keys(obj).length > 0 ? obj : undefined
}

/**
 * Build the user message body for an `ai:extract` step: the optional
 * `props.prompt` instruction, the resolved `input` text, and the stringified
 * target schema — phrased so the provider replies with only the JSON object.
 * The run loop has already substituted `{{trigger.*}}` / `{{steps.*}}` /
 * `$env.*` in `props.input`, so `input` is a concrete string here.
 */
const extractUserContent = (
  props: Readonly<Record<string, unknown>>,
  input: string,
  schema: Readonly<Record<string, unknown>>
): string => {
  const instruction = stringProp(props, 'prompt')
  const lines = [
    ...(instruction !== '' ? [instruction] : []),
    `Input: ${input}`,
    `Return a JSON object matching this schema: ${JSON.stringify(schema)}`,
    'Respond with only the JSON object and nothing else.',
  ]
  return lines.join('\n\n')
}

/**
 * Strip an optional Markdown code fence (```json … ``` or ``` … ```) that
 * some providers wrap structured replies in, then `JSON.parse` what remains.
 * Returns the parsed value, or `undefined` if the text is not valid JSON.
 */
const parseJsonReply = (text: string): unknown => {
  const trimmed = text.trim()
  const fenced = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/```$/, '')
  return parseJsonText(fenced.trim())
}

/**
 * `ai/extract` handler — sends `props.input` + a JSON Schema (`props.schema`)
 * to the configured LLM provider (via `AiService`, which forwards the schema
 * as the OpenAI `response_format` structured-output constraint where the
 * provider takes it) and surfaces
 * the parsed JSON object as the step `output`.
 *
 * A reply that isn't valid JSON fails the step with a retryable
 * `parse_error` rather than being passed through; one cut at its limit names
 * the limit instead.
 */
export const handleAiExtract: ActionHandler = (action, _app, _automation) =>
  Effect.gen(function* () {
    const props = (action['props'] as Record<string, unknown> | undefined) ?? {}
    const input = stringProp(props, 'input')
    const schema = extractSchema(props)
    if (input === '' || schema === undefined) {
      return {
        status: 'failure',
        error: 'ai.extract requires an input and a target schema',
      } as const
    }

    // An extraction is structured: temperature 0 and a budget sized by the
    // properties the schema declares, whatever the step or the instance declares.
    const chatInput = {
      ...buildChatInput(props, extractUserContent(props, input, schema)),
      ...structuredAnswerSampling(extractionAnswerBudget(declaredPropertyCount(schema))),
      responseFormat: {
        type: 'json_schema',
        json_schema: { name: EXTRACT_SCHEMA_NAME, schema },
      },
    }
    const outcome = yield* runAiChat(chatInput)
    if (!('ok' in outcome)) return outcome

    const parsed = parseJsonReply(outcome.reply.content)
    if (parsed === undefined || typeof parsed !== 'object' || parsed === null) {
      const cut = cutAnswerError('extract', outcome.reply, { instance: outcome.instanceLimit })
      if (cut !== undefined) return aiErrorOutcome(cut)
      // Malformed-JSON reply: a `parse_error` failure, with no half-extracted
      // field. Retryable: a model asked again may well answer valid JSON.
      return aiErrorOutcome({
        code: 'parse_error',
        message: `ai.extract: response was not a valid JSON object (got "${outcome.reply.content.trim().slice(0, 200)}")`,
        retryable: true,
      })
    }

    return { status: 'success', output: parsed as Record<string, unknown> } as const
  }).pipe(
    Effect.withSpan('automations.handle-ai-extract', { attributes: actionAttributes(action) })
  )
