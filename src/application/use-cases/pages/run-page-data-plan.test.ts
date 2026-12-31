/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Duration, Effect, Fiber } from 'effect'
import { TestClock } from 'effect/testing'
import {
  BatchedReadDispatch,
  BatchedReadDispatchError,
  ReadBudgetExceededError,
  type BatchedReadAnswer,
} from '@/application/ports/services/batched-read-dispatch'
import { DEFAULT_PAGE_READ_WAIT_MS } from '@/domain/models/process-env/page-read-wait'
import {
  PAGE_DATA_PLAN_DEADLINE,
  PAGE_DATA_PLAN_MAX_READS,
  PageDrawError,
  admitPageDataPlan,
  drawPageWithPlan,
  answerAdmittedReads,
  BLOCK_ONLY_HORIZON,
  DATA_BLOCK_ONLY_WAIT,
  blockOnlyAllowance,
  isCarriedAnswer,
  isCarriedStatus,
  plannedKeysToRun,
  runPageDataPlan,
} from './run-page-data-plan'

/** A planned answer of `status` to the read `key` names. */
const answer = (key: string, status: number) => ({ key, status, body: {} })

/** A dispatch answering each path by `answer`, recording admissions and reads. */
const dispatchOf = (
  answer: (path: string) => Effect.Effect<BatchedReadAnswer, BatchedReadDispatchError>,
  { refuse = false }: { readonly refuse?: boolean } = {}
) => {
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
      Effect.suspend(() => {
        seen.read.push(path)
        return answer(path)
      }),
    unknownAddress: { status: 404, body: null },
    unwaited: (keys) => Effect.sync(() => seen.unwaited.push(keys)),
  }
  return { service, seen }
}

const run = (
  keys: readonly string[],
  service: BatchedReadDispatch['Service'],
  systemEndpoints?: ReadonlySet<string>
) =>
  Effect.runPromise(
    runPageDataPlan(keys, systemEndpoints).pipe(Effect.provideService(BatchedReadDispatch, service))
  )

const ok = (body: unknown) => Effect.succeed({ status: 200, body })

describe('runPageDataPlan: the admission and its cap', () => {
  test('admits the distinct planned reads once, before any read runs', async () => {
    const { service, seen } = dispatchOf(() => ok({ records: [] }))
    const keys = ['/api/tables/a/records', '/api/tables/b/aggregate', '/api/tables/a/records']
    const { answers } = await run(keys, service)
    expect(seen.admitted).toEqual([2])
    expect(Object.keys(answers)).toEqual(['/api/tables/a/records', '/api/tables/b/aggregate'])
  })

  test('a refused admission runs no read and yields an empty block', async () => {
    const { service, seen } = dispatchOf(() => ok({}), { refuse: true })
    const { answers } = await run(['/api/tables/a/records'], service)
    expect(answers).toEqual({})
    expect(seen.read).toEqual([])
  })

  test('a page planning more than 50 reads admits and runs the first 50 in page order', async () => {
    const { service, seen } = dispatchOf(() => ok({}))
    const keys = Array.from({ length: 60 }, (_, n) => `/api/tables/t${String(n)}/records`)
    await run(keys, service)
    expect(PAGE_DATA_PLAN_MAX_READS).toBe(50)
    expect(seen.admitted).toEqual([50])
    expect(seen.read.toSorted()).toEqual(keys.slice(0, 50).toSorted())
  })

  test('a page with no plannable key admits nothing', async () => {
    const { service, seen } = dispatchOf(() => ok({}))
    const { answers } = await run(['/api/auth/get-session', '/api/admin/overview'], service)
    expect(answers).toEqual({})
    expect(seen.admitted).toEqual([])
  })

  test('a system endpoint the config declares is plannable, any other is not', () => {
    const declared = new Set(['/api/admin/overview'])
    expect(plannedKeysToRun(['/api/admin/overview', '/api/admin/users'], declared)).toEqual([
      '/api/admin/overview',
    ])
  })
})

describe('runPageDataPlan: a refusal is an answer', () => {
  test('carries a 4xx other than 429 byte for byte; leaves out a 429, a 5xx and a redirect', async () => {
    const statuses: Record<string, number> = {
      '/api/tables/hidden/records': 404,
      '/api/tables/bad/records': 400,
      '/api/tables/budget/records': 429,
      '/api/tables/broken/records': 500,
      '/api/tables/moved/records': 302,
    }
    const { service } = dispatchOf((path) =>
      Effect.succeed({ status: statuses[path] ?? 200, body: { error: 'Not Found', path } })
    )
    const { answers } = await run(Object.keys(statuses), service)
    expect(answers).toEqual({
      '/api/tables/hidden/records': {
        status: 404,
        body: { error: 'Not Found', path: '/api/tables/hidden/records' },
      },
      '/api/tables/bad/records': {
        status: 400,
        body: { error: 'Not Found', path: '/api/tables/bad/records' },
      },
    })
    expect([200, 204, 404, 400, 403].map(isCarriedStatus)).toEqual([true, true, true, true, true])
    expect([429, 500, 503, 302, 304].map(isCarriedStatus)).toEqual([
      false,
      false,
      false,
      false,
      false,
    ])
  })

  test('a read model’s refused param is left out; its 404 and a table’s 400 are carried', () => {
    expect(isCarriedAnswer(answer('/api/read-models/unpaid?client=abc', 400))).toBe(false)
    expect(isCarriedAnswer(answer('/api/read-models/unpaid', 404))).toBe(true)
    expect(isCarriedAnswer(answer('/api/read-models/unpaid', 200))).toBe(true)
    expect(isCarriedAnswer(answer('/api/tables/deals/records?sort=x', 400))).toBe(true)
    expect(isCarriedAnswer(answer('/api/read-models/unpaid', 503))).toBe(false)
  })

  test('leaves out a read whose dispatch failed', async () => {
    const { service } = dispatchOf((path) =>
      path === '/api/tables/a/records'
        ? Effect.fail(new BatchedReadDispatchError({ cause: new Error('gone') }))
        : ok({ records: [] })
    )
    const { answers } = await run(['/api/tables/a/records', '/api/tables/b/records'], service)
    expect(Object.keys(answers)).toEqual(['/api/tables/b/records'])
  })
})

describe('runPageDataPlan: independence and the deadline', () => {
  test('with the first read held, the others are answered and carried; the held one is left out at the deadline and its late answer discarded', async () => {
    const interrupted = { held: false }
    const { service } = dispatchOf((path) =>
      path === '/api/tables/held/records'
        ? Effect.never.pipe(
            Effect.onInterrupt(() =>
              Effect.sync(() => {
                interrupted.held = true
              })
            )
          )
        : ok({ records: [{ id: 1 }] })
    )
    const program = Effect.gen(function* () {
      const fiber = yield* runPageDataPlan([
        '/api/tables/held/records',
        '/api/tables/a/records',
        '/api/tables/b/aggregate',
      ]).pipe(Effect.provideService(BatchedReadDispatch, service), Effect.forkChild)
      yield* TestClock.adjust(PAGE_DATA_PLAN_DEADLINE)
      return yield* Fiber.join(fiber)
    })
    const { answers } = await Effect.runPromise(
      Effect.provide(program, TestClock.layer({ warningDelay: 0 }))
    )
    expect(Object.keys(answers)).toEqual(['/api/tables/a/records', '/api/tables/b/aggregate'])
    expect(interrupted.held).toBe(true)
  })

  test("the page's own wait, when it hands one, ends the plan's wait in place of the deadline", async () => {
    const { service } = dispatchOf((path) =>
      path === '/api/tables/held/records' ? Effect.never : ok({ records: [{ id: 1 }] })
    )
    const { answers } = await provided(
      answerAdmittedReads(['/api/tables/held/records', '/api/tables/a/records'], Effect.void),
      service
    )
    // Stopped at once: neither read waited for, the ready one included only if already answered.
    expect(Object.keys(answers)).not.toContain('/api/tables/held/records')
  })

  test('a held read only the data block needs is left out once its short wait ends, while the page would still wait for its draw', async () => {
    const { service, seen } = dispatchOf((path) =>
      path === '/api/tables/board/records' ? Effect.never : ok({ records: [{ id: 1 }] })
    )
    const program = Effect.gen(function* () {
      const fiber = yield* answerAdmittedReads(
        ['/api/tables/board/records', '/api/tables/grid/records'],
        Effect.never,
        {
          drawNeeds: (key) => key === '/api/tables/grid/records',
          allowance: blockOnlyAllowance(Duration.zero),
        }
      ).pipe(Effect.provideService(BatchedReadDispatch, service), Effect.forkChild)
      yield* TestClock.adjust(DATA_BLOCK_ONLY_WAIT)
      return yield* Fiber.join(fiber)
    })
    const { answers } = await Effect.runPromise(
      Effect.provide(program, TestClock.layer({ warningDelay: 0 }))
    )
    // The page arrives past the block-only wait, though its own wait never ends.
    expect(Object.keys(answers)).toEqual(['/api/tables/grid/records'])
    // The read it stopped waiting for is told, and only it: its answer is held for its island.
    expect(seen.unwaited).toEqual([['/api/tables/board/records']])
  })

  test('a held block-only read is told the moment its short wait ends, while a read the draw needs still runs', async () => {
    const { service, seen } = dispatchOf((path) =>
      path === '/api/tables/board/records'
        ? Effect.never
        : Effect.sleep(Duration.seconds(5)).pipe(Effect.andThen(ok({ records: [] })))
    )
    const program = Effect.gen(function* () {
      const fiber = yield* answerAdmittedReads(
        ['/api/tables/board/records', '/api/tables/grid/records'],
        Effect.never,
        {
          drawNeeds: (key) => key === '/api/tables/grid/records',
          allowance: blockOnlyAllowance(Duration.zero),
        }
      ).pipe(Effect.provideService(BatchedReadDispatch, service), Effect.forkChild)
      yield* TestClock.adjust(DATA_BLOCK_ONLY_WAIT)
      // The drawn read has not answered yet; a board read settling now must find itself told.
      const toldBeforeTheDraw = [...seen.unwaited]
      yield* TestClock.adjust(Duration.seconds(5))
      yield* Fiber.join(fiber)
      return toldBeforeTheDraw
    })
    const toldBeforeTheDraw = await Effect.runPromise(
      Effect.provide(program, TestClock.layer({ warningDelay: 0 }))
    )
    expect(toldBeforeTheDraw).toEqual([['/api/tables/board/records']])
    expect(seen.unwaited).toEqual([['/api/tables/board/records']])
  })

  test('a page whose reads were all in time tells the dispatch nothing', async () => {
    const { service, seen } = dispatchOf(() => ok({ records: [] }))
    await Effect.runPromise(
      answerAdmittedReads(['/api/tables/board/records', '/api/tables/grid/records'], Effect.never, {
        drawNeeds: (key) => key === '/api/tables/grid/records',
        allowance: blockOnlyAllowance(Duration.zero),
      }).pipe(Effect.provideService(BatchedReadDispatch, service))
    )
    expect(seen.unwaited).toEqual([])
  })

  test('a read the draw needs is waited for to the page wait, past the block-only wait', async () => {
    const { service } = dispatchOf((path) =>
      path === '/api/tables/grid/records'
        ? Effect.sleep(Duration.sum(DATA_BLOCK_ONLY_WAIT, Duration.millis(10))).pipe(
            Effect.andThen(ok({ records: [] }))
          )
        : ok({ records: [] })
    )
    const program = Effect.gen(function* () {
      const fiber = yield* answerAdmittedReads(
        ['/api/tables/grid/records'],
        Effect.sleep(PAGE_DATA_PLAN_DEADLINE),
        { drawNeeds: () => true, allowance: blockOnlyAllowance(Duration.zero) }
      ).pipe(Effect.provideService(BatchedReadDispatch, service), Effect.forkChild)
      yield* TestClock.adjust(Duration.sum(DATA_BLOCK_ONLY_WAIT, Duration.millis(10)))
      return yield* Fiber.join(fiber)
    })
    const { answers } = await Effect.runPromise(
      Effect.provide(program, TestClock.layer({ warningDelay: 0 }))
    )
    expect(Object.keys(answers)).toEqual(['/api/tables/grid/records'])
  })

  test('a read only the data block needs is given as long past the draw as the draw took', async () => {
    const drewFor = Duration.millis(400)
    const { service } = dispatchOf((path) =>
      path === '/api/tables/board/records'
        ? Effect.sleep(Duration.millis(300)).pipe(Effect.andThen(ok({ records: [] })))
        : ok({ records: [] })
    )
    const program = Effect.gen(function* () {
      const fiber = yield* answerAdmittedReads(['/api/tables/board/records'], Effect.never, {
        drawNeeds: () => false,
        allowance: blockOnlyAllowance(drewFor),
      }).pipe(Effect.provideService(BatchedReadDispatch, service), Effect.forkChild)
      yield* TestClock.adjust(drewFor)
      return yield* Fiber.join(fiber)
    })
    const { answers } = await Effect.runPromise(
      Effect.provide(program, TestClock.layer({ warningDelay: 0 }))
    )
    // Past the 50 ms floor, but within the draw's own time: it rides in the document.
    expect(Object.keys(answers)).toEqual(['/api/tables/board/records'])
  })

  test('a read only the data block needs is left out at the horizon, never as long again as a slow draw', async () => {
    // A draw of 3 s: as long again would be 3 s more; the horizon leaves the floor.
    const drewFor = Duration.seconds(3)
    const { service } = dispatchOf((path) =>
      path === '/api/tables/board/records'
        ? Effect.sleep(Duration.millis(100)).pipe(Effect.andThen(ok({ records: [] })))
        : ok({ records: [] })
    )
    const program = Effect.gen(function* () {
      const fiber = yield* answerAdmittedReads(['/api/tables/board/records'], Effect.never, {
        drawNeeds: () => false,
        allowance: blockOnlyAllowance(drewFor),
      }).pipe(Effect.provideService(BatchedReadDispatch, service), Effect.forkChild)
      yield* TestClock.adjust(DATA_BLOCK_ONLY_WAIT)
      return yield* Fiber.join(fiber)
    })
    const { answers } = await Effect.runPromise(
      Effect.provide(program, TestClock.layer({ warningDelay: 0 }))
    )
    expect(Object.keys(answers)).toEqual([])
  })

  test("the plan's deadline is the page's default wait for its reads", () => {
    expect(Duration.toMillis(PAGE_DATA_PLAN_DEADLINE)).toBe(DEFAULT_PAGE_READ_WAIT_MS)
  })
})

const provided = <A, E>(
  program: Effect.Effect<A, E, BatchedReadDispatch>,
  service: BatchedReadDispatch['Service']
) => Effect.runPromise(program.pipe(Effect.provideService(BatchedReadDispatch, service)))

describe('admitPageDataPlan and answerAdmittedReads: the budget before any read', () => {
  test('the admission spends the reads and makes none of them', async () => {
    const { service, seen } = dispatchOf(() => ok({}))
    expect(await provided(admitPageDataPlan(3), service)).toBeDefined()
    expect(seen.admitted).toEqual([3])
    expect(seen.read).toEqual([])
  })

  test('a spent budget is refused, and nothing is read', async () => {
    const { service, seen } = dispatchOf(() => ok({}), { refuse: true })
    expect(await provided(admitPageDataPlan(3), service)).toBeUndefined()
    expect(seen.read).toEqual([])
  })

  test('a page planning no read admits nothing and asks nothing of the budget', async () => {
    const { service, seen } = dispatchOf(() => ok({}))
    expect(await provided(admitPageDataPlan(0), service)).toBeDefined()
    expect(seen.admitted).toEqual([])
  })

  test('answering the admitted reads spends nothing more', async () => {
    const { service, seen } = dispatchOf(() => ok({ records: [] }))
    const { answers } = await provided(answerAdmittedReads(['/api/tables/a/records']), service)
    expect(seen.admitted).toEqual([])
    expect(Object.keys(answers)).toEqual(['/api/tables/a/records'])
  })
})

/** A tally of a render's planned reads, as the runner keeps it: the first `bound` keys asked. */
const tallyOf = (bound: number) => {
  const asked = new Set<string>()
  const sent = new Set<string>()
  return {
    made: (key: string) => {
      if (asked.has(key)) return true
      if (asked.size >= bound) return false
      asked.add(key)
      return true
    },
    answered: (named: readonly string[]) => {
      const keys = named.filter((key) => asked.has(key))
      keys.forEach((key) => sent.add(key))
      return keys
    },
    dispatched: () => new Set([...asked, ...sent]).size,
  }
}

/** A page that asks `keys` of its render and names those it was allowed in its HTML. */
const pageAsking = (keys: readonly string[]) => {
  const draws = { count: 0 }
  return {
    draws,
    plan: {
      draw: (made: (key: string) => boolean) =>
        Effect.sync(() => {
          draws.count += 1
          return keys.filter((key) => made(key))
        }),
      keysIn: (page: readonly string[]) => page,
    },
  }
}

const tablesKeys = (n: number) =>
  Array.from({ length: n }, (_, i) => `/api/tables/t${String(i)}/records`)

describe('drawPageWithPlan: drawn once, refunded', () => {
  test('admitted: drawn once, the bound reserved first, the reads it did not make handed back', async () => {
    const { service, seen } = dispatchOf(() => ok({}))
    const { plan, draws } = pageAsking(tablesKeys(5))
    const { answers } = await provided(drawPageWithPlan(12, plan, tallyOf(12)), service)
    expect(draws.count).toBe(1)
    expect(seen.admitted).toEqual([12])
    expect(seen.released).toEqual([7])
    expect(Object.keys(answers ?? {})).toHaveLength(5)
  })

  test('refused: drawn once with no planned read, an empty block, nothing handed back', async () => {
    const { service, seen } = dispatchOf(() => ok({}), { refuse: true })
    const { plan, draws } = pageAsking(tablesKeys(3))
    const { page, answers } = await provided(drawPageWithPlan(3, plan, tallyOf(3)), service)
    expect(draws.count).toBe(1)
    expect(page).toEqual([])
    expect(answers).toEqual({})
    expect(seen.read).toEqual([])
    expect(seen.released).toEqual([])
  })

  test('a page asking more than its bound makes the first ones, and hands back nothing', async () => {
    const { service, seen } = dispatchOf(() => ok({}))
    const { plan } = pageAsking(tablesKeys(4))
    const { page } = await provided(drawPageWithPlan(2, plan, tallyOf(2)), service)
    expect(page).toEqual(tablesKeys(2))
    expect(seen.released).toEqual([0])
  })

  test('a failed read stays spent: a read counts once dispatched, whatever its answer', async () => {
    const { service, seen } = dispatchOf(() =>
      Effect.fail(new BatchedReadDispatchError({ cause: 'x' }))
    )
    const { plan } = pageAsking(tablesKeys(2))
    const { answers } = await provided(drawPageWithPlan(6, plan, tallyOf(6)), service)
    expect(answers).toEqual({})
    expect(seen.released).toEqual([4])
  })

  test('a draw that fails still hands back what it did not use, and fails as it failed', async () => {
    const { service, seen } = dispatchOf(() => ok({}))
    const tally = tallyOf(5)
    const plan = {
      draw: (made: (key: string) => boolean) =>
        Effect.suspend(() => {
          made('/api/tables/a/records')
          return Effect.fail(new PageDrawError({ cause: 'boom' }))
        }),
      keysIn: (page: readonly string[]) => page,
    }
    const exit = await Effect.runPromiseExit(
      drawPageWithPlan(5, plan, tally).pipe(Effect.provideService(BatchedReadDispatch, service))
    )
    expect(exit._tag).toBe('Failure')
    expect(seen.released).toEqual([4])
  })

  test('an interrupted draw still hands back what it did not use', async () => {
    const { service, seen } = dispatchOf(() => ok({}))
    const plan = {
      draw: (made: (key: string) => boolean) =>
        Effect.suspend(() => {
          made('/api/tables/a/records')
          return Effect.never
        }),
      keysIn: (page: readonly string[]) => page,
    }
    const fiber = Effect.runFork(
      drawPageWithPlan(3, plan, tallyOf(3)).pipe(
        Effect.provideService(BatchedReadDispatch, service)
      )
    )
    await Effect.runPromise(Effect.yieldNow)
    await Effect.runPromise(Fiber.interrupt(fiber))
    expect(seen.released).toEqual([2])
  })

  test('a page whose bound is 0 is drawn once and admits nothing', async () => {
    const { service, seen } = dispatchOf(() => ok({}))
    const { plan, draws } = pageAsking(tablesKeys(2))
    const result = await provided(drawPageWithPlan(0, plan, tallyOf(0)), service)
    expect(draws.count).toBe(1)
    expect(result.answers).toBeUndefined()
    expect(seen.admitted).toEqual([])
  })

  test('a page the app’s own build writes admits nothing and still makes its reads', async () => {
    const { service, seen } = dispatchOf(() => ok({}))
    const { plan, draws } = pageAsking(tablesKeys(2))
    const { answers } = await provided(
      drawPageWithPlan(4, plan, tallyOf(4), { exempt: true }),
      service
    )
    expect(draws.count).toBe(1)
    expect(seen.admitted).toEqual([])
    expect(Object.keys(answers ?? {})).toHaveLength(2)
  })
})

const allowanceFor = (drewForMs: number, sinceDrawStartedMs?: number): number =>
  Duration.toMillis(
    blockOnlyAllowance(
      Duration.millis(drewForMs),
      sinceDrawStartedMs === undefined ? undefined : Duration.millis(sinceDrawStartedMs)
    )
  )

describe('blockOnlyAllowance: how long past its draw a page waits for a read only a data block needs', () => {
  test.each([
    [0, 50],
    [50, 50],
    [200, 200],
    [500, 500],
    [999, 50],
    [1000, 50],
    [3000, 50],
  ])('a page drawn whole in %d ms waits %d ms more', (drewFor, waits) => {
    expect(allowanceFor(drewFor)).toBe(waits)
  })

  test('the wait peaks at half the horizon, for a draw of half the horizon', () => {
    const peak = Duration.toMillis(BLOCK_ONLY_HORIZON) / 2
    const waits = [0, 100, 250, 400, 499, 500, 501, 600, 750, 999].map((ms) => allowanceFor(ms))
    expect(Math.max(...waits)).toBe(peak)
  })

  test('a page never arrives past its draw plus the floor, or past the horizon', () => {
    const late = [0, 50, 300, 500, 700, 999, 1000, 3000].filter(
      (drewFor) =>
        drewFor + allowanceFor(drewFor) >
        Math.max(Duration.toMillis(BLOCK_ONLY_HORIZON), drewFor + 50)
    )
    expect(late).toEqual([])
  })

  test("a part drawn late in a page sent in parts counts the horizon from the page's draw", () => {
    // The frame drew in 200 ms: 200 ms more. A part ready 900 ms in: 100 ms left.
    expect(allowanceFor(200, 200)).toBe(200)
    expect(allowanceFor(900, 900)).toBe(100)
    // A part ready 1.2 s into the page: the floor alone.
    expect(allowanceFor(300, 1200)).toBe(50)
    expect(allowanceFor(1200, 1200)).toBe(50)
  })
})
