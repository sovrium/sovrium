/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Clock, Effect, HashMap, Option, Ref } from 'effect'
import {
  RUN_LEASE_MS,
  RUN_LEASE_RENEW_EVERY_MS,
} from '@/infrastructure/database/automation-run-lease'
import {
  RUN_HOLD_DANGER_MS,
  RunHoldClock,
  RunHoldClockLive,
  afterRenewal,
  elapsedSince,
  forgetRunsNotRunning,
  holdCheckDecision,
  holdCheckRetryDelayMs,
  holdClockNow,
  laterOf,
  noteCurrent,
  noteHoldsRenewed,
  type HoldInstant,
} from './run-hold-clock'

describe('RUN_HOLD_DANGER_MS', () => {
  test('is the hold less one renewal interval', () => {
    expect(RUN_HOLD_DANGER_MS).toBe(RUN_LEASE_MS - RUN_LEASE_RENEW_EVERY_MS)
    expect(RUN_HOLD_DANGER_MS).toBe(45_000)
  })
})

/** An instant read at `monotonicMs` on the monotonic clock and `wallMs` on the wall clock. */
const instant = (monotonicMs: number, wallMs: number = monotonicMs): HoldInstant => ({
  monotonicMs,
  wallMs,
})

describe('holdCheckDecision', () => {
  const dangerMs = RUN_HOLD_DANGER_MS
  const renewedAt = instant(10_000, 1_700_000_000_000)
  const after = (monotonicMs: number, wallMs: number) =>
    instant(renewedAt.monotonicMs + monotonicMs, renewedAt.wallMs + wallMs)

  test('a run never seen starts counting from now', () => {
    expect(holdCheckDecision({ now: instant(1000), renewedAt: undefined, dangerMs })).toBe(
      'first-seen'
    )
  })

  test('a hold known current within the threshold on both clocks asks nothing', () => {
    expect(holdCheckDecision({ now: after(40_000, 40_000), renewedAt, dangerMs })).toBe('current')
  })

  test('exactly at the threshold still asks nothing', () => {
    expect(holdCheckDecision({ now: after(45_000, 45_000), renewedAt, dangerMs })).toBe('current')
  })

  test('past the threshold the database is asked', () => {
    expect(holdCheckDecision({ now: after(45_001, 45_001), renewedAt, dangerMs })).toBe('ask')
  })

  test('a long stall asks', () => {
    expect(holdCheckDecision({ now: after(190_000, 190_000), renewedAt, dangerMs })).toBe('ask')
  })

  test('a host asleep: the wall clock moved 50 s, the monotonic clock 1 s, so it asks', () => {
    expect(holdCheckDecision({ now: after(1000, 50_000), renewedAt, dangerMs })).toBe('ask')
  })

  test('a wall clock set back an hour never hides a stall the monotonic clock saw', () => {
    expect(holdCheckDecision({ now: after(50_000, -3_600_000), renewedAt, dangerMs })).toBe('ask')
  })

  test('a wall clock set back within the threshold of a current hold asks nothing', () => {
    expect(holdCheckDecision({ now: after(1000, -3_600_000), renewedAt, dangerMs })).toBe('current')
  })

  test('a wall clock set forward costs one question: once noted, the hold is current again', () => {
    const jumped = after(1000, 3_600_000)
    expect(holdCheckDecision({ now: jumped, renewedAt, dangerMs })).toBe('ask')
    const next = instant(jumped.monotonicMs + 1000, jumped.wallMs + 1000)
    expect(holdCheckDecision({ now: next, renewedAt: jumped, dangerMs })).toBe('current')
  })
})

describe('holdCheckRetryDelayMs', () => {
  test('doubles from 1 s and never exceeds one renewal interval', () => {
    expect([0, 1, 2, 3, 4, 5, 60].map(holdCheckRetryDelayMs)).toEqual([
      1000, 2000, 4000, 8000, 15_000, 15_000, 15_000,
    ])
    expect(holdCheckRetryDelayMs(1000)).toBe(RUN_LEASE_RENEW_EVERY_MS)
  })
})

describe('elapsedSince', () => {
  test('is the larger of the two clocks', () => {
    expect(elapsedSince(instant(0, 0), instant(5, 9))).toBe(9)
    expect(elapsedSince(instant(0, 0), instant(9, -5))).toBe(9)
  })
})

describe('holdClockNow', () => {
  test("reads both clocks from Effect's clock service", async () => {
    const clock: Clock.Clock = {
      currentTimeMillisUnsafe: () => 1_700_000_000_000,
      currentTimeMillis: Effect.succeed(1_700_000_000_000),
      currentTimeNanosUnsafe: () => 1_700_000_000_000_000_000n,
      currentTimeNanos: Effect.succeed(1_700_000_000_000_000_000n),
      monotonicTimeNanosUnsafe: () => 42_000_000n,
      monotonicTimeNanos: Effect.succeed(42_000_000n),
      sleep: () => Effect.void,
    }
    const now = await Effect.runPromise(Effect.provideService(holdClockNow, Clock.Clock, clock))
    expect(now).toEqual({ monotonicMs: 42, wallMs: 1_700_000_000_000 })
  })
})

describe('laterOf', () => {
  test('keeps the instant read later on the monotonic clock, whatever the wall clock says', () => {
    expect(laterOf(instant(10, 5000), instant(5, 9000))).toEqual(instant(10, 5000))
    expect(laterOf(instant(5, 9000), instant(10, 5000))).toEqual(instant(10, 5000))
  })

  test('takes the new instant on a tie, and when none was known', () => {
    expect(laterOf(instant(10, 1), instant(10, 2))).toEqual(instant(10, 2))
    expect(laterOf(undefined, instant(3))).toEqual(instant(3))
  })
})

describe('afterRenewal', () => {
  const at = (map: HashMap.HashMap<string, HoldInstant>, runId: string) =>
    Option.getOrUndefined(HashMap.get(map, runId))
  const known = HashMap.make(
    ['run-a', instant(1)],
    ['run-b', instant(2)],
    ['run-c', instant(3)],
    ['run-gone', instant(4)]
  )

  test('moves each renewed run to the renewal instant', () => {
    const next = afterRenewal(known, {
      at: instant(100),
      held: ['run-a', 'run-b'],
      skipped: [],
      running: ['run-a', 'run-b'],
    })
    expect(at(next, 'run-a')).toEqual(instant(100))
    expect(at(next, 'run-b')).toEqual(instant(100))
  })

  test('a run whose row its own write held keeps its older instant', () => {
    const next = afterRenewal(known, {
      at: instant(100),
      held: ['run-a', 'run-b'],
      skipped: ['run-b'],
      running: ['run-a', 'run-b'],
    })
    expect(at(next, 'run-b')).toEqual(instant(2))
  })

  test('a run still running here but not held keeps its instant, for the check to ask', () => {
    const next = afterRenewal(known, {
      at: instant(100),
      held: ['run-a'],
      skipped: [],
      running: ['run-c'],
    })
    expect(at(next, 'run-c')).toEqual(instant(3))
  })

  test('a renewal answering after a later check never moves a run back to its older instant', () => {
    // The check noted run-a at 500 (a wall clock set forward an hour) while the
    // renewal sent at 100 was still waiting for its answer.
    const checked = HashMap.set(known, 'run-a', instant(500, 3_600_500))
    const next = afterRenewal(checked, {
      at: instant(100),
      held: ['run-a'],
      skipped: [],
      running: ['run-a'],
    })
    expect(at(next, 'run-a')).toEqual(instant(500, 3_600_500))
  })

  test('a run neither held nor running is forgotten', () => {
    const next = afterRenewal(known, {
      at: instant(100),
      held: ['run-a'],
      skipped: [],
      running: [],
    })
    expect(HashMap.has(next, 'run-gone')).toBe(false)
    expect(HashMap.has(next, 'run-a')).toBe(true)
  })
})

describe('noteHoldsRenewed', () => {
  test('does nothing on a runtime that keeps no clock', async () => {
    const done = await Effect.runPromise(
      noteHoldsRenewed({ at: instant(1), held: ['x'], skipped: [], running: Effect.succeed([]) })
    )
    expect(done).toBeUndefined()
  })

  test('records the renewal on the clock in scope', async () => {
    const known = await Effect.runPromise(
      Effect.gen(function* () {
        yield* noteHoldsRenewed({
          at: instant(42),
          held: ['run-a'],
          skipped: [],
          running: Effect.succeed([]),
        })
        return yield* Ref.get((yield* RunHoldClock).renewedAt)
      }).pipe(Effect.provide(RunHoldClockLive))
    )
    expect([...HashMap.entries(known)]).toEqual([['run-a', instant(42)]])
  })

  test('keeps a run registered and noted while the registrations are read', async () => {
    const known = await Effect.runPromise(
      Effect.gen(function* () {
        const clock = yield* RunHoldClock
        yield* noteCurrent(clock, 'run-ended', instant(1))
        // The registrations were read before run-new registered; it was noted before the prune.
        const running = Effect.as(noteCurrent(clock, 'run-new', instant(7)), [] as string[])
        yield* noteHoldsRenewed({ at: instant(5), held: [], skipped: [], running })
        return yield* Ref.get(clock.renewedAt)
      }).pipe(Effect.provide(RunHoldClockLive))
    )
    expect([...HashMap.entries(known)]).toEqual([['run-new', instant(7)]])
  })
})

describe('noteCurrent', () => {
  test('never moves a run back to an instant older than the one it holds', async () => {
    const known = await Effect.runPromise(
      Effect.gen(function* () {
        const clock = yield* RunHoldClock
        yield* noteCurrent(clock, 'run-a', instant(500))
        yield* noteCurrent(clock, 'run-a', instant(100))
        return yield* Ref.get(clock.renewedAt)
      }).pipe(Effect.provide(RunHoldClockLive))
    )
    expect([...HashMap.entries(known)]).toEqual([['run-a', instant(500)]])
  })
})

describe('forgetRunsNotRunning', () => {
  test('keeps only the runs still running, so a run that began and ended between renewals goes', async () => {
    const known = await Effect.runPromise(
      Effect.gen(function* () {
        const clock = yield* RunHoldClock
        yield* noteCurrent(clock, 'run-ended', instant(1))
        yield* noteCurrent(clock, 'run-going', instant(2))
        yield* forgetRunsNotRunning(Effect.succeed(['run-going']))
        return yield* Ref.get(clock.renewedAt)
      }).pipe(Effect.provide(RunHoldClockLive))
    )
    expect([...HashMap.entries(known)]).toEqual([['run-going', instant(2)]])
  })

  test('does nothing on a runtime that keeps no clock', async () => {
    expect(await Effect.runPromise(forgetRunsNotRunning(Effect.succeed([])))).toBeUndefined()
  })

  test('keeps a run registered and noted while the registrations are read', async () => {
    const known = await Effect.runPromise(
      Effect.gen(function* () {
        const clock = yield* RunHoldClock
        yield* noteCurrent(clock, 'run-ended', instant(1))
        const running = Effect.as(noteCurrent(clock, 'run-new', instant(7)), [] as string[])
        yield* forgetRunsNotRunning(running)
        return yield* Ref.get(clock.renewedAt)
      }).pipe(Effect.provide(RunHoldClockLive))
    )
    expect([...HashMap.entries(known)]).toEqual([['run-new', instant(7)]])
  })
})
