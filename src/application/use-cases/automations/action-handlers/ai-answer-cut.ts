/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An `ai:*` answer cut at its limit before it could be used.
 *
 * A model that thinks first spends its answer limit on the thinking too, so it
 * can reach the limit with nothing written, or with half an object. That is not
 * a wrong answer: the step fails naming the limit and the setting that raises
 * it. It is not retried, since the same question meets the same limit.
 */

import type { AiErrorEnvelope } from './ai-error-envelope'
import type { ChatReply } from '@/application/ports/services/ai-service'

/** What set the limit an answer was cut at. */
export interface AnswerLimits {
  /** The step's own `maxTokens`, when it declares one and it is what was sent. */
  readonly step?: number
  /** The instance's limit: `AI_MAX_TOKENS`, or its default. */
  readonly instance: number
}

/**
 * What the reader does about it. A limit under the instance's own that no step
 * declared is the fixed budget of a structured question on Ollama, which no
 * setting raises.
 */
const remedy = (limit: number, limits: AnswerLimits): string => {
  if (limits.step !== undefined) return "Raise the step's maxTokens."
  return limit < limits.instance
    ? 'No setting raises this limit on Ollama: use a model that answers without thinking first.'
    : 'Raise AI_MAX_TOKENS.'
}

/** The failure of an answer cut at its limit; `undefined` when the reply was not cut. */
export const cutAnswerError = (
  operator: string,
  reply: Pick<ChatReply, 'cutAtTokens'>,
  limits: AnswerLimits
): AiErrorEnvelope | undefined =>
  reply.cutAtTokens === undefined
    ? undefined
    : {
        code: 'answer_limit_reached',
        message:
          `ai.${operator}: the answer was cut at its limit of ${String(reply.cutAtTokens)} tokens, ` +
          `thinking included, before it could be used. ${remedy(reply.cutAtTokens, limits)}`,
        retryable: false,
      }

/** The labels a reply opens with, each whole: followed by nothing, or by something else than a word. */
const opensWith = (reply: string, label: string): boolean =>
  reply.startsWith(label) && !/^[\p{L}\p{N}_-]/u.test(reply.slice(label.length))

/**
 * The category a cut classification still gives: the longest one the reply
 * opens with, unless the reply may be the beginning of a longer one. Any other
 * cut reply is unfinished: a label met while a model reasons is not its answer.
 */
export const categoryOfCutReply = (
  reply: string,
  categories: ReadonlyArray<string>
): string | undefined => {
  const lowered = reply.trim().toLowerCase()
  const known = categories.map((label) => ({ label, text: label.toLowerCase() }))
  if (known.some(({ text }) => text.length > lowered.length && text.startsWith(lowered))) {
    return undefined
  }
  return known
    .filter(({ text }) => opensWith(lowered, text))
    .toSorted((a, b) => b.text.length - a.text.length)[0]?.label
}
