/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Deferred, Duration, Effect, Fiber, Option } from 'effect'
import {
  METERED_REFINEMENT_BUDGET,
  METERED_REQUESTER_REFINEMENT_SHARE,
  REFINEMENT_MAX_CONCURRENT,
} from '@/domain/models/process-env/ai/ai-refinement-caps'
import { makeRefinementPacing } from './refinement-pacing'

/** One server's pacing, shared by every test below (each paces an app of its own). */
const withRefinementPace = makeRefinementPacing().pace

/** A metered provider with an hour-long window, so a full window never reopens in a test. */
const METERED_ENV = { AI_PROVIDER: 'openai', AI_CHAT_RATE_WINDOW: '3600' }

const settle = Effect.forEach(Array.from({ length: 20 }), () => Effect.yieldNow, {
  discard: true,
})

describe('withRefinementPace', () => {
  test('a refinement still queued for an in-flight permit takes no window slot', async () => {
    const appId = `pacing-order-${crypto.randomUUID()}`
    const program = Effect.gen(function* () {
      const gate = yield* Deferred.make<void>()
      // Every in-flight permit held by a call that has started.
      const running = yield* Effect.forEach(Array.from({ length: REFINEMENT_MAX_CONCURRENT }), () =>
        Effect.forkChild(withRefinementPace(appId, METERED_ENV, Deferred.await(gate)))
      )
      yield* settle
      // Enough queued behind them to fill the whole window, were they counted.
      const queued = yield* Effect.forEach(
        Array.from({ length: METERED_REFINEMENT_BUDGET - REFINEMENT_MAX_CONCURRENT }),
        () => Effect.forkChild(withRefinementPace(appId, METERED_ENV, Effect.void))
      )
      yield* settle
      // They give up before ever reaching the provider.
      yield* Fiber.interruptAll(queued)
      yield* Deferred.succeed(gate, undefined)
      yield* Effect.forEach(running, Fiber.join, { discard: true })
      // Only the calls that started used the window: the next one starts at once.
      return yield* withRefinementPace(appId, METERED_ENV, Effect.succeed('started')).pipe(
        Effect.timeoutOption(Duration.seconds(2))
      )
    })
    expect(await Effect.runPromise(program)).toEqual(Option.some('started'))
  })

  test('the window still holds back calls past the budget once they have started', async () => {
    const appId = `pacing-budget-${crypto.randomUUID()}`
    const program = Effect.gen(function* () {
      yield* Effect.forEach(
        Array.from({ length: METERED_REFINEMENT_BUDGET }),
        () => withRefinementPace(appId, METERED_ENV, Effect.void),
        { concurrency: REFINEMENT_MAX_CONCURRENT, discard: true }
      )
      return yield* withRefinementPace(appId, METERED_ENV, Effect.succeed('started')).pipe(
        Effect.timeoutOption(Duration.millis(200))
      )
    })
    expect(await Effect.runPromise(program)).toEqual(Option.none())
  })
})

/** Start `count` refinements of `requesterId` at once, each ending at once. */
const startAll = (
  appId: string,
  env: Readonly<Record<string, string | undefined>>,
  count: number,
  requesterId?: string
) =>
  Effect.forEach(
    Array.from({ length: count }),
    () => withRefinementPace(appId, env, Effect.void, { requesterId }),
    { concurrency: REFINEMENT_MAX_CONCURRENT, discard: true }
  )

/** Whether one more refinement of `requesterId` starts within `ms`. */
const startsWithin = (
  appId: string,
  env: Readonly<Record<string, string | undefined>>,
  ms: number,
  requesterId?: string
) =>
  withRefinementPace(appId, env, Effect.succeed('started'), { requesterId }).pipe(
    Effect.timeoutOption(Duration.millis(ms))
  )

describe('withRefinementPace: one requester’s share', () => {
  test('past her share, Amélie’s next refinement waits while Bastien’s starts', async () => {
    const appId = `pacing-share-${crypto.randomUUID()}`
    const program = Effect.gen(function* () {
      yield* startAll(appId, METERED_ENV, METERED_REQUESTER_REFINEMENT_SHARE, 'amelie')
      const amelie = yield* startsWithin(appId, METERED_ENV, 200, 'amelie')
      const bastien = yield* startsWithin(appId, METERED_ENV, 2000, 'bastien')
      return { amelie, bastien }
    })
    expect(await Effect.runPromise(program)).toEqual({
      amelie: Option.none(),
      bastien: Option.some('started'),
    })
  })

  test('a refinement waiting for its requester’s window holds no in-flight permit', async () => {
    const appId = `pacing-permit-${crypto.randomUUID()}`
    const program = Effect.gen(function* () {
      yield* startAll(appId, METERED_ENV, METERED_REQUESTER_REFINEMENT_SHARE, 'amelie')
      // More of hers than there are permits, every one waiting on her window.
      const waiting = yield* Effect.forEach(
        Array.from({ length: REFINEMENT_MAX_CONCURRENT * 2 }),
        () =>
          Effect.forkChild(
            withRefinementPace(appId, METERED_ENV, Effect.void, { requesterId: 'amelie' })
          )
      )
      yield* settle
      // Every permit is still free: as many of Bastien's run at once as there are permits.
      const gate = yield* Deferred.make<void>()
      const started = { count: 0 }
      const bastien = yield* Effect.forEach(Array.from({ length: REFINEMENT_MAX_CONCURRENT }), () =>
        Effect.forkChild(
          withRefinementPace(
            appId,
            METERED_ENV,
            Effect.sync(() => {
              started.count += 1
            }).pipe(Effect.andThen(Deferred.await(gate))),
            { requesterId: 'bastien' }
          )
        )
      )
      yield* settle
      const runningAtOnce = started.count
      yield* Deferred.succeed(gate, undefined)
      yield* Effect.forEach(bastien, Fiber.join, { discard: true })
      yield* Fiber.interruptAll(waiting)
      return runningAtOnce
    })
    expect(await Effect.runPromise(program)).toBe(REFINEMENT_MAX_CONCURRENT)
  })

  test('a write no person made counts against the app’s budget only', async () => {
    const appId = `pacing-nobody-${crypto.randomUUID()}`
    const program = Effect.gen(function* () {
      yield* startAll(appId, METERED_ENV, METERED_REQUESTER_REFINEMENT_SHARE + 1)
      return yield* startsWithin(appId, METERED_ENV, 2000)
    })
    expect(await Effect.runPromise(program)).toEqual(Option.some('started'))
  })

  test('AI_CHAT_RATE_LIMIT=0 lifts her share and the app’s budget', async () => {
    const appId = `pacing-lifted-${crypto.randomUUID()}`
    const env = { ...METERED_ENV, AI_CHAT_RATE_LIMIT: '0' }
    const program = Effect.gen(function* () {
      yield* startAll(appId, env, METERED_REFINEMENT_BUDGET + 1, 'amelie')
      return yield* startsWithin(appId, env, 2000, 'amelie')
    })
    expect(await Effect.runPromise(program)).toEqual(Option.some('started'))
  })

  test('a local provider has no window, for a requester or the app', async () => {
    const appId = `pacing-local-${crypto.randomUUID()}`
    const env = { AI_PROVIDER: 'ollama', AI_CHAT_RATE_WINDOW: '3600' }
    const program = Effect.gen(function* () {
      yield* startAll(appId, env, METERED_REFINEMENT_BUDGET + 1, 'amelie')
      return yield* startsWithin(appId, env, 2000, 'amelie')
    })
    expect(await Effect.runPromise(program)).toEqual(Option.some('started'))
  })
})

describe('makeRefinementPacing', () => {
  test('two servers pace their refinements apart: one spending its window holds back nothing of the other', async () => {
    const appId = `pacing-servers-${crypto.randomUUID()}`
    const first = makeRefinementPacing()
    const second = makeRefinementPacing()
    const program = Effect.gen(function* () {
      yield* Effect.forEach(
        Array.from({ length: METERED_REFINEMENT_BUDGET }),
        () => first.pace(appId, METERED_ENV, Effect.void),
        { concurrency: REFINEMENT_MAX_CONCURRENT, discard: true }
      )
      const held = yield* first
        .pace(appId, METERED_ENV, Effect.succeed('started'))
        .pipe(Effect.timeoutOption(Duration.millis(200)))
      const other = yield* second
        .pace(appId, METERED_ENV, Effect.succeed('started'))
        .pipe(Effect.timeoutOption(Duration.seconds(2)))
      return { held, other }
    })
    expect(await Effect.runPromise(program)).toEqual({
      held: Option.none(),
      other: Option.some('started'),
    })
  })
})
