/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { beforeEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { DatabaseError } from '@/domain/errors/database-error'
import {
  cachedColumnExists,
  isUndefinedColumnFailure,
  retryOnceOnStaleColumns,
  withCatalogRequestCache,
} from './catalog-request-cache'
import { resetTableColumnCache } from './dialect-introspection'
import type { RawSqlRunner } from './dialect-execute'

/**
 * Unit tests for the per-request catalog memo.
 *
 * The E2E pin proves the memo SAVES a query on
 * the real read path. These prove the two properties that pin cannot reach
 * from outside a single request: that one request's answer never leaks into
 * another's, and that a schema change is never answered from before it. A leak
 * would be silent and severe — the wrong `deleted_at` answer either fails every
 * read on a table or drops the soft-delete filter and exposes deleted rows.
 *
 * No `mock.module()`: the probe is driven through an injected fake runner, per
 * `docs/infrastructure/testing/bun-test.md`.
 */

/**
 * A SQLite-shaped `pragma_table_info` runner that counts how many times it was
 * asked, and reports whichever columns it was constructed with.
 *
 * `all` (not `execute`) because `parseDatabaseDialectConfig()` resolves to
 * `sqlite` with no `DATABASE_URL` set, which is the unit-test default.
 */
const countingRunner = (
  columns: readonly string[]
): { readonly runner: RawSqlRunner; readonly calls: () => number } => {
  // The probe counter IS the observation under test, so this double is
  // deliberately stateful. (`eslint/functional` rules are off for `*.test.ts`.)
  let calls = 0
  const runner: RawSqlRunner = {
    all: () => {
      calls += 1
      return columns.map((name) => ({ name, type: 'TEXT', notnull: 0, dflt_value: null }))
    },
  }
  return { runner, calls: () => calls }
}

describe('catalog-request-cache (per-request memo)', () => {
  // The column lists beneath the memo are cached per process; each test starts
  // as a fresh boot does, after the schema initializer replaced that cache.
  beforeEach(resetTableColumnCache)

  test('answers repeated probes for the same column from ONE round-trip', async () => {
    const { runner, calls } = countingRunner(['id', 'deleted_at'])

    const answers = await withCatalogRequestCache(async () => [
      await cachedColumnExists('sqlite', runner, 'orders', 'deleted_at'),
      await cachedColumnExists('sqlite', runner, 'orders', 'deleted_at'),
      await cachedColumnExists('sqlite', runner, 'orders', 'deleted_at'),
    ])

    // The answer is unchanged — a memo that returned a different value would
    // be a correctness bug, not an optimization.
    expect(answers).toEqual([true, true, true])
    expect(calls()).toBe(1)
  })

  test('keys on the table AND the column, so a different table still probes', async () => {
    const { runner, calls } = countingRunner(['id', 'deleted_at'])

    await withCatalogRequestCache(async () => {
      expect(await cachedColumnExists('sqlite', runner, 'orders', 'deleted_at')).toBe(true)
      expect(await cachedColumnExists('sqlite', runner, 'customers', 'deleted_at')).toBe(true)
      expect(await cachedColumnExists('sqlite', runner, 'orders', 'created_by')).toBe(false)
    })

    // Two tables, two probes: `created_by` is answered from the column list
    // `orders` already returned, and answered correctly (`false`), so a memo
    // keyed on the table alone would have answered it from `deleted_at`.
    expect(calls()).toBe(2)
  })

  test('does not carry an answer across a schema change into the next request', async () => {
    // The hazard this guards: the first request sees a table WITH `deleted_at`,
    // the schema initializer then drops it, and the second sees one WITHOUT. A
    // memo outliving the change would answer `true` for both and emit
    // `WHERE deleted_at IS NULL` against a relation that has no such column,
    // failing every read on it.
    const withColumn = countingRunner(['id', 'deleted_at'])
    const withoutColumn = countingRunner(['id'])

    const first = await withCatalogRequestCache(() =>
      cachedColumnExists('sqlite', withColumn.runner, 'orders', 'deleted_at')
    )
    resetTableColumnCache() // what the schema initializer does when it finishes
    const second = await withCatalogRequestCache(() =>
      cachedColumnExists('sqlite', withoutColumn.runner, 'orders', 'deleted_at')
    )

    expect(first).toBe(true)
    expect(second).toBe(false)
    expect(withoutColumn.calls()).toBe(1)
  })

  test('does not leak between two INTERLEAVED requests', async () => {
    // Sequential requests could pass on a memo that is merely reset on entry.
    // Interleaving them proves the boxes are genuinely independent, which is
    // the property `AsyncLocalStorage` is here to provide.
    const withColumn = countingRunner(['id', 'deleted_at'])
    const withoutColumn = countingRunner(['id'])

    const [a, b] = await Promise.all([
      withCatalogRequestCache(async () => {
        const seen = await cachedColumnExists('sqlite', withColumn.runner, 'orders', 'deleted_at')
        await new Promise((resolve) => setTimeout(resolve, 5))
        return [seen, await cachedColumnExists('sqlite', withColumn.runner, 'orders', 'deleted_at')]
      }),
      withCatalogRequestCache(async () => {
        const seen = await cachedColumnExists(
          'sqlite',
          withoutColumn.runner,
          'invoices',
          'deleted_at'
        )
        await new Promise((resolve) => setTimeout(resolve, 5))
        return [
          seen,
          await cachedColumnExists('sqlite', withoutColumn.runner, 'invoices', 'deleted_at'),
        ]
      }),
    ])

    expect(a).toEqual([true, true])
    expect(b).toEqual([false, false])
    expect(withColumn.calls()).toBe(1)
    expect(withoutColumn.calls()).toBe(1)
  })

  test('outside a request, the per-process column cache answers after the first lookup', async () => {
    const { runner, calls } = countingRunner(['id', 'deleted_at'])

    expect(await cachedColumnExists('sqlite', runner, 'orders', 'deleted_at')).toBe(true)
    expect(await cachedColumnExists('sqlite', runner, 'orders', 'deleted_at')).toBe(true)
    // One probe: a scheduled run or a background listener has no request, and
    // still stops asking the catalog on every read.
    expect(calls()).toBe(1)

    resetTableColumnCache()
    expect(await cachedColumnExists('sqlite', runner, 'orders', 'deleted_at')).toBe(true)
    expect(calls()).toBe(2)
  })
})

/** A wrapped driver failure, as the read path's `wrapDatabaseError` carries it. */
const wrapped = (cause: object): DatabaseError => new DatabaseError('Failed to list', cause)

describe('retryOnceOnStaleColumns (DDL issued by another process)', () => {
  beforeEach(resetTableColumnCache)

  test('recognises an undefined column on both dialects, through the cause chain', () => {
    expect(isUndefinedColumnFailure(wrapped({ name: 'PostgresError', errno: '42703' }))).toBe(true)
    expect(
      isUndefinedColumnFailure(
        wrapped({ name: 'SQLiteError', message: 'no such column: deleted_at' })
      )
    ).toBe(true)
    expect(isUndefinedColumnFailure(wrapped({ name: 'PostgresError', errno: '42P01' }))).toBe(false)
    expect(
      isUndefinedColumnFailure(wrapped({ name: 'SQLiteError', message: 'no such table: x' }))
    ).toBe(false)
  })

  test('a read refused on a column a cached answer named is re-run once on fresh answers', async () => {
    // The process cached `deleted_at`; another process then dropped it.
    const before = countingRunner(['id', 'deleted_at'])
    const after = countingRunner(['id'])
    expect(await cachedColumnExists('sqlite', before.runner, 'orders', 'deleted_at')).toBe(true)

    let runs = 0
    const read = Effect.tryPromise({
      try: async () => {
        runs += 1
        const hasDeletedAt = await cachedColumnExists(
          'sqlite',
          after.runner,
          'orders',
          'deleted_at'
        )
        if (hasDeletedAt) throw { name: 'SQLiteError', message: 'no such column: deleted_at' }
        return 'rows'
      },
      catch: (cause) => wrapped(cause as object),
    })

    const result = await withCatalogRequestCache(() =>
      Effect.runPromise(retryOnceOnStaleColumns(read))
    )
    expect(result).toBe('rows')
    expect(runs).toBe(2)
    expect(after.calls()).toBe(1)
  })

  test('a column that is genuinely unknown fails after ONE retry, and other failures are not retried', async () => {
    let runs = 0
    const unknownColumn = Effect.suspend(() => {
      runs += 1
      return Effect.fail(wrapped({ name: 'PostgresError', errno: '42703' }))
    })
    const exit = await Effect.runPromiseExit(retryOnceOnStaleColumns(unknownColumn))
    expect(exit._tag).toBe('Failure')
    expect(runs).toBe(2)

    let otherRuns = 0
    const unreachable = Effect.suspend(() => {
      otherRuns += 1
      return Effect.fail(wrapped({ name: 'PostgresError', errno: '08006' }))
    })
    await Effect.runPromiseExit(retryOnceOnStaleColumns(unreachable))
    expect(otherRuns).toBe(1)
  })
})
