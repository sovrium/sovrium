/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Deferred, Duration, Effect, Fiber, Layer, Ref } from 'effect'
import { TestClock } from 'effect/testing'
import { RunHoldCheckError, holdCheckOver } from './run-hold-check-live'
import { RunHoldClock, RunHoldClockLive, noteCurrent } from './run-hold-clock'

const RUN = 'run-1'

/** What one scenario's database answers, try after try: `held`, `taken`, or `down` (it fails). */
type Answer = 'held' | 'taken' | 'down'

/**
 * A check whose run was last known current 100 s before the test clock's start
 * (past the threshold, so it asks), its database answering `answers` in turn
 * (the last one repeating), and a step that records it ran once the check says
 * it may. `cancel` cancels the run as a cancel from the console would.
 */
const scenario = (answers: readonly Answer[]) =>
  Effect.gen(function* () {
    const clock = yield* RunHoldClock
    yield* noteCurrent(clock, RUN, { monotonicMs: -100_000, wallMs: -100_000 })
    const tries = yield* Ref.make(0)
    const stepRan = yield* Ref.make(false)
    const answered = yield* Ref.make(false)
    const signalled = yield* Ref.make<readonly string[]>([])
    const cancelled = yield* Deferred.make<void>()
    const check = holdCheckOver({
      clock,
      renewOnce: () =>
        Effect.flatMap(
          Ref.getAndUpdate(tries, (n) => n + 1),
          (n) => {
            const answer = answers[Math.min(n, answers.length - 1)]
            return answer === 'down'
              ? Effect.fail(new RunHoldCheckError({ cause: new Error('connection refused') }))
              : Effect.succeed(answer === 'held')
          }
        ),
      scheduler: {
        signalCancellation: (runId) =>
          Effect.as(
            Ref.update(signalled, (ids) => [...ids, runId]),
            true
          ),
        awaitCancellation: () => Deferred.await(cancelled),
      },
    })
    const fiber = yield* Effect.forkChild(
      Effect.flatMap(check.beforeNextStep(RUN), (mayStart) =>
        Effect.andThen(
          Ref.set(answered, true),
          mayStart ? Effect.as(Ref.set(stepRan, true), true) : Effect.succeed(false)
        )
      )
    )
    yield* Effect.yieldNow
    return {
      check,
      fiber,
      answered: Ref.get(answered),
      tries: Ref.get(tries),
      stepRan: Ref.get(stepRan),
      signalled: Ref.get(signalled),
      cancel: Deferred.succeed(cancelled, undefined),
    }
  })

/** Run `program` with a fresh hold clock and a test clock. */
const run = <A>(program: Effect.Effect<A, never, RunHoldClock>) =>
  Effect.runPromise(
    program.pipe(
      Effect.provide(Layer.mergeAll(RunHoldClockLive, TestClock.layer({ warningDelay: 0 })))
    )
  )

describe('the check before a step, when its hold is current', () => {
  test('asks the database nothing', async () => {
    const result = await run(
      Effect.gen(function* () {
        const clock = yield* RunHoldClock
        yield* noteCurrent(clock, RUN, { monotonicMs: 0, wallMs: 0 })
        const tries = yield* Ref.make(0)
        const check = holdCheckOver({
          clock,
          renewOnce: () =>
            Effect.as(
              Ref.update(tries, (n) => n + 1),
              true
            ),
          scheduler: {
            signalCancellation: () => Effect.succeed(true),
            awaitCancellation: () => Effect.never,
          },
        })
        const mayStart = yield* check.beforeNextStep(RUN)
        return { mayStart, tries: yield* Ref.get(tries) }
      })
    )
    expect(result).toEqual({ mayStart: true, tries: 0 })
  })
})

describe('the check before a step, when the database cannot answer', () => {
  test('the step waits, then runs once a later try answers that the hold is still held', async () => {
    const result = await run(
      Effect.gen(function* () {
        const s = yield* scenario(['down', 'held'])
        const waiting = { tries: yield* s.tries, stepRan: yield* s.stepRan }
        yield* TestClock.adjust(Duration.seconds(1))
        const mayStart = yield* Fiber.join(s.fiber)
        return { waiting, mayStart, tries: yield* s.tries, stepRan: yield* s.stepRan }
      })
    )
    expect(result.waiting).toEqual({ tries: 1, stepRan: false })
    expect(result).toMatchObject({ mayStart: true, tries: 2, stepRan: true })
  })

  test('never stops the run, and backs off 1 s, 2 s, 4 s, 8 s, then one renewal interval', async () => {
    const result = await run(
      Effect.gen(function* () {
        const s = yield* scenario(['down'])
        const triesAfter = (seconds: number) =>
          Effect.andThen(TestClock.adjust(Duration.seconds(seconds)), s.tries)
        const seen = [
          yield* triesAfter(1),
          yield* triesAfter(2),
          yield* triesAfter(4),
          yield* triesAfter(8),
          yield* triesAfter(14),
          yield* triesAfter(1),
          yield* triesAfter(15),
        ]
        return { seen, answered: yield* s.answered, signalled: yield* s.signalled }
      })
    )
    expect(result.seen).toEqual([2, 3, 4, 5, 5, 6, 7])
    expect(result.answered).toBe(false)
    expect(result.signalled).toEqual([])
  })

  test('a later answer that the run was taken stops it, and the step never runs', async () => {
    const result = await run(
      Effect.gen(function* () {
        const s = yield* scenario(['down', 'taken'])
        yield* TestClock.adjust(Duration.seconds(1))
        const mayStart = yield* Fiber.join(s.fiber)
        return { mayStart, stepRan: yield* s.stepRan, signalled: yield* s.signalled }
      })
    )
    expect(result).toEqual({ mayStart: false, stepRan: false, signalled: [RUN] })
  })

  test('a cancel of the run ends the wait at once, the step unrun', async () => {
    const result = await run(
      Effect.gen(function* () {
        const s = yield* scenario(['down'])
        yield* s.cancel
        const mayStart = yield* Fiber.join(s.fiber)
        yield* TestClock.adjust(Duration.minutes(5))
        return { mayStart, stepRan: yield* s.stepRan, tries: yield* s.tries }
      })
    )
    expect(result).toEqual({ mayStart: false, stepRan: false, tries: 1 })
  })

  test("an interruption (the run's timeout, the server's stop) ends the wait at once", async () => {
    const result = await run(
      Effect.gen(function* () {
        const s = yield* scenario(['down'])
        yield* Fiber.interrupt(s.fiber)
        yield* TestClock.adjust(Duration.minutes(5))
        return { stepRan: yield* s.stepRan, tries: yield* s.tries }
      })
    )
    expect(result).toEqual({ stepRan: false, tries: 1 })
  })
})

describe('the check before a step, when the database answers at once', () => {
  test('a hold still held lets the step run and resets the clock: the next step asks nothing', async () => {
    const result = await run(
      Effect.gen(function* () {
        const s = yield* scenario(['held'])
        const first = yield* Fiber.join(s.fiber)
        yield* TestClock.adjust(Duration.seconds(30))
        const next = yield* s.check.beforeNextStep(RUN)
        return { first, next, tries: yield* s.tries, stepRan: yield* s.stepRan }
      })
    )
    expect(result).toEqual({ first: true, next: true, tries: 1, stepRan: true })
  })

  test('a run taken is stopped as before, its step unrun', async () => {
    const result = await run(
      Effect.gen(function* () {
        const s = yield* scenario(['taken'])
        const mayStart = yield* Fiber.join(s.fiber)
        return { mayStart, stepRan: yield* s.stepRan, signalled: yield* s.signalled }
      })
    )
    expect(result).toEqual({ mayStart: false, stepRan: false, signalled: [RUN] })
  })
})

/**
 * A check over a fresh clock whose database answers `answer` to every try,
 * counting the tries and the runs it stopped.
 */
const admissionScenario = (answer: 'held' | 'taken') =>
  Effect.gen(function* () {
    const clock = yield* RunHoldClock
    const tries = yield* Ref.make(0)
    const signalled = yield* Ref.make<readonly string[]>([])
    const check = holdCheckOver({
      clock,
      renewOnce: () =>
        Effect.as(
          Ref.update(tries, (n) => n + 1),
          answer === 'held'
        ),
      scheduler: {
        signalCancellation: (runId) =>
          Effect.as(
            Ref.update(signalled, (ids) => [...ids, runId]),
            true
          ),
        awaitCancellation: () => Effect.never,
      },
    })
    /** The run admitted now: the instant read before its hold is written, noted once it landed. */
    const admit = Effect.flatMap(check.holdWriteStarts, (note) => note(RUN))
    return { check, admit, tries: Ref.get(tries), signalled: Ref.get(signalled) }
  })

describe("the check before a run's first step, counted from its admission", () => {
  test('both clocks past the threshold since admission: the first step asks once', async () => {
    const result = await run(
      Effect.gen(function* () {
        const s = yield* admissionScenario('held')
        yield* s.admit
        yield* TestClock.adjust(Duration.seconds(50))
        const mayStart = yield* s.check.beforeNextStep(RUN)
        return { mayStart, tries: yield* s.tries }
      })
    )
    expect(result).toEqual({ mayStart: true, tries: 1 })
  })

  test('past the threshold, an answer that the run was taken stops it before its first step', async () => {
    const result = await run(
      Effect.gen(function* () {
        const s = yield* admissionScenario('taken')
        yield* s.admit
        yield* TestClock.adjust(Duration.seconds(50))
        const mayStart = yield* s.check.beforeNextStep(RUN)
        return { mayStart, tries: yield* s.tries, signalled: yield* s.signalled }
      })
    )
    expect(result).toEqual({ mayStart: false, tries: 1, signalled: [RUN] })
  })

  test('a first step within the threshold of its admission asks nothing', async () => {
    const result = await run(
      Effect.gen(function* () {
        const s = yield* admissionScenario('held')
        yield* s.admit
        yield* TestClock.adjust(Duration.seconds(30))
        const mayStart = yield* s.check.beforeNextStep(RUN)
        return { mayStart, tries: yield* s.tries }
      })
    )
    expect(result).toEqual({ mayStart: true, tries: 0 })
  })

  test('a wall clock set back after admission never hides what the monotonic clock counted', async () => {
    const result = await run(
      Effect.gen(function* () {
        const s = yield* admissionScenario('held')
        yield* s.admit
        yield* TestClock.setTime(-3_600_000) // the wall clock goes back an hour; the monotonic one stays
        yield* TestClock.adjust(Duration.seconds(50))
        const mayStart = yield* s.check.beforeNextStep(RUN)
        return { mayStart, tries: yield* s.tries }
      })
    )
    expect(result).toEqual({ mayStart: true, tries: 1 })
  })

  test('an older reading noted after admission never moves its instant back', async () => {
    const result = await run(
      Effect.gen(function* () {
        const s = yield* admissionScenario('held')
        const older = yield* s.check.holdWriteStarts // read at 0 s
        yield* TestClock.adjust(Duration.seconds(10))
        yield* s.admit // admitted at 10 s
        yield* older(RUN) // the reading taken at 0 s lands last
        yield* TestClock.adjust(Duration.seconds(40)) // 40 s after admission, 50 s after the older one
        const mayStart = yield* s.check.beforeNextStep(RUN)
        return { mayStart, tries: yield* s.tries }
      })
    )
    expect(result).toEqual({ mayStart: true, tries: 0 })
  })

  test('a run never noted at admission is counted from the first sight of it, as before', async () => {
    const result = await run(
      Effect.gen(function* () {
        const s = yield* admissionScenario('held')
        yield* TestClock.adjust(Duration.seconds(50))
        const first = yield* s.check.beforeNextStep(RUN)
        yield* TestClock.adjust(Duration.seconds(30))
        const next = yield* s.check.beforeNextStep(RUN)
        return { first, next, tries: yield* s.tries }
      })
    )
    expect(result).toEqual({ first: true, next: true, tries: 0 })
  })
})
