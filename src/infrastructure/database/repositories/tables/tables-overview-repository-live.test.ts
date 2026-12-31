/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database as BunSqlite } from 'bun:sqlite'
import { describe, test, expect, beforeAll, beforeEach, afterAll } from 'bun:test'
import { sql } from 'drizzle-orm'
import { Effect, Layer } from 'effect'
import { TablesOverviewRepository } from '@/application/ports/repositories/tables/tables-overview-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { buildTablesOverview } from '@/application/use-cases/admin/tables-overview'
import {
  NEUTRAL_REACH,
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import * as realDbModule from '@/infrastructure/database/drizzle/db'
import { resetDbCache } from '@/infrastructure/database/drizzle/db'
import { Database, dialectOf, unownedDatabase } from '@/infrastructure/database/drizzle/layer'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { buildTablePrimaryKeyTypesMap } from '@/infrastructure/database/table-operations/column-generators'
import { generateCreateTableSQL } from '@/infrastructure/database/table-operations/create-table-sql'
import { TablesOverviewRepositoryLive } from './tables-overview-repository-live'
import type { PeriodPreset } from '@/domain/models/api/admin/envelope/period-preset'
import type { App } from '@/domain/models/app'
import type { Table } from '@/domain/models/app/tables'

/**
 * Connection-pool safety test for `GET /api/admin/tables/overview`.
 *
 * WHAT THIS TEST ASSERTS — the query-count BOUND, not the wall clock.
 * `buckets`, a display-grid choice made per request from a query-string preset,
 * must not be a MULTIPLIER on database work: widening the series grid must not
 * widen the query fan-out, or one request could hold the whole PostgreSQL pool.
 * A latency assertion would not show it on SQLite, which has no connection pool
 * to exhaust. The query count is dialect-independent and deterministic.
 *
 * HOW IT COUNTS — `bun:sqlite`'s `Database.prototype.query`/`prepare` are
 * wrapped for the duration of the measured call, and the STATEMENT each one
 * returns is wrapped in turn so that its executing methods (`all` / `get` /
 * `run` / `values`) are what increments the counter. Deliberately NOT
 * `mock.module()`: that contaminates Bun's process-global module cache for
 * every other test file in the run and survives `mock.restore()` (see CLAUDE.md
 * § Unit Test Mocking).
 *
 * ## Why EXECUTIONS and not statement creations
 *
 * Drizzle's `SQLiteAsyncDatabase.all()` (`sqlite-core/async/db.js`) builds a
 * prepared query and then, on the SYNC result path that `bun-sqlite` takes,
 * discards it and falls through to `session.objects(sequel)`, which prepares
 * the same SQL a second time. Both land on `client.query(sql)`, bun's CACHED
 * entry point, so the second call returns the identical Statement and performs
 * no second SQLite preparation: no extra database work exists to bound.
 * Counting executions keeps a 1:1 correspondence with database work.
 *
 * ## Why NOT distinct SQL texts
 *
 * Collapsing duplicates by SQL text would make this guard VACUOUS: a per-bucket
 * fan-out issues the SAME statement N times with different parameters, so a
 * distinct-text count reports 1 no matter how wide the fan-out gets. Executions
 * count each of those N.
 */

/** Configured tables in the fixture app. Kept small; the bound scales with it. */
const TABLE_COUNT = 3

/**
 * Upper bound on per-request queries, expressed per configured table.
 *
 * The repository exposes three roll-up methods the overview calls
 * (`aggregateTables`, `countWritesPerTable`, `countWritesPerBucket`). A
 * correct implementation answers each with ONE query per table — three total —
 * regardless of how many series buckets the period asks for. The bound is set
 * at 4 rather than 3 to leave one query of headroom per table for a future
 * split without weakening the property under test, which is the ABSENCE of a
 * `buckets` multiplier.
 */
const MAX_QUERIES_PER_TABLE = 4

/** Statement EXECUTIONS counted since the last reset. Mutated by the shims below. */
let queryCount = 0
/** Gate — only the measured call is counted, never fixture setup. */
let counting = false

const originalQuery = BunSqlite.prototype.query
const originalPrepare = BunSqlite.prototype.prepare

let priorDatabaseUrl: string | undefined
let tempDir = ''

/**
 * Prototype slot shape for the two statement-creation entry points. The real
 * signatures are heavily overloaded and generic; the shims only need to pass
 * arguments straight through, so an opaque pass-through type is both
 * sufficient and honest about what the wrapper does.
 */
type StatementFactory = (this: BunSqlite, ...args: unknown[]) => unknown
interface SqlitePrototypeSlots {
  query: StatementFactory
  prepare: StatementFactory
}

const prototypeSlots = BunSqlite.prototype as unknown as SqlitePrototypeSlots
const passthroughQuery = originalQuery as unknown as StatementFactory
const passthroughPrepare = originalPrepare as unknown as StatementFactory

/** The `bun:sqlite` Statement methods that actually reach the database. */
const EXECUTING_METHODS = new Set(['all', 'get', 'run', 'values'])

/**
 * Wrap a freshly-created Statement so each execution increments the counter.
 *
 * A `Proxy` rather than a mutated Statement: `query()` hands back a CACHED,
 * shared object, so assigning onto it would leak counting into every later user
 * of that SQL — including fixture setup, which the `counting` gate exists to
 * keep out. Each creation returns a NEW proxy over the same raw target, so the
 * duplicate creation described above yields two proxies and still exactly one
 * increment per execution.
 */
const countingStatement = (statement: unknown): unknown =>
  new Proxy(statement as object, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver)
      if (
        typeof property === 'string' &&
        EXECUTING_METHODS.has(property) &&
        typeof value === 'function'
      ) {
        // `.call(target, ...)` rather than `.apply`: `apply` is typed for a
        // MUTABLE array, and the rest parameter is readonly here.
        return (...args: readonly unknown[]) => {
          if (counting) queryCount += 1
          return (value as (...a: readonly unknown[]) => unknown).call(target, ...args)
        }
      }
      return value
    },
  })

/**
 * Install counting shims over the two `bun:sqlite` statement-creation entry
 * points Drizzle's `bun-sqlite` driver routes every statement through, so that
 * every Statement it obtains counts its own executions.
 */
const installCountingShims = (): void => {
  prototypeSlots.query = function (this: BunSqlite, ...args: unknown[]) {
    return countingStatement(passthroughQuery.apply(this, args))
  }
  prototypeSlots.prepare = function (this: BunSqlite, ...args: unknown[]) {
    return countingStatement(passthroughPrepare.apply(this, args))
  }
}

/** Paired restore for {@link installCountingShims}. */
const restoreCountingShims = (): void => {
  prototypeSlots.query = passthroughQuery
  prototypeSlots.prepare = passthroughPrepare
}

/**
 * The `Database` the repository is built over: the client this file
 * pins at its own SQLite file, speaking SQLite.
 */
const SqliteDatabase = Layer.succeed(
  Database,
  Database.of({ client: unownedDatabase().client, dialect: dialectOf('sqlite') })
)

/**
 * Re-pin `DATABASE_URL` at this test's own SQLite file and drop the memoized
 * client so the next `getDb()` rebuilds against it.
 *
 * Called from BOTH `beforeAll` and `beforeEach`, deliberately. `getDb()`
 * memoizes its client in module-level state shared by every importer in the Bun
 * test process, and `bun test` evaluates every test file in that one process.
 * Pinning only in `beforeAll` is not enough: another file that resolves a
 * PostgreSQL client can leave that client in the memo, and the `db` proxy would
 * then hand this test a Postgres handle while the dialect resolver — reading
 * the URL below — routes to the SQLite branch. The mismatch surfaces as
 * `executeRaw: SQLite runner is missing an all() method`, i.e. the test failing
 * for a reason that has nothing to do with the property under test.
 */
const pinSqliteDatabase = (): void => {
  process.env.DATABASE_URL = `file:${join(tempDir, 'overview-fanout.db')}`
  resetDbCache()
}

/**
 * A lazy database handle rebuilt from `getDb()` on every property access, so
 * it always hits the memoized client built from the CURRENT `DATABASE_URL`
 * (which this file re-pins, then `resetDbCache()`s, before each test).
 */
const genuineDb = new Proxy({} as Record<string | symbol, unknown>, {
  get: (_target, prop) => Reflect.get(realDbModule.getDb() as object, prop),
}) as unknown as Parameters<typeof executeRawOn>[1]

beforeAll(() => {
  priorDatabaseUrl = process.env.DATABASE_URL
  // `file:` DATABASE_URL pins the SQLite dialect at a dedicated temp file, so
  // this test never reads or writes another test's database.
  tempDir = mkdtempSync(join(tmpdir(), 'sovrium-tables-overview-'))
  pinSqliteDatabase()
  installCountingShims()
})

beforeEach(() => {
  pinSqliteDatabase()
})

afterAll(() => {
  restoreCountingShims()
  if (priorDatabaseUrl === undefined) {
    delete process.env.DATABASE_URL
  } else {
    process.env.DATABASE_URL = priorDatabaseUrl
  }
  rmSync(tempDir, { recursive: true, force: true })
  // Drop the client now pointing at a deleted temp file, so the next test file
  // re-resolves against the restored DATABASE_URL.
  resetDbCache()
})

/** The fixture's configured tables, in the shape the overview handler passes. */
const fixtureTables: ReadonlyArray<{
  readonly displayName: string
  readonly dbName: string
  readonly label: string
}> = [
  { displayName: 'contacts', dbName: 'contacts', label: 'contacts' },
  { displayName: 'deals', dbName: 'deals', label: 'deals' },
  { displayName: 'invoices', dbName: 'invoices', label: 'invoices' },
]

/**
 * Create the fixture tables through the REAL DDL generator, so each carries the
 * production `updated_at` / `deleted_at` columns (and the SQLite ISO-8601
 * `updated_at` default) the repository's window predicates depend on.
 */
const createFixtureTables = async (): Promise<void> => {
  for (const { dbName } of fixtureTables) {
    const table = {
      name: dbName,
      fields: [{ name: 'label', type: 'single-line-text' }],
    } as unknown as Table
    // skipForeignKeys + no auth config: this temp database has no auth_* tables.
    await executeRawOn(
      'sqlite',
      genuineDb,
      sql.raw(
        generateCreateTableSQL(table, {
          dialect: 'sqlite',
          tablePrimaryKeyTypes: buildTablePrimaryKeyTypesMap([table]),
          skipForeignKeys: true,
          hasAuthConfig: false,
        })
      )
    )
  }
}

/** Seed one row per table so the roll-up returns real, non-degenerate numbers. */
const seedOneRowPerTable = async (): Promise<void> => {
  for (const { dbName } of fixtureTables) {
    await executeRawOn(
      'sqlite',
      genuineDb,
      sql`INSERT INTO ${sql.identifier(dbName)} (label) VALUES (${`seed-${dbName}`})`
    )
  }
}

/** Run the overview for one period and return the query count it issued. */
const countQueriesFor = async (period: PeriodPreset): Promise<number> => {
  queryCount = 0
  counting = true
  const result = await Effect.runPromise(
    buildTablesOverview({ tables: fixtureTables, period, now: new Date() }).pipe(
      withinReach(NEUTRAL_REACH),
      Effect.provide(Layer.provide(TablesOverviewRepositoryLive, SqliteDatabase))
    )
  )
  counting = false

  // Sanity gate: the count below is only meaningful if every fixture table
  // actually EXISTS. A missing table short-circuits `aggregateOneTable` after
  // its first query (the try/catch → zeros guard), which would deflate the
  // count and let a broken implementation slip under the bound.
  expect(result.totals.tables).toBe(TABLE_COUNT)
  expect(result.totals.total_rows).toBe(TABLE_COUNT)

  return queryCount
}

describe('tables-overview repository — per-request query fan-out bound', () => {
  test('query count does not scale with the series bucket count', async () => {
    // GIVEN: A SQLite app with three configured tables, each holding one row.
    await createFixtureTables()
    await seedOneRowPerTable()
    // Warm the lazy client + driver so connection setup is never counted.
    await executeRawOn('sqlite', genuineDb, sql`SELECT 1`)

    // WHEN: The same overview is built at three periods whose ONLY difference
    // is the width of the display grid: 7 buckets, 24 buckets, 30 buckets.
    const countsByPeriod = {
      '7d': await countQueriesFor('7d'),
      '24h': await countQueriesFor('24h'),
      '30d': await countQueriesFor('30d'),
    }

    // THEN: All three issue the SAME number of queries — the widest grid costs
    // no more than the narrowest. `buckets` is a presentation choice; it must
    // never multiply database work.
    //
    // Asserted as one object so a failure surfaces all three measurements (the
    // RATIO between them is what matters), not just the first mismatching pair.
    const narrowestGridCost = countsByPeriod['7d']
    expect(countsByPeriod).toEqual({
      '7d': narrowestGridCost,
      '24h': narrowestGridCost,
      '30d': narrowestGridCost,
    })

    // AND: The absolute per-request cost stays bounded by a small constant
    // multiple of the configured-table count — so an app with more tables
    // grows the fan-out linearly and predictably, never quadratically.
    expect(countsByPeriod['30d']).toBeLessThanOrEqual(MAX_QUERIES_PER_TABLE * TABLE_COUNT)
  })
})

describe('tables-overview repository — the records of one organisation', () => {
  /** `jobs` holds customer records, `price_list` is the same for everybody. */
  const app = {
    auth: { organizations: { sharedTables: ['price_list'] } },
    tables: [{ name: 'jobs' }, { name: 'price_list' }],
  } as unknown as App
  const names = ['jobs', 'price_list']

  /** What each figure says of the two tables within `reach`. */
  const figures = (reach: OrganizationReach) => {
    const start = new Date(Date.now() - 60_000)
    return Effect.runPromise(
      Effect.gen(function* () {
        const repository = yield* TablesOverviewRepository
        const rows = yield* repository.aggregateTables(names)
        return {
          kept: rows.map((row) => row.rowCount),
          deleted: rows.map((row) => row.softDeletedCount),
          live: yield* repository.countLiveRows(names),
          written: yield* repository.countWritesPerTable(names, start, undefined),
          series: yield* repository.countWritesPerBucket(names, [{ start, end: undefined }]),
        }
      }).pipe(
        withinReach(reach),
        Effect.provide(Layer.provide(TablesOverviewRepositoryLive, SqliteDatabase))
      )
    )
  }

  test('are counted alone for a key naming it, beside the shared tables', async () => {
    const now = new Date().toISOString()
    for (const name of names) {
      await executeRawOn(
        'sqlite',
        genuineDb,
        sql`CREATE TABLE ${sql.identifier(name)} (id INTEGER PRIMARY KEY, organization_id TEXT, updated_at TEXT, deleted_at TEXT)`
      )
    }
    await executeRawOn(
      'sqlite',
      genuineDb,
      sql`INSERT INTO jobs (organization_id, updated_at, deleted_at)
          VALUES ('org-a', ${now}, NULL), ('org-b', ${now}, NULL), ('org-b', ${now}, ${now})`
    )
    await executeRawOn(
      'sqlite',
      genuineDb,
      sql`INSERT INTO price_list (updated_at) VALUES (${now})`
    )

    expect(await figures(reachOfOrganization(app, { id: 'org-a' }))).toEqual({
      kept: [1, 1],
      deleted: [0, 0],
      live: [1, 1],
      written: [1, 1],
      series: [2],
    })
    expect(await figures(reachOfNobody(app))).toMatchObject({ kept: [0, 1], live: [0, 1] })
    for (const reach of [reachOfStaff(app), NEUTRAL_REACH]) {
      expect(await figures(reach)).toEqual({
        kept: [2, 1],
        deleted: [1, 0],
        live: [2, 1],
        written: [3, 1],
        series: [4],
      })
    }
  })
})
