/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Fiber } from 'effect'
import {
  currentDbCost,
  currentDbQueryCount,
  isCatalogProbe,
  recordDbQueryIssued,
  recordDbRowsReturned,
  recordDbTransactionOpened,
  settleRunBox,
  withDbCostBox,
  withDbQueryCount,
  withFreshDbCostBox,
  type UnitDbCost,
} from './db-query-counter'

/** N unbounded-concurrency increments, each followed by a 1ms sleep. */
const makeProgram = (increments: number) =>
  Effect.all(
    Array.from({ length: increments }, () =>
      Effect.sync(() => recordDbQueryIssued()).pipe(Effect.andThen(Effect.sleep(1)))
    ),
    { concurrency: 'unbounded' }
  )

describe('db-query-counter (AsyncLocalStorage seam)', () => {
  test('is a no-op outside a counted request', () => {
    // Boot paths, cron callbacks, and background listeners run with no box:
    // recording must neither throw nor invent a context.
    expect(currentDbQueryCount()).toBe(0)
    expect(() => recordDbQueryIssued()).not.toThrow()
    expect(currentDbQueryCount()).toBe(0)
  })

  test('counts increments issued inside the box and returns the body value', async () => {
    const { value, count } = await withDbQueryCount(async () => {
      recordDbQueryIssued()
      await Promise.resolve()
      recordDbQueryIssued()
      recordDbQueryIssued()
      return 'body-result'
    })
    expect(value).toBe('body-result')
    expect(count).toBe(3)
  })

  test('adds up the rows returned inside the box, apart from the statement count', async () => {
    expect(() => recordDbRowsReturned(5)).not.toThrow()
    const { count, rows } = await withDbQueryCount(async () => {
      recordDbQueryIssued()
      recordDbRowsReturned(25)
      await Promise.resolve()
      recordDbQueryIssued()
      recordDbRowsReturned(3)
    })
    expect(count).toBe(2)
    expect(rows).toBe(28)
  })

  test('returns to zero between sequential requests', async () => {
    const first = await withDbQueryCount(async () => {
      recordDbQueryIssued()
      return currentDbQueryCount()
    })
    expect(first.count).toBe(1)
    expect(first.value).toBe(1)

    // Outside any box again: the previous request's box is unreachable.
    expect(currentDbQueryCount()).toBe(0)

    const second = await withDbQueryCount(async () => currentDbQueryCount())
    expect(second.value).toBe(0)
    expect(second.count).toBe(0)
  })

  test('does not leak across 3 interleaved concurrent requests', async () => {
    // Each simulated request issues a distinct number of increments with
    // yields between them, so the three bodies interleave on the microtask
    // queue and any cross-request leakage would corrupt at least one count.
    const request = async (increments: number): Promise<number> => {
      const { count } = await withDbQueryCount(async () => {
        for (let i = 0; i < increments; i += 1) {
          recordDbQueryIssued()
          await new Promise((resolve) => setTimeout(resolve, 1))
        }
        return undefined
      })
      return count
    }

    const [a, b, c] = await Promise.all([request(12), request(28), request(4)])
    expect([a, b, c]).toEqual([12, 28, 4])
  })

  test('propagates into Effect fiber execution (runPromise inside the box)', async () => {
    // The request path runs Effect programs via runtime.runPromise inside the
    // middleware's ALS box; increments issued from Effect steps (including
    // forked children and yields) must land in the request's box.
    const program = Effect.gen(function* () {
      yield* Effect.sync(() => recordDbQueryIssued())
      yield* Effect.yieldNow
      yield* Effect.sync(() => recordDbQueryIssued())
      const fiber = yield* Effect.forkChild(Effect.sync(() => recordDbQueryIssued()))
      yield* Effect.sleep(1)
      // Joined, not left to the sleep: a child that has not started when its
      // parent returns is interrupted and issues nothing. The sleep's timer can
      // fire before the child's first step whenever the event loop is held for
      // a millisecond after the parent resumes, as it is in a busy test process.
      yield* Fiber.join(fiber)
    })

    const { count } = await withDbQueryCount(async () => {
      await Effect.runPromise(program)
    })
    expect(count).toBe(3)
  })

  test('two concurrent Effect-running requests keep independent counts', async () => {
    const run = async (increments: number): Promise<number> => {
      const { count } = await withDbQueryCount(async () => {
        await Effect.runPromise(makeProgram(increments))
      })
      return count
    }

    const [a, b] = await Promise.all([run(7), run(11)])
    expect([a, b]).toEqual([7, 11])
  })

  describe('per-run database cost', () => {
    test('recognises catalog lookups on both dialects', () => {
      expect(isCatalogProbe('select * from information_schema.columns where table_name = $1')).toBe(
        true
      )
      expect(isCatalogProbe('SELECT oid FROM pg_catalog.pg_class')).toBe(true)
      expect(isCatalogProbe("select name from sqlite_master where type = 'table'")).toBe(true)
      expect(isCatalogProbe('SELECT name FROM sqlite_schema')).toBe(true)
      expect(isCatalogProbe("select name from pragma_table_info('contacts')")).toBe(true)
      expect(isCatalogProbe("SELECT name, hidden FROM pragma_table_xinfo('contacts')")).toBe(true)
    })

    test('does not count application statements as catalog lookups', () => {
      expect(isCatalogProbe('select "email" from "contacts" limit 1')).toBe(false)
      expect(isCatalogProbe('insert into "information_schemas_log" ("note") values ($1)')).toBe(
        false
      )
      expect(isCatalogProbe('select "pragma_table_infos" from "t"')).toBe(false)
    })

    test('does not count quoted application identifiers named like the catalog', () => {
      expect(isCatalogProbe('select * from "pg_catalog_notes" limit 1')).toBe(false)
      expect(isCatalogProbe('select "information_schema" from "notes"')).toBe(false)
      expect(isCatalogProbe('select * from "pg_catalog"')).toBe(false)
      expect(isCatalogProbe('select * from "sqlite_schema"')).toBe(false)
      expect(isCatalogProbe('select "pragma_table_info" from "t"')).toBe(false)
      expect(isCatalogProbe('select * from "notes" where "sqlite_master_id" = ?')).toBe(false)
      // The real lookups still match, whatever the spacing.
      expect(isCatalogProbe('SELECT 1 FROM information_schema . tables')).toBe(true)
      expect(isCatalogProbe('select pg_catalog.pg_get_viewdef($1)')).toBe(true)
      expect(isCatalogProbe('select name from pragma_table_xinfo ("contacts")')).toBe(true)
      expect(isCatalogProbe('select name from sqlite_master')).toBe(true)
    })

    test('counts transactions and catalog lookups beside the statements', async () => {
      const result = await withDbQueryCount(async () => {
        recordDbTransactionOpened()
        recordDbQueryIssued('select "email" from "contacts"')
        await Promise.resolve()
        recordDbQueryIssued("select name from pragma_table_xinfo('contacts')")
        recordDbQueryIssued()
      })
      expect(result.count).toBe(3)
      expect(result.transactions).toBe(1)
      expect(result.catalogProbes).toBe(1)
    })

    test('records nothing outside a box', () => {
      expect(() => recordDbTransactionOpened()).not.toThrow()
      expect(currentDbCost()).toBeUndefined()
    })

    test('withDbCostBox opens a box for work that runs outside any request', async () => {
      const snapshot = await Effect.runPromise(
        withDbCostBox(
          Effect.sync(() => {
            recordDbQueryIssued('select 1')
            recordDbTransactionOpened()
            return currentDbCost()
          })
        )
      )
      expect(snapshot).toEqual({ statements: 1, transactions: 1, catalogProbes: 0, rows: 0 })
      expect(currentDbCost()).toBeUndefined()
    })

    test('withDbCostBox keeps counting into a request box that is already open', async () => {
      const { count } = await withDbQueryCount(async () => {
        recordDbQueryIssued()
        await Effect.runPromise(withDbCostBox(Effect.sync(() => recordDbQueryIssued())))
      })
      expect(count).toBe(2)
    })

    test('withDbCostBox keeps its box across yields, sleeps and forked children', async () => {
      const snapshot = await Effect.runPromise(
        withDbCostBox(
          Effect.gen(function* () {
            yield* Effect.sync(() => recordDbQueryIssued())
            yield* Effect.yieldNow
            yield* Effect.sleep(1)
            const child = yield* Effect.forkChild(Effect.sync(() => recordDbQueryIssued()))
            yield* Fiber.join(child)
            yield* makeProgram(3)
            return currentDbCost()
          })
        )
      )
      expect(snapshot?.statements).toBe(5)
    })

    test('withDbCostBox runs under the caller span', async () => {
      const [outer, inner] = await Effect.runPromise(
        Effect.gen(function* () {
          const outerSpan = yield* Effect.currentSpan
          const innerSpan = yield* withDbCostBox(Effect.currentSpan)
          return [outerSpan, innerSpan] as const
        }).pipe(Effect.withSpan('caller'))
      )
      expect(inner.spanId).toBe(outer.spanId)
    })

    test('interrupting the caller waits for the boxed effect finalizers', async () => {
      const log: string[] = []
      const exit = await Effect.runPromiseExit(
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(
            withDbCostBox(
              Effect.never.pipe(
                Effect.onInterrupt(() =>
                  Effect.sleep(5).pipe(Effect.andThen(Effect.sync(() => log.push('released'))))
                )
              )
            )
          )
          yield* Effect.sleep(1)
          yield* Fiber.interrupt(fiber)
          log.push('caller unwound')
          return yield* Fiber.await(fiber)
        })
      )
      expect(log).toEqual(['released', 'caller unwound'])
      expect(exit._tag).toBe('Success')
    })

    test('withDbCostBox hands a failure back unchanged', async () => {
      const exit = await Effect.runPromiseExit(withDbCostBox(Effect.fail('boom' as const)))
      expect(exit._tag).toBe('Failure')
      expect(JSON.stringify(exit)).toContain('boom')
    })

    test('withFreshDbCostBox counts apart from the request around it, its runs left out', async () => {
      const ended: UnitDbCost[] = []
      const { count } = await withDbQueryCount(async () => {
        recordDbQueryIssued()
        await Effect.runPromise(
          withFreshDbCostBox(
            Effect.andThen(
              Effect.sync(() => recordDbQueryIssued('select 1')),
              // A run inside the unit: two of the three statements and the transaction are its.
              withDbCostBox(
                Effect.sync(() => {
                  recordDbTransactionOpened()
                  recordDbQueryIssued('select 2')
                  recordDbQueryIssued('select 3')
                  settleRunBox()
                })
              )
            ),
            (cost) => Effect.sync(() => ended.push(cost))
          )
        )
      })
      expect(count).toBe(1)
      expect(ended).toEqual([{ statements: 1, transactions: 0 }])
    })

    test('withFreshDbCostBox in the current box keeps a request whole that waits for the unit', async () => {
      const ended: UnitDbCost[] = []
      const { count } = await withDbQueryCount(async () => {
        recordDbQueryIssued()
        await Effect.runPromise(
          withFreshDbCostBox(
            Effect.andThen(
              Effect.sync(() => recordDbQueryIssued('select 1')),
              withDbCostBox(Effect.sync(() => (recordDbQueryIssued('select 2'), settleRunBox())))
            ),
            (cost) => Effect.sync(() => ended.push(cost)),
            true
          )
        )
      })
      expect(count).toBe(3)
      expect(ended).toEqual([{ statements: 1, transactions: 0 }])
    })

    test('a unit its request stopped waiting for counts on, in no later request', async () => {
      // A run answered `202`: forked detached in the request's box, the request
      // answers before the run's later statements, and the next request runs
      // while they are issued.
      const ended: UnitDbCost[] = []
      const resume = Promise.withResolvers<void>()
      const done = Promise.withResolvers<void>()
      const unit = withFreshDbCostBox(
        Effect.andThen(
          Effect.sync(() => recordDbQueryIssued('select before the answer')),
          Effect.andThen(
            Effect.promise(() => resume.promise),
            Effect.sync(() => {
              recordDbQueryIssued('select after the answer 1')
              recordDbQueryIssued('select after the answer 2')
            })
          )
        ),
        (cost) => Effect.sync(() => (ended.push(cost), done.resolve())),
        true
      )
      const answered = await withDbQueryCount(async () => {
        recordDbQueryIssued()
        await Effect.runPromise(
          Effect.andThen(Effect.forkDetach(unit), Effect.sleep(5)).pipe(Effect.asVoid)
        )
      })
      const later = await withDbQueryCount(async () => {
        resume.resolve()
        await done.promise
        recordDbQueryIssued()
      })
      expect(answered.count).toBe(2)
      expect(later.count).toBe(1)
      expect(ended).toEqual([{ statements: 3, transactions: 0 }])
    })

    test('withFreshDbCostBox reports its cost when the unit fails too', async () => {
      const ended: UnitDbCost[] = []
      const exit = await Effect.runPromiseExit(
        withFreshDbCostBox(
          Effect.andThen(
            Effect.sync(() => recordDbQueryIssued()),
            Effect.fail('lost' as const)
          ),
          (cost) => Effect.sync(() => ended.push(cost))
        )
      )
      expect(exit._tag).toBe('Failure')
      expect(ended).toEqual([{ statements: 1, transactions: 0 }])
    })

    test('runs side by side in one unit never count each other, and the unit counts neither', async () => {
      const ended: UnitDbCost[] = []
      const runOf = (statements: number) =>
        withDbCostBox(
          Effect.gen(function* () {
            yield* Effect.forEach(
              Array.from({ length: statements }),
              () =>
                Effect.andThen(
                  Effect.sync(() => recordDbQueryIssued()),
                  Effect.sleep(1)
                ),
              { discard: true }
            )
            return settleRunBox()?.statements
          })
        )
      const counted = await Effect.runPromise(
        withFreshDbCostBox(Effect.all([runOf(3), runOf(4)], { concurrency: 'unbounded' }), (cost) =>
          Effect.sync(() => ended.push(cost))
        )
      )
      expect(counted).toEqual([3, 4])
      expect(ended).toEqual([{ statements: 0, transactions: 0 }])
    })

    test('a run that waited for a nested run owns only its own statements', async () => {
      const ended: UnitDbCost[] = []
      const [outer, inner] = await Effect.runPromise(
        withFreshDbCostBox(
          withDbCostBox(
            Effect.gen(function* () {
              yield* Effect.sync(() => recordDbQueryIssued())
              const nested = yield* withDbCostBox(
                Effect.sync(() => {
                  recordDbQueryIssued()
                  recordDbQueryIssued()
                  recordDbRowsReturned(7)
                  return settleRunBox()
                })
              )
              return [settleRunBox(), nested] as const
            })
          ),
          (cost) => Effect.sync(() => ended.push(cost))
        )
      )
      expect(inner).toMatchObject({ statements: 2, rows: 7, own: { statements: 2, rows: 7 } })
      expect(outer).toMatchObject({ statements: 3, rows: 7, own: { statements: 1, rows: 0 } })
      expect(ended).toEqual([{ statements: 0, transactions: 0 }])
    })

    test('a snapshot carries the rows the box was handed', async () => {
      const snapshot = await Effect.runPromise(
        withDbCostBox(
          Effect.sync(() => {
            recordDbRowsReturned(12)
            return currentDbCost()
          })
        )
      )
      expect(snapshot?.rows).toBe(12)
      expect(snapshot?.statements).toBe(0)
    })
  })
})
