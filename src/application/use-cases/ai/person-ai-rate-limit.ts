/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  PersonAiRateLimiter,
  type PersonAiRateDecision,
  type PersonAiSurface,
} from '@/application/ports/services/person-ai-rate-limiter'

/**
 * Charge one chat message to the person asking: a signed-in user by her id,
 * anyone else to the shared anonymous window. An admitted message is counted;
 * a refused one is not, and carries its `retryAfter`.
 */
export const chargeChatMessage = (
  userId: string | undefined
): Effect.Effect<PersonAiRateDecision, never, PersonAiRateLimiter> =>
  Effect.flatMap(Effect.service(PersonAiRateLimiter), (limiter) =>
    userId === undefined ? limiter.chargeAnonymousChat : limiter.chargeUserChat(userId)
  ).pipe(
    Effect.withSpan('ai.rate-limit.chat', {
      attributes: { principal: userId === undefined ? 'anonymous' : 'user' },
    })
  )

/**
 * Charge one call of a person's other AI surface (a transcription, an
 * attachment, a knowledge search) to its own window: same limit as her chat.
 */
export const chargePersonAiCall = (
  surface: PersonAiSurface,
  principal: string
): Effect.Effect<PersonAiRateDecision, never, PersonAiRateLimiter> =>
  Effect.flatMap(Effect.service(PersonAiRateLimiter), (limiter) =>
    limiter.chargeSurface(surface, principal)
  ).pipe(Effect.withSpan('ai.rate-limit.surface', { attributes: { surface } }))
