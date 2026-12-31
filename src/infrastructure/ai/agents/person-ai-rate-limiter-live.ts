/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer } from 'effect'
import { PersonAiRateLimiter } from '@/application/ports/services/person-ai-rate-limiter'
import {
  checkChatRateLimit,
  checkPersonAiRateLimit,
  checkUserChatRateLimit,
} from './chat-rate-limit'

/**
 * Live `PersonAiRateLimiter` over the process-local chat windows. Each check
 * decides and records in one synchronous step, so two requests never pass
 * through one place in a window.
 */
export const PersonAiRateLimiterLive = Layer.succeed(
  PersonAiRateLimiter,
  PersonAiRateLimiter.of({
    chargeUserChat: (userId) => Effect.sync(() => checkUserChatRateLimit(userId)),
    chargeAnonymousChat: Effect.sync(() => checkChatRateLimit('anonymous')),
    chargeSurface: (surface, principal) =>
      Effect.sync(() => checkPersonAiRateLimit(surface, principal)),
  })
)
