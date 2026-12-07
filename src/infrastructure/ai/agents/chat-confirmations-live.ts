/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer, Option } from 'effect'
import {
  ChatConfirmations,
  type StoredConfirmation,
} from '@/application/ports/services/chat-confirmations'
import { createConfirmationStore } from './chat-confirmation-store'

/**
 * The pending chat confirmations of this process, keyed by the issued token.
 * Past 1000 entries the oldest token is evicted.
 */
const processChatConfirmations = createConfirmationStore<StoredConfirmation>({
  maxEntries: 1000,
})

/**
 * {@link ChatConfirmations} over {@link processChatConfirmations}: every
 * runtime the process builds is handed the same store, so a token issued on
 * one request is redeemable on the next.
 */
export const ChatConfirmationsLive = Layer.succeed(
  ChatConfirmations,
  ChatConfirmations.of({
    put: (token, entry, ttlMs) =>
      Effect.sync(() => processChatConfirmations.put(token, entry, ttlMs)),
    take: (token, presenterUserId, ttlMs) =>
      Effect.sync(() =>
        Option.fromUndefinedOr(processChatConfirmations.take(token, presenterUserId, ttlMs))
      ),
  })
)
