/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, type Effect } from 'effect'

/** The AI surfaces outside the chat that charge a person's budget, one window each. */
export type PersonAiSurface = 'transcriptions' | 'attachments' | 'knowledge-search'

/** One person's AI rate-limit decision. */
export interface PersonAiRateDecision {
  /** True when the attempt is rate-limited and must be refused with a 429. */
  readonly limited: boolean
  /** Whole seconds until the oldest in-window attempt falls out (a refusal only). */
  readonly retryAfter: number
  /** What is left of the window after this attempt. */
  readonly remaining: number
  /** The window's limit, or `undefined` when limiting is off. */
  readonly limit: number | undefined
}

/**
 * Person AI Rate Limiter Port
 *
 * The windows a PERSON's AI spending is counted in: her chat messages, and,
 * each in a window of its own, her transcriptions, chat attachments and
 * knowledge searches. Every check records an admitted attempt and leaves a
 * refused one unrecorded. The limit and the window are the operator's
 * (`AI_CHAT_RATE_LIMIT`, `AI_CHAT_RATE_WINDOW`), read on every check. An
 * agent's own limits are `AgentGuard`'s.
 */
export class PersonAiRateLimiter extends Context.Service<
  PersonAiRateLimiter,
  {
    /**
     * Charge one chat message to a signed-in user. An unset
     * `AI_CHAT_RATE_LIMIT` caps a hosted provider at its default.
     */
    readonly chargeUserChat: (userId: string) => Effect.Effect<PersonAiRateDecision>
    /**
     * Charge one chat message to the shared anonymous window, limited only
     * when the operator set `AI_CHAT_RATE_LIMIT`.
     */
    readonly chargeAnonymousChat: Effect.Effect<PersonAiRateDecision>
    /**
     * Charge one call of another AI surface to a person: the user id, or an
     * anonymous caller's network key. Same limit and window as her chat.
     */
    readonly chargeSurface: (
      surface: PersonAiSurface,
      principal: string
    ) => Effect.Effect<PersonAiRateDecision>
  }
>()('PersonAiRateLimiter') {}
