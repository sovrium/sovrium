/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a builder request's first model call carries, besides the person's new
 * words: the system prompt, the window's earlier exchanges (each earlier
 * message of the person and the builder's last words for it, a question it
 * asked included, with each change card as one line), and what the app holds
 * (a digest the engine computes, so the model never guesses whether people
 * sign in or what is tracked).
 *
 * The system message holds the instructions alone. The digest opens the
 * person's new message, introduced as data, and their words follow in that
 * same message, with nothing between: a small model read a digest sent as a
 * message of its own as the thing to answer, and a name of the app quoted in
 * the person's turn carries no more weight than the person's own words, for
 * every model, the ones on the person's own key included. Its names come from
 * the app's file, so the digest gives each one quoted, on one line. A change
 * card names parts of the app too, so each card is kept on its one line.
 *
 * The earlier exchanges hold at most {@link EARLIER_MAX_BYTES}, oldest dropped
 * first. Tool results of earlier requests are not repeated. Everything here is
 * already redacted, as everything sent to the model is.
 */

import { appDigestOf, flattenedText } from '@/domain/models/app/edit-operation-app-digest-service'
import { systemPrompt } from './assist-prompt'
import type { BuilderLocale } from './assist-provider'
import type { ChatMessage } from '@/application/ports/services/ai-service'

/** The most bytes the earlier exchanges of a window hold in a request. */
export const EARLIER_MAX_BYTES = 4096

/** One earlier request of the window, as the model is reminded of it. */
export interface Exchange {
  /** The person's words, redacted. */
  readonly person: string
  /** The builder's last words for it, redacted; none when it said nothing. */
  readonly said: string | undefined
  /** Each change card it made, one line each. */
  readonly cards: readonly string[]
}

const encoder = new TextEncoder()

const bytesOf = (text: string): number => encoder.encode(text).length

/** `text` cut to `max` bytes on a character. */
const cut = (text: string, max: number): string =>
  bytesOf(text) <= max
    ? text
    : `${new TextDecoder().decode(encoder.encode(text).slice(0, max - 3)).replace(/\uFFFD$/, '')}…`

/** The builder's side of one exchange. */
const answerOf = (exchange: Exchange): string =>
  [exchange.said ?? '', ...exchange.cards.map((card) => `Change made: ${flattenedText(card)}`)]
    .filter((line) => line.length > 0)
    .join('\n')

/** The two messages of one exchange, each cut to half of the budget. */
const messagesOf = (exchange: Exchange): readonly ChatMessage[] => {
  const half = EARLIER_MAX_BYTES / 2
  const answer = answerOf(exchange)
  return [
    { role: 'user', content: cut(exchange.person, half) },
    ...(answer.length === 0 ? [] : [{ role: 'assistant' as const, content: cut(answer, half) }]),
  ]
}

/** The earlier exchanges that fit the budget, newest kept, in their order. */
export const earlierMessages = (exchanges: readonly Exchange[]): readonly ChatMessage[] =>
  exchanges
    .toReversed()
    .reduce<{ readonly kept: readonly (readonly ChatMessage[])[]; readonly bytes: number }>(
      (state, exchange) => {
        const messages = messagesOf(exchange)
        const bytes = messages.reduce(
          (sum, message) =>
            sum + (typeof message.content === 'string' ? bytesOf(message.content) : 0),
          0
        )
        return state.bytes + bytes > EARLIER_MAX_BYTES
          ? { kept: state.kept, bytes: EARLIER_MAX_BYTES }
          : { kept: [messages, ...state.kept], bytes: state.bytes + bytes }
      },
      { kept: [], bytes: 0 }
    )
    .kept.flat()

/**
 * The messages a request starts with: the system prompt followed by the app's
 * digest (when the app could be read), the earlier exchanges, then the
 * person's new message, exactly their words.
 */
export const openingMessages = (input: {
  readonly locale: BuilderLocale
  readonly app: unknown
  readonly earlier: readonly Exchange[]
  readonly text: string
}): readonly ChatMessage[] => [
  {
    role: 'system',
    content:
      input.app === undefined
        ? systemPrompt(input.locale)
        : `${systemPrompt(input.locale)}\n\n${appDigestOf(input.app)}`,
  },
  ...earlierMessages(input.earlier),
  { role: 'user', content: input.text },
]
