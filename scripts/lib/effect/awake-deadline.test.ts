/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import * as Clock from 'effect/Clock'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import { sleepAwake, timeoutAwakeOrElse } from './awake-deadline'
import { runStep } from './steps'

/**
 * A clock modelling a host that sleeps under the run: every timer FIRES (the
 * wall clock passed), but the monotonic clock — the one durations are measured
 * by — advanced only `awakeMsPerTimer` of it.
 */
const suspendingClock = (awakeMsPerTimer: number) => {
  const state = { nowNanos: BigInt(0), timers: 0 }
  const clock: Clock.Clock = {
    currentTimeMillisUnsafe: () => Number(state.nowNanos / BigInt(1_000_000)),
    currentTimeMillis: Effect.sync(() => Number(state.nowNanos / BigInt(1_000_000))),
    currentTimeNanosUnsafe: () => state.nowNanos,
    currentTimeNanos: Effect.sync(() => state.nowNanos),
    monotonicTimeNanosUnsafe: () => state.nowNanos,
    monotonicTimeNanos: Effect.sync(() => state.nowNanos),
    sleep: (duration) =>
      Effect.sync(() => {
        const awakeMs = Math.min(Duration.toMillis(duration), awakeMsPerTimer)
        state.nowNanos += BigInt(Math.ceil(awakeMs * 1_000_000))
        state.timers += 1
      }),
  }
  return { clock, state }
}

const withClock = <A>(effect: Effect.Effect<A>, clock: Clock.Clock): Promise<A> =>
  Effect.runPromise(Effect.provideService(effect, Clock.Clock, clock))

describe('sleepAwake', () => {
  test('re-arms a timer that fired before the awake budget elapsed', async () => {
    const { clock, state } = suspendingClock(10)
    await withClock(sleepAwake(Duration.millis(100)), clock)
    expect(Number(state.nowNanos) / 1_000_000).toBeGreaterThanOrEqual(100)
    // Ten early firings, each re-armed for the remainder.
    expect(state.timers).toBe(10)
  })

  test('POSITIVE CONTROL: on an awake host it is one timer, exactly as long', async () => {
    const { clock, state } = suspendingClock(Number.POSITIVE_INFINITY)
    await withClock(sleepAwake(Duration.millis(100)), clock)
    expect(state.timers).toBe(1)
    expect(Number(state.nowNanos) / 1_000_000).toBe(100)
  })
})

describe('a step cannot time out before its budget elapses', () => {
  test('a wedged step times out only once its whole budget is spent awake', async () => {
    const { clock } = suspendingClock(10)
    const outcome = await withClock(
      runStep({ name: 'Wedged', timeout: Duration.millis(100), run: Effect.never }),
      clock
    )
    expect(outcome.failure?.kind).toBe('timeout')
    // The duration printed beside a timeout can never be smaller than the
    // budget it names — the `timed out after 2.8m (15.1s)` shape.
    expect(outcome.durationMs).toBeGreaterThanOrEqual(100)
  })

  test('a step that finishes inside its awake budget is not cut off by early timers', async () => {
    const { clock, state } = suspendingClock(10)
    // Finishes after 60 ms of awake time; every timer fires "early".
    const finishesAt60 = Effect.gen(function* () {
      while (state.nowNanos < BigInt(60_000_000)) {
        yield* Effect.sleep(Duration.millis(5))
      }
      return 'done'
    })
    const outcome = await withClock(
      runStep({ name: 'Slow but fine', timeout: Duration.millis(100), run: finishesAt60 }),
      clock
    )
    expect(outcome.failure).toBeUndefined()
    expect(outcome.value).toBe('done')
  })

  test('timeoutAwakeOrElse takes the fallback when the budget is genuinely spent', async () => {
    const { clock } = suspendingClock(Number.POSITIVE_INFINITY)
    const result = await withClock(
      timeoutAwakeOrElse(Effect.never, {
        duration: Duration.millis(50),
        orElse: () => Effect.succeed('fallback'),
      }),
      clock
    )
    expect(result).toBe('fallback')
  })
})

describe('a re-armed deadline (load-stretched budgets)', () => {
  test('a longer second reading extends the deadline, and the timeout names it', async () => {
    const { clock, state } = suspendingClock(Number.POSITIVE_INFINITY)
    const readings = [Duration.millis(250), Duration.millis(250)]
    const outcome = await withClock(
      runStep({
        name: 'Starved',
        timeout: Duration.millis(100),
        // The machine filled up after the step started: the load read at expiry
        // asks for 2.5x the starting budget, then holds there.
        rearm: () => readings.shift() ?? Duration.millis(250),
        run: Effect.never,
      }),
      clock
    )
    expect(outcome.failure).toMatchObject({ kind: 'timeout', timeoutMs: 250 })
    expect(Number(state.nowNanos) / 1_000_000).toBe(250)
  })

  test('a step that needs the extension finishes inside it', async () => {
    const { clock, state } = suspendingClock(Number.POSITIVE_INFINITY)
    const finishesAt180 = Effect.gen(function* () {
      while (state.nowNanos < BigInt(180_000_000)) {
        yield* Effect.sleep(Duration.millis(20))
      }
      return 'done'
    })
    const outcome = await withClock(
      runStep({
        name: 'Starved',
        timeout: Duration.millis(100),
        rearm: () => Duration.millis(300),
        run: finishesAt180,
      }),
      clock
    )
    expect(outcome.value).toBe('done')
  })

  test('POSITIVE CONTROL: an equal or shorter second reading lets the deadline fire on time', async () => {
    const { clock, state } = suspendingClock(Number.POSITIVE_INFINITY)
    const outcome = await withClock(
      runStep({
        name: 'Wedged',
        timeout: Duration.millis(100),
        rearm: () => Duration.millis(40),
        run: Effect.never,
      }),
      clock
    )
    expect(outcome.failure).toMatchObject({ kind: 'timeout', timeoutMs: 100 })
    expect(Number(state.nowNanos) / 1_000_000).toBe(100)
  })
})
