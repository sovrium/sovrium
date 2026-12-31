/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Deferred, Effect, Fiber, Ref } from 'effect'
import { ViewExportLimits } from '@/application/ports/services/view-export-limits'
import { reserveEmailedAddresses, withSingleFeedRead } from './view-export-limits'
import type { ReservationCounts } from '@/domain/models/app/tables/email-export-bounds-service'
import type { FeedReadWindows } from '@/domain/models/app/tables/views/feed-service'

/** Fresh counts, as a server starts with. */
const freshLimits = Effect.gen(function* () {
  return ViewExportLimits.of({
    emailedAddresses: yield* Ref.make<ReservationCounts>(new Map()),
    feedReads: yield* Ref.make<FeedReadWindows>(new Map()),
    feedsInFlight: yield* Ref.make<ReadonlySet<string>>(new Set()),
  })
})

const run = <A>(program: Effect.Effect<A, never, ViewExportLimits>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const limits = yield* freshLimits
      return yield* Effect.provideService(program, ViewExportLimits, limits)
    })
  )

describe('withSingleFeedRead', () => {
  test('answers one read of a feed at a time, another feed meanwhile, and the next once it ends', async () => {
    const outcome = await run(
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>()
        const first = yield* Effect.forkChild(
          withSingleFeedRead('feed-a', Effect.as(Deferred.await(gate), 'first'))
        )
        yield* Effect.yieldNow
        const second = yield* withSingleFeedRead('feed-a', Effect.succeed('second'))
        const other = yield* withSingleFeedRead('feed-b', Effect.succeed('other'))
        yield* Deferred.succeed(gate, undefined)
        const firstAnswer = yield* Fiber.join(first)
        const after = yield* withSingleFeedRead('feed-a', Effect.succeed('after'))
        return { firstAnswer, second, other, after }
      })
    )
    expect(outcome).toEqual({
      firstAnswer: 'first',
      second: undefined,
      other: 'other',
      after: 'after',
    })
  })

  test('gives the slot back when the read fails', async () => {
    const after = await run(
      Effect.gen(function* () {
        yield* Effect.result(withSingleFeedRead('feed-a', Effect.fail('broken')))
        return yield* withSingleFeedRead('feed-a', Effect.succeed('after'))
      })
    )
    expect(after).toBe('after')
  })
})

describe('reserveEmailedAddresses', () => {
  test('counts a recipient by her address in any case, never as written', async () => {
    const verdicts = await run(
      Effect.gen(function* () {
        const sends = [
          'Venue@Example.org',
          'venue@example.org',
          'VENUE@example.org',
          'venue@EXAMPLE.org',
        ]
        return yield* Effect.forEach(sends, (address) =>
          Effect.map(reserveEmailedAddresses(`account-${address}`, [address]), (v) => v.reserved)
        )
      })
    )
    expect(verdicts).toEqual([true, true, true, false])
  })
})
