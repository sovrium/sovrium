/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import {
  RecordWebhookDispatcher,
  WebhookOutboxScope,
  type OutboxPlanner,
} from '@/application/ports/services/record-webhook-dispatcher'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { ServerStateLive } from '@/infrastructure/server/server-state'
import { RecordWebhookDispatcherLive } from './record-webhook-dispatcher-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * The outbox scope `enqueue` installs is what makes a repository write record
 * its deliveries: outside it, the scope reference's default records nothing.
 * These pin that the live `enqueue` installs an ACTIVE scope carrying the
 * caller's planner, collects what its transactions hand back, and that a
 * nested `enqueue` leaves the outer scope in charge.
 */
const plan: OutboxPlanner = () => []
const outerPlan: OutboxPlanner = () => []

/** The scope a write sees. */
const readScope = Effect.service(WebhookOutboxScope)

/** `enqueue` reads no table: the dispatcher is built over a client nothing calls. */
const UnusedDatabase = Layer.succeed(
  Database,
  Database.of({ client: {} as PortableDb, dialect: dialectOf('sqlite') })
)

const run = <A, E>(effect: Effect.Effect<A, E, RecordWebhookDispatcher>) =>
  Effect.runPromise(
    Effect.provide(
      effect,
      RecordWebhookDispatcherLive.pipe(
        Layer.provide(Layer.mergeAll(UnusedDatabase, ServerStateLive))
      )
    )
  )

describe('RecordWebhookDispatcherLive.enqueue', () => {
  test('outside any enqueue, a write sees the idle scope', async () => {
    const scope = await Effect.runPromise(readScope)
    expect(scope.active).toBe(false)
    expect(scope.plan([])).toEqual([])
  })

  test('the write runs inside an active scope carrying the caller’s planner', async () => {
    const seen = await run(
      RecordWebhookDispatcher.use((dispatcher) => dispatcher.enqueue(plan, readScope))
    )
    expect(seen.value.active).toBe(true)
    expect(seen.value.plan).toBe(plan)
  })

  test('what the transactions hand back is the write’s changes and delivery ids', async () => {
    const write = Effect.gen(function* () {
      const scope = yield* WebhookOutboxScope
      scope.recorded({ changes: [], deliveryIds: ['a'] })
      scope.recorded({ changes: [], deliveryIds: ['b', 'c'] })
      return 'written'
    })
    const outcome = await run(
      RecordWebhookDispatcher.use((dispatcher) => dispatcher.enqueue(plan, write))
    )
    expect(outcome.value).toBe('written')
    expect(outcome.deliveryIds).toEqual(['a', 'b', 'c'])
  })

  test('a nested enqueue keeps the outer scope, which delivers once', async () => {
    const outcome = await run(
      RecordWebhookDispatcher.use((dispatcher) =>
        dispatcher.enqueue(outerPlan, dispatcher.enqueue(plan, readScope))
      )
    )
    expect(outcome.value.value.plan).toBe(outerPlan)
    expect(outcome.value.deliveryIds).toEqual([])
  })

  test('a nested enqueue hands its own caller the rows it changed, and the outer scope too', async () => {
    const change = {
      tableName: 'documents',
      event: 'update' as const,
      recordId: '1',
      previous: { id: 1, summary: 'Refined' },
      row: { id: 1, summary: 'Refined' },
    }
    const write = Effect.gen(function* () {
      const scope = yield* WebhookOutboxScope
      scope.recorded({ changes: [change], deliveryIds: ['d1'] })
      return 'written'
    })
    const outcome = await run(
      RecordWebhookDispatcher.use((dispatcher) =>
        dispatcher.enqueue(outerPlan, dispatcher.enqueue(plan, write))
      )
    )
    expect(outcome.value.changes).toEqual([change])
    expect(outcome.value.deliveryIds).toEqual([])
    expect(outcome.changes).toEqual([change])
    expect(outcome.deliveryIds).toEqual(['d1'])
  })
})
