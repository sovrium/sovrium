/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Context, Deferred, Duration, Effect, Fiber, Scheduler } from 'effect'
import { TestClock } from 'effect/testing'
import {
  BatchedReadDispatch,
  ReadBudgetExceededError,
} from '@/application/ports/services/batched-read-dispatch'
import {
  FIRST_PART_WAIT,
  SECTION_DRAW_DEADLINE,
  SECTION_DRAW_MARGIN,
  drawPagePartsWithPlan,
  type PageInParts,
  type PagePartsPlan,
} from './draw-page-parts-with-plan'
import {
  BLOCK_ONLY_HORIZON,
  DATA_BLOCK_ONLY_WAIT,
  PageDrawError,
  type PlannedReadTally,
} from './run-page-data-plan'
import type { PagePart } from './page-parts-in-order'

/** A dispatch answering every read with its path, recording admissions, reads and releases. */
const dispatchOf = ({
  refuse = false,
  held = [],
}: { readonly refuse?: boolean; readonly held?: readonly string[] } = {}) => {
  const seen = {
    admitted: [] as number[],
    read: [] as string[],
    released: [] as number[],
    unwaited: [] as (readonly string[])[],
  }
  const service: BatchedReadDispatch['Service'] = {
    admit: (reads) =>
      Effect.suspend(() => {
        seen.admitted.push(reads)
        return refuse
          ? Effect.fail(new ReadBudgetExceededError({ retryAfterSeconds: 3 }))
          : Effect.succeed({
              release: (unused: number) =>
                Effect.sync(() => {
                  seen.released.push(unused)
                  return unused
                }),
            })
      }),
    read: (path) =>
      Effect.sync(() => {
        seen.read.push(path)
      }).pipe(
        Effect.andThen(
          held.includes(path) ? Effect.never : Effect.succeed({ status: 200, body: { path } })
        )
      ),
    unknownAddress: { status: 404, body: null },
    unwaited: (keys) => Effect.sync(() => seen.unwaited.push(keys)),
  }
  return { service, seen }
}

/** A tally admitting every key, counting the distinct ones answered. */
const tallyOf = (): PlannedReadTally => {
  const sent = new Set<string>()
  return {
    made: () => true,
    answered: (named) => {
      named.forEach((key) => sent.add(key))
      return named
    },
    dispatched: () => sent.size,
  }
}

/** The keys a piece of HTML names: every `[key]` written in it. */
const keysIn = (html: string): readonly string[] =>
  [...html.matchAll(/\[([^\]]+)\]/g)].map((match) => match[1] ?? '')

interface Sent {
  readonly parts: PagePart[]
}

const planOf = (
  opened: { readonly whole: string } | PageInParts,
  options: { readonly gone?: Effect.Effect<void> } = {}
): { readonly plan: PagePartsPlan<string>; readonly sent: Sent } => {
  const sent: Sent = { parts: [] }
  const plan: PagePartsPlan<string> = {
    open: () => Effect.succeed(opened),
    wholeKeysIn: keysIn,
    keysIn,
    sectionFailed: (index) => Effect.succeed(`<failed ${String(index)}>`),
    send: (part) =>
      Effect.sync(() => {
        sent.parts.push(part)
      }),
    gone: options.gone ?? Effect.never,
  }
  return { plan, sent }
}

const A = '/api/tables/a/records'
const B = '/api/tables/b/records'
const C = '/api/tables/c/records'

/** The steps of a run's fibers its scheduler holds, not run yet. */
class QueuedSteps extends Context.Service<QueuedSteps, { readonly count: number }>()(
  'QueuedSteps'
) {}

/** Effect's own scheduler, counting the steps it was handed and has not run yet. */
const countingScheduler = () => {
  const inner = new Scheduler.MixedScheduler()
  const steps = { count: 0 }
  const scheduler: Scheduler.Scheduler = {
    executionMode: inner.executionMode,
    shouldYield: (fiber) => inner.shouldYield(fiber),
    makeDispatcher: () => {
      const dispatcher = inner.makeDispatcher()
      return {
        scheduleTask: (task, priority) => {
          steps.count += 1
          dispatcher.scheduleTask(() => {
            steps.count -= 1
            task()
          }, priority)
        },
        flush: () => dispatcher.flush(),
      }
    },
  }
  return { steps, scheduler }
}

/**
 * Yields to the other fibers until none has a step left to run, however long
 * they take: each one then waits (on a fiber, a deferred, the test clock) or
 * has ended. A promise is not seen: nothing here waits on one.
 */
const everyFiberWaits: Effect.Effect<void, never, QueuedSteps> = Effect.flatMap(
  QueuedSteps,
  (steps) =>
    steps.count === 0 ? Effect.void : Effect.andThen(Effect.yieldNow, () => everyFiberWaits)
)

/**
 * Move the test clock by `duration`, once every fiber has reached the point
 * where it waits: a sleep registered after the clock moved would never fire.
 * Done once what the move woke waits again.
 */
const advance = (duration: Duration.Input) =>
  everyFiberWaits.pipe(Effect.andThen(TestClock.adjust(duration)), Effect.andThen(everyFiberWaits))

/**
 * Run `program` under a test clock, with the dispatch provided. The clock waits
 * for the fibers it wakes before it moves on, up to `warningDelay` of real time:
 * longer than a test may last, so it never moves on without them.
 */
const underTestClock = <X, E>(
  program: Effect.Effect<X, E, BatchedReadDispatch | QueuedSteps>,
  service: BatchedReadDispatch['Service']
) => {
  const { steps, scheduler } = countingScheduler()
  return Effect.runPromise(
    program.pipe(
      Effect.provideService(BatchedReadDispatch, service),
      Effect.provideService(QueuedSteps, steps),
      Effect.provide(TestClock.layer({ warningDelay: '1 minute' }))
    ),
    { scheduler }
  )
}

describe('drawPagePartsWithPlan: a page that is not sent in parts', () => {
  test('a page answered whole is answered as a page drawn once: its keys read, the rest handed back', async () => {
    const { service, seen } = dispatchOf()
    const { plan, sent } = planOf({ whole: `<p>[${A}]</p>` })
    const outcome = await underTestClock(drawPagePartsWithPlan(3, plan, tallyOf()), service)
    expect(outcome).toEqual({
      kind: 'whole',
      page: `<p>[${A}]</p>`,
      answers: { [A]: { status: 200, body: { path: A } } },
    })
    expect(sent.parts).toEqual([])
    expect(seen.admitted).toEqual([3])
    expect(seen.released).toEqual([2])
  })

  test('a refused admission makes no read and answers an empty block', async () => {
    const { service, seen } = dispatchOf({ refuse: true })
    const { plan } = planOf({ whole: `<p>[${A}]</p>` })
    const outcome = await underTestClock(drawPagePartsWithPlan(1, plan, tallyOf()), service)
    expect(outcome).toEqual({ kind: 'whole', page: `<p>[${A}]</p>`, answers: {} })
    expect(seen.read).toEqual([])
  })

  test('a page planning nothing reserves nothing and carries no block', async () => {
    const { service, seen } = dispatchOf()
    const { plan } = planOf({ whole: '<p>plain</p>' })
    const outcome = await underTestClock(drawPagePartsWithPlan(0, plan, tallyOf()), service)
    expect(outcome).toEqual({ kind: 'whole', page: '<p>plain</p>' })
    expect(seen.admitted).toEqual([])
  })

  test('a draw that fails reaches the caller as it failed, its reservation handed back', async () => {
    const { service, seen } = dispatchOf()
    const failing: PagePartsPlan<string> = {
      ...planOf({ whole: '' }).plan,
      open: () => Effect.fail(new PageDrawError({ cause: new Error('render') })),
    }
    const outcome = await underTestClock(
      drawPagePartsWithPlan(2, failing, tallyOf()).pipe(Effect.flip),
      service
    )
    expect(outcome).toBeInstanceOf(PageDrawError)
    expect(seen.released).toEqual([2])
  })
})

describe('drawPagePartsWithPlan: a page whose sections are ready in time', () => {
  test('is handed back in one piece, in page order, each answer once', async () => {
    const { service } = dispatchOf()
    const { plan, sent } = planOf({
      segments: [`<frame>[${A}]`, `<below>[${A}][${B}]`],
      sections: [Effect.succeed(`<late>[${C}]`)],
      closing: '</main>',
    })
    const outcome = await underTestClock(drawPagePartsWithPlan(3, plan, tallyOf()), service)
    expect(outcome.kind).toBe('assembled')
    if (outcome.kind !== 'assembled') return
    expect(outcome.html).toBe(`<frame>[${A}]<late>[${C}]<below>[${A}][${B}]`)
    expect(outcome.closing).toBe('</main>')
    expect(Object.keys(outcome.answers).toSorted()).toEqual([A, B, C])
    expect(sent.parts).toEqual([])
  })
})

describe('drawPagePartsWithPlan: a page with a section that is not ready', () => {
  test('sends the frame first, then the section and what follows it, each answer in one block', async () => {
    const { service, seen } = dispatchOf()
    const program = Effect.gen(function* () {
      const release = yield* Deferred.make<string>()
      const { plan, sent } = planOf({
        segments: [`<frame>[${A}]`, `<below>[${A}][${B}]`],
        sections: [Deferred.await(release)],
        closing: '</main>',
      })
      const fiber = yield* Effect.forkChild(drawPagePartsWithPlan(3, plan, tallyOf()))
      yield* advance(FIRST_PART_WAIT)
      yield* advance(0)
      // The first part left with the frame alone: the sections below wait for the late one.
      const first = [...sent.parts]
      // Every read of the page started at once, the late section's excepted (not drawn yet).
      const readBefore = [...seen.read]
      yield* Deferred.succeed(release, `<late>[${C}][${A}]`)
      const outcome = yield* Fiber.join(fiber)
      return { outcome, first, readBefore, parts: sent.parts }
    })
    const { outcome, first, readBefore, parts } = await underTestClock(program, service)
    expect(outcome).toEqual({ kind: 'sent' })
    expect(first).toEqual([
      { html: `<frame>[${A}]`, answers: { [A]: { status: 200, body: { path: A } } }, last: false },
    ])
    expect(readBefore.toSorted()).toEqual([A, B])
    expect(parts).toHaveLength(2)
    expect(parts[1]?.html).toBe(`<late>[${C}][${A}]<below>[${A}][${B}]`)
    expect(parts[1]?.last).toBe(true)
    // `A` was carried by the first part: the second carries the two it is the first to name.
    expect(Object.keys(parts[1]?.answers ?? {}).toSorted()).toEqual([B, C])
    expect(seen.read.toSorted()).toEqual([A, B, C])
    expect(seen.released).toEqual([0])
  })

  test('a section not drawn by its deadline is sent as its failure', async () => {
    const { service } = dispatchOf()
    const program = Effect.gen(function* () {
      const { plan, sent } = planOf({
        segments: ['<frame>', '<below>'],
        sections: [Effect.never],
        closing: '',
      })
      const fiber = yield* Effect.forkChild(drawPagePartsWithPlan(0, plan, tallyOf()))
      yield* advance(FIRST_PART_WAIT)
      yield* advance(SECTION_DRAW_DEADLINE)
      yield* Fiber.join(fiber)
      return sent.parts
    })
    const parts = await underTestClock(program, service)
    expect(parts.map((part) => part.html)).toEqual(['<frame>', '<failed 0><below>'])
    expect(parts.map((part) => part.last)).toEqual([false, true])
  })

  test("a section's time follows its page's own wait, however long the guard lets it be", async () => {
    const { service } = dispatchOf()
    // A page whose wait ends at 20 s (an operator's wider idle guard).
    const pageWait = Duration.seconds(20)
    const program = Effect.gen(function* () {
      const { plan, sent } = planOf({
        segments: ['<frame>', '<below>'],
        sections: [Effect.never],
        closing: '',
      })
      const tally: PlannedReadTally = { ...tallyOf(), stopsWaiting: Effect.sleep(pageWait) }
      const fiber = yield* Effect.forkChild(drawPagePartsWithPlan(0, plan, tally))
      yield* advance(FIRST_PART_WAIT)
      // Past the fixed deadline, the section still has time: its page still waits.
      yield* advance(SECTION_DRAW_DEADLINE)
      const early = sent.parts.map((part) => part.html)
      yield* advance(
        Duration.sum(Duration.subtract(pageWait, SECTION_DRAW_DEADLINE), SECTION_DRAW_MARGIN)
      )
      yield* Fiber.join(fiber)
      return { early, parts: sent.parts }
    })
    const { early, parts } = await underTestClock(program, service)
    expect(early).toEqual(['<frame>'])
    expect(parts.map((part) => part.html)).toEqual(['<frame>', '<failed 0><below>'])
  })

  test('a reader who leaves ends the run: nothing more is sent, the reservation handed back', async () => {
    const { service, seen } = dispatchOf()
    const program = Effect.gen(function* () {
      const gone = yield* Deferred.make<void>()
      const { plan, sent } = planOf(
        { segments: [`<frame>[${A}]`, '<below>'], sections: [Effect.never], closing: '' },
        { gone: Deferred.await(gone) }
      )
      const fiber = yield* Effect.forkChild(drawPagePartsWithPlan(2, plan, tallyOf()))
      yield* advance(FIRST_PART_WAIT)
      yield* advance(0)
      yield* Deferred.succeed(gone, undefined)
      const outcome = yield* Fiber.join(fiber)
      return { outcome, parts: sent.parts }
    })
    const { outcome, parts } = await underTestClock(program, service)
    expect(outcome).toEqual({ kind: 'sent' })
    expect(parts.map((part) => part.html)).toEqual([`<frame>[${A}]`])
    expect(seen.released).toEqual([1])
  })

  test('sections arrive in page order: a later one that is ready waits for the one above it', async () => {
    const { service } = dispatchOf()
    const program = Effect.gen(function* () {
      const upper = yield* Deferred.make<string>()
      const { plan, sent } = planOf({
        segments: ['<frame>', '<middle>', '<end>'],
        sections: [Deferred.await(upper), Effect.succeed('<lower>')],
        closing: '',
      })
      const fiber = yield* Effect.forkChild(drawPagePartsWithPlan(0, plan, tallyOf()))
      yield* advance(FIRST_PART_WAIT)
      yield* advance(Duration.seconds(1))
      const before = sent.parts.map((part) => part.html)
      yield* Deferred.succeed(upper, '<upper>')
      yield* Fiber.join(fiber)
      return { before, after: sent.parts.map((part) => part.html) }
    })
    const { before, after } = await underTestClock(program, service)
    expect(before).toEqual(['<frame>'])
    expect(after).toEqual(['<frame>', '<upper><middle>', '<lower><end>'])
  })
})

/** A tally whose draw asked for `drawn` alone, under a page wait that never ends. */
const patientTally = (drawn: readonly string[]): PlannedReadTally => ({
  ...tallyOf(),
  drawNeeds: (key) => drawn.includes(key),
  stopsWaiting: Effect.never,
})

describe('drawPagePartsWithPlan: a read only a data block needs', () => {
  test('the frame leaves once its own allowance ends, never at the page wait, without the held read', async () => {
    const { service, seen } = dispatchOf({ held: [B] })
    const program = Effect.gen(function* () {
      const { plan, sent } = planOf({
        segments: [`<frame>[${A}][${B}]`, '<below>'],
        sections: [Effect.never],
        closing: '',
      })
      const fiber = yield* Effect.forkChild(drawPagePartsWithPlan(2, plan, patientTally([A])))
      // A frame drawn at once: the floor of 50 ms, then the first part's own wait.
      yield* advance(DATA_BLOCK_ONLY_WAIT)
      yield* advance(FIRST_PART_WAIT)
      yield* advance(0)
      const parts = [...sent.parts]
      yield* Fiber.interrupt(fiber)
      return parts
    })
    const parts = await underTestClock(program, service)
    expect(parts.map((part) => part.html)).toEqual([`<frame>[${A}][${B}]`])
    expect(Object.keys(parts[0]?.answers ?? {})).toEqual([A])
    // The read the frame left behind is told, so its answer is held for its island.
    expect(seen.unwaited).toEqual([[B]])
  })

  test("a part drawn past the horizon waits the floor alone, the horizon counted from the page's draw", async () => {
    const { service, seen } = dispatchOf({ held: [C] })
    const lateBy = Duration.sum(BLOCK_ONLY_HORIZON, Duration.millis(200))
    const program = Effect.gen(function* () {
      const { plan, sent } = planOf({
        segments: ['<frame>', '<below>'],
        sections: [Effect.sleep(lateBy).pipe(Effect.as(`<late>[${C}]`))],
        closing: '',
      })
      const fiber = yield* Effect.forkChild(drawPagePartsWithPlan(1, plan, patientTally([])))
      yield* advance(FIRST_PART_WAIT)
      yield* advance(Duration.subtract(lateBy, FIRST_PART_WAIT))
      yield* advance(DATA_BLOCK_ONLY_WAIT)
      yield* Fiber.join(fiber)
      return sent.parts
    })
    const parts = await underTestClock(program, service)
    expect(parts.map((part) => part.html)).toEqual(['<frame>', `<late>[${C}]<below>`])
    expect(parts[1]?.answers).toEqual({})
    expect(seen.unwaited).toEqual([[C]])
  })
})
