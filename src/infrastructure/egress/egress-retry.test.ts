/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Duration, Effect, Fiber, Schedule } from 'effect'
import { TestClock } from 'effect/testing'
import { egressRetrySchedule, isRetryableHttpStatus, type EgressRetryOptions } from './egress-retry'

/**
 * The inter-attempt delay sequence for infrastructure egress retries.
 *
 * No E2E spec can observe these literals — nothing asserts elapsed time on an
 * AI or S3 call — so this file is the only guard against silent drift. They
 * are nevertheless a real contract: they decide how long a failing provider
 * holds the HTTP request that triggered it.
 */
const DELAY_SEQUENCES: ReadonlyArray<{
  readonly name: string
  readonly options: EgressRetryOptions
  readonly delaysMs: readonly number[]
}> = [
  { name: 'defaults: 3 attempts doubling from 200ms', options: {}, delaysMs: [200, 400] },
  { name: 'attempts 1 never retries', options: { attempts: 1 }, delaysMs: [] },
  { name: 'attempts below 1 is clamped to 1', options: { attempts: 0 }, delaysMs: [] },
  {
    name: 'explicit base doubles per retry',
    options: { attempts: 4, baseDelayMs: 100 },
    delaysMs: [100, 200, 400],
  },
  {
    name: 'growth saturates at the cap',
    options: { attempts: 5, baseDelayMs: 1000, maxDelayMs: 2500 },
    delaysMs: [1000, 2000, 2500, 2500],
  },
  {
    name: 'a base already above the cap is clamped on every retry',
    options: { attempts: 3, baseDelayMs: 10_000, maxDelayMs: 5000 },
    delaysMs: [5000, 5000],
  },
]

/**
 * Walk the schedule and collect the delay it asks for before each retry.
 *
 * `Schedule.toStep` returns `[output, delay]` and signals completion by
 * failing with a `Halt`, which is how the attempt bound surfaces — so the loop
 * stops on the first non-success and reports what it collected.
 */
const collectDelays = (options: Readonly<EgressRetryOptions>): Promise<readonly number[]> =>
  Effect.runPromise(
    Effect.gen(function* () {
      const step = yield* Schedule.toStep(egressRetrySchedule(options))
      const delays: number[] = []
      // Bounded well above any `attempts` under test so a schedule that failed
      // to terminate shows up as a wrong sequence rather than a hang.
      for (let i = 0; i < 12; i++) {
        const next = yield* Effect.result(step(Date.now(), undefined))
        if (next._tag === 'Failure') break
        delays.push(Duration.toMillis(next.success[1]))
      }
      return delays as readonly number[]
    })
  )

describe('egressRetrySchedule delay sequence', () => {
  for (const { name, options, delaysMs } of DELAY_SEQUENCES) {
    test(name, async () => {
      expect(await collectDelays(options)).toEqual(delaysMs)
    })
  }
})

/**
 * Drive `Effect.retry` with the schedule exactly as an egress call site does —
 * an always-failing effect — and report how many times it actually ran. The
 * bound is on TOTAL attempts, so `attempts: 3` is one initial call plus two
 * retries; an off-by-one in `Schedule.upTo({ times })` shows up here as 2 or 4.
 */
const countInvocationsToExhaustion = (options: Readonly<EgressRetryOptions>): Promise<number> => {
  let invocations = 0
  const program = Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(
      Effect.retry(
        Effect.suspend(() => {
          invocations += 1
          return Effect.fail('boom' as const)
        }),
        egressRetrySchedule(options)
      ).pipe(Effect.ignore)
    )
    // Each nudge is far larger than any delay the schedule can ask for, so one
    // nudge settles at least one retry; the bound just stops a hang.
    for (let i = 0; i < 20; i++) {
      yield* TestClock.adjust(Duration.minutes(10))
    }
    yield* Fiber.join(fiber)
    return invocations
  })
  return Effect.runPromise(Effect.provide(program, TestClock.layer({ warningDelay: 0 })))
}

describe('egressRetrySchedule drives Effect.retry to exactly `attempts` runs', () => {
  test.each([[1], [2], [3], [4], [5]])('attempts %i runs exactly %i times', async (n) => {
    expect(await countInvocationsToExhaustion({ attempts: n, baseDelayMs: 10 })).toBe(n)
  })

  test('the default is three total attempts', async () => {
    expect(await countInvocationsToExhaustion({})).toBe(3)
  })
})

describe('isRetryableHttpStatus', () => {
  // The transient set: a request timeout, a rate limit, and the 5xx family a
  // load balancer emits while a backend is being replaced. Adapters map an
  // unreachable peer to a synthetic 502, so DNS/refused lands here too.
  test.each([[408], [429], [500], [502], [503], [504]])('%i is retryable', (status) => {
    expect(isRetryableHttpStatus(status)).toBe(true)
  })

  // The peer telling us the request itself is wrong. Repeating it is noise —
  // and for a 401 or a 429-adjacent 403 it is how an account gets locked.
  test.each([[200], [400], [401], [403], [404], [409], [422], [501], [505]])(
    '%i is not retryable',
    (status) => {
      expect(isRetryableHttpStatus(status)).toBe(false)
    }
  )
})
