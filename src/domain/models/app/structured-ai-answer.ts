/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a STRUCTURED AI answer is asked: a classification, a tag list, a
 * sentiment reading, an extraction or a translation. Read by the AI fields of
 * `tables` and by the `ai/classify` and `ai/extract` automation steps.
 *
 * A structured answer is always asked with temperature 0, so the same input
 * gets the same answer, whatever `AI_TEMPERATURE` or the config says. A model
 * that refuses a temperature is asked without one. Its budget is the size of the answer alone, from the shape it asks for, never
 * more than {@link STRUCTURED_ANSWER_MAX_TOKENS}.
 *
 * That budget is the least room the answer gets, not always the limit sent. On
 * a hosted provider the limit also covers the thinking a model does before its
 * first word, so the question is marked `structured` and is sent the larger of
 * its budget and the instance's own limit: `AI_MAX_TOKENS`, or, when unset,
 * `HOSTED_STRUCTURED_ANSWER_CAP` (`agents/answer-cap-service`), and the
 * ordinary default on an `openai-compatible` server. A higher ceiling changes no
 * answer, only whether there is one. A local model on
 * Ollama keeps the budget as it is: it also bounds how long a small machine
 * can ramble.
 *
 * Free-form answers (generate, summary, agents) are not structured and keep
 * their own sampling.
 *
 * Pure functions only.
 */

/** The temperature every structured answer is asked with. */
export const STRUCTURED_ANSWER_TEMPERATURE = 0

/** The ceiling of every structured answer budget, in tokens. */
export const STRUCTURED_ANSWER_MAX_TOKENS = 4096

/** One label chosen from a list (`ai/classify`, the `ai-categorize` field). */
export const CLASSIFICATION_ANSWER_TOKENS = 64

/** The fixed part of an `ai-tag` answer budget. */
export const TAG_ANSWER_BASE_TOKENS = 32

/** What each declared tag adds to an `ai-tag` answer budget. */
export const TAG_ANSWER_TOKENS_PER_TAG = 16

/** A label, a score and a short reason (the `ai-sentiment` field). */
export const SENTIMENT_ANSWER_TOKENS = 128

/** The fixed part of an extraction answer budget (`ai/extract`, the `ai-extract` field). */
export const EXTRACTION_ANSWER_BASE_TOKENS = 128

/** What each declared property adds to an extraction answer budget. */
export const EXTRACTION_ANSWER_TOKENS_PER_PROPERTY = 64

/** The smallest `ai-translate` answer budget, for a short source. */
export const TRANSLATION_ANSWER_MIN_TOKENS = 64

/** What each source character adds to an `ai-translate` answer budget. */
export const TRANSLATION_ANSWER_TOKENS_PER_CHARACTER = 2

/** The sampling a structured answer is asked with. */
export interface StructuredAnswerSampling {
  readonly temperature: number
  /** The size of the answer alone, in tokens. */
  readonly maxTokens: number
  readonly structured: true
}

const capped = (tokens: number): number => Math.min(tokens, STRUCTURED_ANSWER_MAX_TOKENS)

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The number of properties a JSON Schema declares: the keys of its top-level
 * `properties`, or, for an array schema, of `items.properties`. 0 when none.
 */
export const declaredPropertyCount = (schema: unknown): number => {
  if (!isRecord(schema)) return 0
  const properties = isRecord(schema['properties'])
    ? schema['properties']
    : isRecord(schema['items']) && isRecord(schema['items']['properties'])
      ? schema['items']['properties']
      : undefined
  return properties === undefined ? 0 : Object.keys(properties).length
}

/** The budget of a one-label classification. */
export const classificationAnswerBudget = (): number => capped(CLASSIFICATION_ANSWER_TOKENS)

/** The budget of a tag list drawn from `tagCount` declared tags. */
export const tagAnswerBudget = (tagCount: number): number =>
  capped(TAG_ANSWER_BASE_TOKENS + TAG_ANSWER_TOKENS_PER_TAG * Math.max(0, tagCount))

/** The budget of a sentiment reading. */
export const sentimentAnswerBudget = (): number => capped(SENTIMENT_ANSWER_TOKENS)

/** The budget of an extraction of `propertyCount` declared properties. */
export const extractionAnswerBudget = (propertyCount: number): number =>
  capped(
    EXTRACTION_ANSWER_BASE_TOKENS +
      EXTRACTION_ANSWER_TOKENS_PER_PROPERTY * Math.max(0, propertyCount)
  )

/** The budget of a translation of `source`: twice its length, at least the minimum. */
export const translationAnswerBudget = (source: string): number =>
  capped(
    Math.max(TRANSLATION_ANSWER_MIN_TOKENS, TRANSLATION_ANSWER_TOKENS_PER_CHARACTER * source.length)
  )

/** The sampling of a structured answer with the given budget. */
export const structuredAnswerSampling = (maxTokens: number): StructuredAnswerSampling => ({
  temperature: STRUCTURED_ANSWER_TEMPERATURE,
  maxTokens,
  structured: true,
})
