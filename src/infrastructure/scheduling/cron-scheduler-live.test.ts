/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Context, Cron, DateTime, Duration, Effect, Exit, Layer, Result, Scope } from 'effect'
import { TestClock } from 'effect/testing'
import { CronScheduler } from '@/application/ports/services/cron-scheduler'
import { CronSchedulerLive, cronJobLoop } from './cron-scheduler-live'

/**
 * These tests drive {@link cronJobLoop} under Effect's `TestClock`, so the fire
 * schedule is asserted deterministically without real time. The clock starts at
 * the Unix epoch (1970-01-01T00:00:00Z, a Thursday), so every expectation below
 * is expressed relative to that instant.
 *
 * What the `TestClock` deliberately does NOT cover is the 32-bit `setTimeout`
 * ceiling itself: `TestClock` keeps its own wake table and never calls
 * `setTimeout`, so the real clamp lives in — and is tested by — Effect's
 * `ClockImpl.sleepMillis`, which splits any delay above `2 ** 31 - 1` ms into
 * chained bounded hops. What IS pinned here is its observable half: a
 * far-future cron must not fire early.
 */

const utcZone = DateTime.zoneMakeNamedUnsafe('UTC')

const buildCron = (expression: string, zone = utcZone): Cron.Cron => {
  const parsed = Cron.parse(expression, zone)
  if (Result.isFailure(parsed)) throw new Error(`invalid cron for test: ${expression}`)
  return parsed.success
}

/** Run `body` against a fired-timestamps recorder fed by a forked job loop. */
const withLoop = (
  cron: Cron.Cron,
  body: (fires: readonly number[]) => Effect.Effect<void>,
  callback?: () => Effect.Effect<void, unknown>
): Promise<void> => {
  const fires: number[] = []
  const program = Effect.gen(function* () {
    const record = (): Effect.Effect<void, unknown> =>
      Effect.flatMap(
        Effect.clockWith((clock) => clock.currentTimeMillis),
        (at) =>
          Effect.andThen(
            Effect.sync(() => {
              fires.push(at)
            }),
            callback === undefined ? Effect.void : callback()
          )
      )
    yield* Effect.forkChild(cronJobLoop('test-job', cron, record))
    // Let the loop reach its first sleep before the clock is touched.
    yield* Effect.yieldNow
    yield* body(fires)
  })
  return Effect.runPromise(Effect.provide(program, TestClock.layer()))
}

const MINUTE = 60_000
const MAX_TIMER_MS = 2 ** 31 - 1

describe('cronJobLoop scheduling', () => {
  test('does not fire at registration — it waits for the first tick', async () => {
    await withLoop(buildCron('* * * * *'), (fires) =>
      Effect.sync(() => {
        expect(fires).toEqual([])
      })
    )
  })

  test('fires once per interval, at the exact minute boundary', async () => {
    await withLoop(buildCron('* * * * *'), (fires) =>
      Effect.gen(function* () {
        yield* TestClock.adjust(Duration.millis(MINUTE))
        expect(fires).toEqual([MINUTE])

        yield* TestClock.adjust(Duration.millis(MINUTE))
        expect(fires).toEqual([MINUTE, 2 * MINUTE])

        yield* TestClock.adjust(Duration.millis(MINUTE))
        expect(fires).toEqual([MINUTE, 2 * MINUTE, 3 * MINUTE])
      })
    )
  })

  test('one second short of the boundary it has not fired yet', async () => {
    await withLoop(buildCron('* * * * *'), (fires) =>
      Effect.gen(function* () {
        yield* TestClock.adjust(Duration.millis(MINUTE - 1000))
        expect(fires).toEqual([])
        yield* TestClock.adjust(Duration.millis(1000))
        expect(fires).toEqual([MINUTE])
      })
    )
  })

  test('an hourly cron fires on the hour, not every minute', async () => {
    await withLoop(buildCron('0 * * * *'), (fires) =>
      Effect.gen(function* () {
        yield* TestClock.adjust(Duration.minutes(59))
        expect(fires).toEqual([])
        yield* TestClock.adjust(Duration.minutes(1))
        expect(fires).toEqual([60 * MINUTE])
      })
    )
  })

  test('a >24.85-day gap between fires does not fire early', async () => {
    // `0 6 1 * *` fires on the 1st of every month at 06:00. The epoch IS a 1st,
    // so the first fire is 1970-01-01T06:00Z and the SECOND is 1970-02-01T06:00Z
    // — a 31-day gap, past the 2^31-1 ms `setTimeout` ceiling. A bare
    // `setTimeout` clamps such a delay to a 1 ms timer, which re-armed in a loop
    // would starve the event loop and, seen from outside, fire far too early.
    const first = Date.UTC(1970, 0, 1, 6, 0, 0)
    const second = Date.UTC(1970, 1, 1, 6, 0, 0)
    expect(second - first).toBeGreaterThan(MAX_TIMER_MS)

    await withLoop(buildCron('0 6 1 * *'), (fires) =>
      Effect.gen(function* () {
        yield* TestClock.adjust(Duration.millis(first))
        expect(fires).toEqual([first])

        // Sleep out the full 32-bit ceiling from there: still silent.
        yield* TestClock.adjust(Duration.millis(MAX_TIMER_MS))
        expect(fires).toEqual([first])

        // On to one second before the real second fire: still silent.
        yield* TestClock.adjust(Duration.millis(second - first - MAX_TIMER_MS - 1000))
        expect(fires).toEqual([first])

        // Only the actual boundary fires it, exactly once.
        yield* TestClock.adjust(Duration.millis(1000))
        expect(fires).toEqual([first, second])
      })
    )
  })

  // NOTE: "a tick missed while the process was suspended is skipped, not
  // replayed" is preserved by construction — `Schedule.cron` recomputes
  // `Cron.next(cron, now)` from the current clock on every step. It is
  // deliberately NOT asserted here because `TestClock` cannot express it: both
  // `adjust` and `setTime` replay every intermediate wake in order, so
  // advancing an hour over a `* * * * *` cron yields 60 fires under the test
  // clock and 1 under a suspended real process. Asserting either number would
  // be pinning TestClock, not the scheduler.

  test('honours the timezone baked into the parsed cron', async () => {
    // 06:00 in Tokyo (UTC+9) is 21:00 UTC the PREVIOUS day. From the epoch the
    // first such instant is 1970-01-01T21:00:00Z, not 1970-01-01T06:00:00Z.
    const tokyo = DateTime.zoneMakeNamedUnsafe('Asia/Tokyo')
    await withLoop(buildCron('0 6 * * *', tokyo), (fires) =>
      Effect.gen(function* () {
        yield* TestClock.adjust(Duration.hours(21))
        expect(fires).toEqual([Date.UTC(1970, 0, 1, 21, 0, 0)])
      })
    )
  })
})

/** The ticks a loop started at `startAt` hands its callback over `advance` ms. */
const ticksOf = (cron: Cron.Cron, startAt: number, advance: number) => {
  const ticks: number[] = []
  const program = Effect.gen(function* () {
    yield* TestClock.setTime(startAt)
    yield* Effect.forkChild(
      cronJobLoop('tick-job', cron, (tick) =>
        Effect.sync(() => {
          ticks.push(tick.getTime())
        })
      )
    )
    yield* Effect.yieldNow
    yield* TestClock.adjust(Duration.millis(advance))
  })
  return Effect.runPromise(Effect.provide(program, TestClock.layer())).then(() => ticks)
}

describe('cronJobLoop hands the callback the tick the schedule named', () => {
  test('each fire carries its own scheduled minute', async () => {
    expect(await ticksOf(buildCron('* * * * *'), 0, 2 * MINUTE)).toEqual([MINUTE, 2 * MINUTE])
  })

  test('a loop started between ticks still hands the whole second the schedule named', async () => {
    expect(await ticksOf(buildCron('*/2 * * * * *'), 400, 4000)).toEqual([2000, 4000])
  })
})

describe('cronJobLoop builds the callback on every tick', () => {
  test('the callback factory is called once per fire, not once when the loop is armed', async () => {
    const built: number[] = []
    const program = Effect.gen(function* () {
      // A factory that captures the instant it was CALLED, as a job whose
      // Effect binds its window or its "now" when it is built.
      const factory = (): Effect.Effect<void> => {
        built.push(built.length)
        return Effect.void
      }
      yield* Effect.forkChild(cronJobLoop('factory-job', buildCron('0 * * * *'), factory))
      yield* Effect.yieldNow
      expect(built).toEqual([])
      yield* TestClock.adjust(Duration.hours(1))
      yield* TestClock.adjust(Duration.hours(1))
      yield* TestClock.adjust(Duration.hours(1))
      expect(built).toHaveLength(3)
    })
    await Effect.runPromise(Effect.provide(program, TestClock.layer()))
  })

  test('each fire runs an Effect built at that fire, so time read when building moves on', async () => {
    const seen: number[] = []
    const program = Effect.gen(function* () {
      const clock = yield* Effect.clockWith(Effect.succeed)
      // Reads the time when BUILT, then reports it when run.
      const factory = (): Effect.Effect<void> => {
        const builtAt = clock.currentTimeMillisUnsafe()
        return Effect.sync(() => {
          seen.push(builtAt)
        })
      }
      yield* Effect.forkChild(cronJobLoop('built-at-job', buildCron('0 * * * *'), factory))
      yield* Effect.yieldNow
      yield* TestClock.adjust(Duration.hours(1))
      yield* TestClock.adjust(Duration.hours(1))
      expect(seen).toEqual([60 * MINUTE, 120 * MINUTE])
    })
    await Effect.runPromise(Effect.provide(program, TestClock.layer()))
  })
})

describe('cronJobLoop error absorption', () => {
  test('a failing callback does not stop the next tick', async () => {
    await withLoop(
      buildCron('* * * * *'),
      (fires) =>
        Effect.gen(function* () {
          yield* TestClock.adjust(Duration.millis(MINUTE))
          yield* TestClock.adjust(Duration.millis(MINUTE))
          expect(fires).toEqual([MINUTE, 2 * MINUTE])
        }),
      () => Effect.fail('automation blew up' as const)
    )
  })

  test('a callback DEFECT does not stop the next tick', async () => {
    await withLoop(
      buildCron('* * * * *'),
      (fires) =>
        Effect.gen(function* () {
          yield* TestClock.adjust(Duration.millis(MINUTE))
          yield* TestClock.adjust(Duration.millis(MINUTE))
          expect(fires).toEqual([MINUTE, 2 * MINUTE])
        }),
      () =>
        Effect.sync(() => {
          throw new Error('defect, not a typed failure')
        })
    )
  })
})

/**
 * The contract: the layer's SCOPE is the disposer.
 *
 * `CronSchedulerLive` is not a `Layer.succeed` over a module-level registry
 * with jobs forked as root fibers and torn down by an exported disposer that a
 * stop routine has to remember to call. Both properties below are what make
 * that true, and both are invisible to
 * the `cronJobLoop` tests above because they are about the LAYER rather than
 * about one loop.
 *
 * `Layer.build` under an explicit `Scope` is the shape that makes "closing the
 * scope" an observable event. A `ManagedRuntime` would work too, but it hides
 * the scope behind `dispose()` — and the scope is precisely what is under test.
 */
const buildScheduler = () =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const context = yield* Scope.provide(Layer.build(CronSchedulerLive), scope)
    return { scope, scheduler: Context.get(context, CronScheduler) }
  })

describe('CronSchedulerLive scope', () => {
  test('closing the scope interrupts every armed job', async () => {
    const fires: number[] = []
    const program = Effect.gen(function* () {
      const { scope, scheduler } = yield* buildScheduler()
      yield* scheduler.schedule('* * * * *', () =>
        Effect.sync(() => {
          fires.push(fires.length)
        })
      )
      // Let the forked loop reach its first sleep before the clock is touched.
      yield* Effect.yieldNow
      yield* TestClock.adjust(Duration.millis(MINUTE))
      expect(fires).toEqual([0])

      // THE MEASUREMENT. Nothing calls a disposer; the scope simply ends.
      yield* Scope.close(scope, Exit.void)
      yield* Effect.yieldNow
      yield* TestClock.adjust(Duration.millis(10 * MINUTE))
      expect(fires).toEqual([0])
    })
    await Effect.runPromise(Effect.provide(program, TestClock.layer()))
  })

  test('the registry is emptied by the release, not left holding dead fibers', async () => {
    const program = Effect.gen(function* () {
      const { scope, scheduler } = yield* buildScheduler()
      yield* scheduler.schedule('* * * * *', () => Effect.void, { jobId: 'a' })
      yield* scheduler.schedule('*/5 * * * *', () => Effect.void, { jobId: 'b' })
      expect(yield* scheduler.listJobs).toHaveLength(2)

      yield* Scope.close(scope, Exit.void)
      expect(yield* scheduler.listJobs).toEqual([])
    })
    await Effect.runPromise(Effect.provide(program, TestClock.layer()))
  })

  test('two builds are two registries — the in-process E2E contract', async () => {
    // A module-level registry would make this false, and that is exactly the
    // hazard `serverMode: 'inprocess'` runs into: one Playwright worker boots
    // many servers, and a shared registry would let one server's shutdown
    // interrupt another's jobs. Per-layer state is what makes the two
    // independent.
    const program = Effect.gen(function* () {
      const first = yield* buildScheduler()
      const second = yield* buildScheduler()
      yield* first.scheduler.schedule('* * * * *', () => Effect.void, { jobId: 'shared-id' })

      expect(yield* first.scheduler.listJobs).toHaveLength(1)
      expect(yield* second.scheduler.listJobs).toEqual([])

      // Closing the FIRST scope must leave the second untouched.
      yield* second.scheduler.schedule('* * * * *', () => Effect.void, { jobId: 'shared-id' })
      yield* Scope.close(first.scope, Exit.void)
      expect(yield* second.scheduler.listJobs).toHaveLength(1)

      yield* Scope.close(second.scope, Exit.void)
    })
    await Effect.runPromise(Effect.provide(program, TestClock.layer()))
  })
})

describe('CronSchedulerLive runOnce', () => {
  test('returns at once and runs the callback in the background', async () => {
    const done: string[] = []
    const program = Effect.gen(function* () {
      const { scope, scheduler } = yield* buildScheduler()
      yield* scheduler.runOnce(
        () =>
          Effect.andThen(
            Effect.sleep(Duration.millis(MINUTE)),
            Effect.sync(() => {
              done.push('swept')
            })
          ),
        { jobId: 'boot-sweep' }
      )
      // Returned before the work: the boot is not held up by it.
      expect(done).toEqual([])
      yield* Effect.yieldNow
      yield* TestClock.adjust(Duration.millis(MINUTE))
      expect(done).toEqual(['swept'])
      // A one-shot is not a scheduled job.
      expect(yield* scheduler.listJobs).toEqual([])
      yield* Scope.close(scope, Exit.void)
    })
    await Effect.runPromise(Effect.provide(program, TestClock.layer()))
  })

  test('closing the scope interrupts a run still in progress', async () => {
    const done: string[] = []
    const program = Effect.gen(function* () {
      const { scope, scheduler } = yield* buildScheduler()
      yield* scheduler.runOnce(
        () =>
          Effect.andThen(
            Effect.sleep(Duration.millis(MINUTE)),
            Effect.sync(() => {
              done.push('swept')
            })
          ),
        { jobId: 'boot-sweep' }
      )
      yield* Effect.yieldNow
      yield* Scope.close(scope, Exit.void)
      yield* TestClock.adjust(Duration.millis(10 * MINUTE))
      expect(done).toEqual([])
    })
    await Effect.runPromise(Effect.provide(program, TestClock.layer()))
  })
})
