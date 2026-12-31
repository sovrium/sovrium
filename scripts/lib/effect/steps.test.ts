/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import * as Data from 'effect/Data'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import { runStep, runSteps, stepFailed } from './steps'
import type { Step } from './steps'

class ProbeFailure extends Data.TaggedError('ProbeFailure')<{ readonly why: string }> {}

/** A step that succeeds with `value` after `delayMs`. */
const ok = (name: string, value: string, delayMs = 0): Step<string, never, never> => ({
  name,
  timeout: Duration.seconds(5),
  run: delayMs === 0 ? Effect.succeed(value) : Effect.as(Effect.sleep(delayMs), value),
})

describe('runStep', () => {
  test('a step that returns a value reports it, with a duration', async () => {
    const outcome = await Effect.runPromise(runStep(ok('fine', 'v')))

    expect(outcome.name).toBe('fine')
    expect(outcome.value).toBe('v')
    expect(outcome.failure).toBeUndefined()
    expect(outcome.durationMs).toBeGreaterThanOrEqual(0)
  })

  test('a TYPED failure becomes an `error` outcome, not a thrown runner', async () => {
    const step: Step<string, ProbeFailure> = {
      name: 'typed',
      timeout: Duration.seconds(5),
      run: Effect.fail(new ProbeFailure({ why: 'declared' })),
    }

    const outcome = await Effect.runPromise(runStep(step))

    expect(outcome.value).toBeUndefined()
    expect(outcome.failure?.kind).toBe('error')
    expect(outcome.failure?.detail).toContain('declared')
  })

  test('a DEFECT (an ordinary throw) is captured with its stack', async () => {
    const step: Step<string> = {
      name: 'defect',
      timeout: Duration.seconds(5),
      run: Effect.sync(() => {
        throw new Error('boom from inside')
      }),
    }

    const outcome = await Effect.runPromise(runStep(step))

    expect(outcome.failure?.kind).toBe('defect')
    expect(outcome.failure?.detail).toContain('boom from inside')
  })

  test('a step that overruns its OWN deadline reports a timeout naming the budget', async () => {
    // The whole point of SC5: the failure names the STEP, not just the run.
    const step: Step<string> = {
      name: 'slow',
      timeout: Duration.millis(50),
      run: Effect.as(Effect.sleep(5000), 'never-arrives'),
    }

    const outcome = await Effect.runPromise(runStep(step))

    expect(outcome.value).toBeUndefined()
    expect(outcome.failure?.kind).toBe('timeout')
    if (outcome.failure?.kind !== 'timeout') return
    expect(outcome.failure.timeoutMs).toBe(50)
  })

  test('POSITIVE CONTROL: the same work UNDER its deadline is not a timeout', async () => {
    // Without this, a runner that reported `timeout` unconditionally would pass
    // the assertion above for entirely the wrong reason.
    const outcome = await Effect.runPromise(
      runStep({
        name: 'quick',
        timeout: Duration.seconds(5),
        run: Effect.as(Effect.sleep(20), 'x'),
      })
    )

    expect(outcome.failure).toBeUndefined()
    expect(outcome.value).toBe('x')
  })
})

describe('runSteps — skip routing', () => {
  const steps: readonly Step<string>[] = [
    { ...ok('A', 'a'), skipFlag: '--skip-a' },
    { ...ok('B', 'b'), skipFlag: '--skip-b' },
    ok('C', 'c'),
  ]

  test('a skipped step is DROPPED when onSkipped returns undefined (drift semantics)', async () => {
    const results = await Effect.runPromise(
      runSteps(steps, { skip: new Set(['--skip-a']), onSkipped: () => undefined })
    )

    expect(results.map((r) => r.name)).toEqual(['B', 'C'])
  })

  test('a skipped step is RECORDED when onSkipped returns a value (quality semantics)', async () => {
    const results = await Effect.runPromise(
      runSteps(steps, { skip: new Set(['--skip-a']), onSkipped: () => 'skipped' })
    )

    expect(results.map((r) => r.name)).toEqual(['A', 'B', 'C'])
    expect(results[0]?.skipped).toBe(true)
    expect(results[0]?.durationMs).toBe(0)
  })

  test('an unskippable step ignores every flag', async () => {
    const results = await Effect.runPromise(
      runSteps(steps, { skip: new Set(['--skip-a', '--skip-b']), onSkipped: () => undefined })
    )

    expect(results.map((r) => r.name)).toEqual(['C'])
  })
})

describe('runSteps — policies', () => {
  test('failFast stops at the first failing step', async () => {
    const ran: string[] = []
    const probe = (name: string, succeed: boolean): Step<string, ProbeFailure> => ({
      name,
      timeout: Duration.seconds(5),
      run: Effect.suspend(() => {
        ran.push(name)
        return succeed ? Effect.succeed(name) : Effect.fail(new ProbeFailure({ why: name }))
      }),
    })

    const results = await Effect.runPromise(
      runSteps([probe('one', true), probe('two', false), probe('three', true)], { failFast: true })
    )

    expect(ran).toEqual(['one', 'two'])
    expect(results.map((r) => r.name)).toEqual(['one', 'two'])
  })

  test('failFast also stops on a produced value that isFailure rejects', async () => {
    // A drift check that RUNS and reports drift is a successful Effect carrying
    // a bad verdict. Fail-fast has to see that, or `check-quality.ts` would run
    // the whole pipeline behind a red gate.
    const ran: string[] = []
    const probe = (name: string, verdict: string): Step<string> => ({
      name,
      timeout: Duration.seconds(5),
      run: Effect.sync(() => {
        ran.push(name)
        return verdict
      }),
    })

    await Effect.runPromise(
      runSteps([probe('one', 'ok'), probe('two', 'bad'), probe('three', 'ok')], {
        failFast: true,
        isFailure: (v) => v === 'bad',
      })
    )

    expect(ran).toEqual(['one', 'two'])
  })

  test('without failFast every step runs and every verdict is reported', async () => {
    const probe = (name: string, verdict: string): Step<string> => ({
      name,
      timeout: Duration.seconds(5),
      run: Effect.succeed(verdict),
    })

    const results = await Effect.runPromise(
      runSteps([probe('one', 'ok'), probe('two', 'bad'), probe('three', 'ok')], {
        concurrency: 8,
        isFailure: (v) => v === 'bad',
      })
    )

    expect(results.map((r) => r.name)).toEqual(['one', 'two', 'three'])
    expect(results.filter((r) => stepFailed(r, { isFailure: (v) => v === 'bad' }))).toHaveLength(1)
  })

  test('concurrency is BOUNDED — never more than N steps in flight', async () => {
    let inFlight = 0
    let peak = 0
    const probe = (name: string): Step<string> => ({
      name,
      timeout: Duration.seconds(5),
      run: Effect.gen(function* () {
        inFlight += 1
        peak = Math.max(peak, inFlight)
        yield* Effect.sleep(30)
        inFlight -= 1
        return name
      }),
    })

    const steps = Array.from({ length: 20 }, (_, i) => probe(`s${i}`))
    await Effect.runPromise(runSteps(steps, { concurrency: 4 }))

    expect(peak).toBeLessThanOrEqual(4)
    expect(peak).toBeGreaterThan(1)
  }, 20_000)

  test('a MUTATING step runs alone, after every pure-read step has settled', async () => {
    const events: string[] = []
    const read = (name: string): Step<string> => ({
      name,
      timeout: Duration.seconds(5),
      run: Effect.gen(function* () {
        events.push(`start:${name}`)
        yield* Effect.sleep(20)
        events.push(`end:${name}`)
        return name
      }),
    })
    const mutator: Step<string> = {
      name: 'writer',
      mutating: true,
      timeout: Duration.seconds(5),
      run: Effect.sync(() => {
        events.push('start:writer')
        return 'writer'
      }),
    }

    await Effect.runPromise(runSteps([read('r1'), mutator, read('r2')], { concurrency: 8 }))

    // Every read has ENDED before the mutator starts — the transient `src/`
    // writes of the generated-assets check must never overlap a reader.
    const writerAt = events.indexOf('start:writer')
    expect(events.slice(0, writerAt).filter((e) => e.startsWith('end:'))).toHaveLength(2)
  })
})
