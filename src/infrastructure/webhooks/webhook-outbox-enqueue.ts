/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  WebhookOutboxScope,
  type OutboxedWrite,
  type OutboxPlanner,
  type RecordedDeliveries,
} from '@/application/ports/services/record-webhook-dispatcher'
import { logDebug } from '@/infrastructure/logging/logger'

/** Run `write` with an outbox scope installed, and collect the ids its transactions recorded. */
export const enqueue = <A, E, R>(plan: OutboxPlanner, write: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const outer = yield* WebhookOutboxScope
    // A nested scope records into the outer one, which delivers once.
    if (outer.active) {
      // Its changes go to the outer buffer, and are carried back to this write's own
      // caller too: an update judges its automations and its AI fields on the row
      // its transaction read. Its deliveries are the outer scope's to make.
      const seen: { list: readonly RecordedDeliveries[] } = { list: [] }
      const value = yield* write.pipe(
        Effect.provideService(WebhookOutboxScope, {
          ...outer,
          recorded: (committed) => {
            seen.list = [...seen.list, committed]
            outer.recorded(committed)
          },
        })
      )
      yield* Effect.sync(() =>
        logDebug('[outbox] nested write scope: deliveries left to the outer')
      )
      const changes = seen.list.flatMap((committed) => committed.changes)
      const nested: OutboxedWrite<A> = { value, changes, deliveryIds: [] }
      return nested
    }
    // The scope's own buffer: the repositories hand it what they committed.
    const recorded: { list: readonly RecordedDeliveries[] } = { list: [] }
    const value = yield* write.pipe(
      Effect.provideService(WebhookOutboxScope, {
        active: true,
        plan,
        recorded: (committed) => {
          recorded.list = [...recorded.list, committed]
        },
      })
    )
    const outcome: OutboxedWrite<A> = {
      value,
      changes: recorded.list.flatMap((committed) => committed.changes),
      deliveryIds: recorded.list.flatMap((committed) => committed.deliveryIds),
    }
    return outcome
  })
