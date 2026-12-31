/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Clock, Effect, Fiber } from 'effect'
import { TestClock } from 'effect/testing'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { AutomationScheduler } from '@/application/ports/services/automation-scheduler'
import { AutomationSchedulerLive } from '@/infrastructure/automations/automation-scheduler-live'
import { takeSoleSlotAcrossServers } from './sole-slot-admission'

/** A run store whose slot is busy for the first `busyFor` tries; counts every try. */
const slotStore = (busyFor: number) => {
  const tries: { readonly respectQueued: boolean }[] = []
  const repository = {
    sharesRunsAcrossServers: true,
    claimSoleSlot: (input: { readonly respectQueued: boolean }) =>
      Effect.sync(() => {
        tries.push({ respectQueued: input.respectQueued })
        return { claimed: tries.length > busyFor, replaced: [] }
      }),
  } as unknown as AutomationRunRepository['Service']
  return { repository, tries }
}

const run = <A>(
  program: Effect.Effect<A, never, AutomationScheduler | AutomationRunRepository>,
  repository: AutomationRunRepository['Service']
): Promise<A> =>
  Effect.runPromise(
    program.pipe(
      Effect.provideService(AutomationRunRepository, repository),
      Effect.provide(AutomationSchedulerLive)
    )
  )

describe('takeSoleSlotAcrossServers', () => {
  test('takes the slot at its first try when it is free: one try, nothing waited', async () => {
    const store = slotStore(0)
    const taken = await run(
      takeSoleSlotAcrossServers({ runId: 'run-1', automationName: 'nightly-close' }),
      store.repository
    )
    expect(taken.admittedAt).toBeInstanceOf(Date)
    expect(taken.replaced).toEqual([])
    expect(store.tries).toEqual([{ respectQueued: true }])
  })

  test('hands back the runs the claim closed to take the slot, for its caller to settle', async () => {
    const replaced = [{ id: 'stalled', automationName: 'nightly-close', triggerName: 'nightly' }]
    const repository = {
      sharesRunsAcrossServers: true,
      claimSoleSlot: () => Effect.succeed({ claimed: true, replaced }),
    } as unknown as AutomationRunRepository['Service']
    const taken = await run(
      takeSoleSlotAcrossServers({ runId: 'run-1', automationName: 'nightly-close' }),
      repository
    )
    expect(taken.replaced).toEqual(replaced)
  })

  test('tries again while another server holds the slot, and takes it once it is free', async () => {
    const store = slotStore(2)
    await run(
      takeSoleSlotAcrossServers({ runId: 'run-1', automationName: 'nightly-close' }),
      store.repository
    )
    expect(store.tries).toHaveLength(3)
  })

  test('stops waiting at once when the run is cancelled, and takes nothing', async () => {
    const store = slotStore(Number.POSITIVE_INFINITY)
    await run(
      Effect.scoped(
        Effect.gen(function* () {
          const scheduler = yield* AutomationScheduler
          yield* Effect.asVoid(scheduler.registerCancellation('run-1'))
          const waiting = yield* Effect.forkChild(
            takeSoleSlotAcrossServers({ runId: 'run-1', automationName: 'nightly-close' })
          )
          yield* Effect.yieldNow
          yield* scheduler.signalCancellation('run-1')
          return yield* Fiber.join(waiting)
        })
      ),
      store.repository
    )
    expect(store.tries).toHaveLength(1)
  })

  test('a waiter interrupted, as a stopping server interrupts it, leaves no timer behind', async () => {
    const store = slotStore(Number.POSITIVE_INFINITY)
    await run(
      Effect.scoped(
        Effect.gen(function* () {
          const scheduler = yield* AutomationScheduler
          const waiting = yield* Effect.forkChild(
            Effect.scoped(
              Effect.andThen(
                scheduler.registerCancellation('run-1'),
                takeSoleSlotAcrossServers({ runId: 'run-1', automationName: 'nightly-close' })
              )
            )
          )
          yield* Effect.yieldNow
          yield* TestClock.adjust('1 second')
          const triesBeforeStop = store.tries.length
          yield* scheduler.stopRuns(0)
          yield* Fiber.await(waiting)
          // Long past any wait the run had armed: nothing tries again.
          yield* TestClock.adjust('1 minute')
          expect(store.tries).toHaveLength(triesBeforeStop)
        })
      ).pipe(Effect.provide(TestClock.layer({ warningDelay: 0 }))),
      store.repository
    )
    expect(store.tries.length).toBeGreaterThan(1)
  })

  test('takes the slot a dead server held once that hold lapsed, within one wait of the lapse', async () => {
    const holdLapsesAt = 60_000
    const tries: number[] = []
    const repository = {
      sharesRunsAcrossServers: true,
      claimSoleSlot: () =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          tries.push(now)
          return { claimed: now >= holdLapsesAt, replaced: [] }
        }),
    } as unknown as AutomationRunRepository['Service']
    const admittedAfterMs = await run(
      Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(
          takeSoleSlotAcrossServers({ runId: 'run-1', automationName: 'nightly-close' })
        )
        yield* Effect.yieldNow
        yield* Effect.forEach(Array.from({ length: 70 }), () => TestClock.adjust('1 second'), {
          discard: true,
        })
        yield* Fiber.join(waiting)
        return tries.at(-1) ?? Number.NaN
      }).pipe(Effect.provide(TestClock.layer({ warningDelay: 0 }))),
      repository
    )
    expect(admittedAfterMs).toBeGreaterThanOrEqual(holdLapsesAt)
    // Within the longest wait between two tries, long before a five-minute close.
    expect(admittedAfterMs).toBeLessThanOrEqual(holdLapsesAt + 2000)
  })
})
