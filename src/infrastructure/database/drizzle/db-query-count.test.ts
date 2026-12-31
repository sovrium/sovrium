/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Dialect-integration proof for the per-request DB query-count seam: the
 * `countingLogger` wired into `getDb()` must count exactly one increment per
 * issued SQL statement, per request box, on BOTH dialects.
 *
 * The SQLite arm runs unconditionally (`:memory:`, zero external deps). The
 * PostgreSQL arm is OPT-IN via `RUN_PG_MIGRATION_TESTS=1` plus a reachable
 * Docker socket, matching the gate shared by `migrate-upgrade-path.test.ts` and
 * its three siblings. A SKIP reads identical to a PASS in the reporter output —
 * any claim of dual-dialect coverage must be backed by a run reporting `0 skip`
 * under `RUN_PG_MIGRATION_TESTS=1`. CI's unit-test step sets that flag, so both
 * arms run there.
 *
 * `mock.module()` is deliberately absent — the seam is exercised through the
 * REAL drivers, and env/caches are reset via the sanctioned `resetDbCache()`
 * hook (see its doc comment in `db-bun.ts`).
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { currentDbQueryCount, withDbQueryCount } from '@/infrastructure/telemetry/db-query-counter'
import { getDb, resetDbCache } from './db-bun'
import { getPgDb } from './portable-db'
import { postgresContainerGate, startPostgresTestContainer } from './postgres-test-container'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import type { SQL } from 'drizzle-orm'

/**
 * The portable raw surface of the SQLite runtime client (cast at the seam).
 *
 * The client runs in drizzle's async result mode (`sqlite-serialized-client.ts`),
 * so a raw statement is a lazy query promise: it executes, and is counted, only
 * once awaited.
 */
interface SqliteRawClient {
  readonly run: (query: SQL) => PromiseLike<unknown>
  readonly all: (query: SQL) => PromiseLike<readonly unknown[]>
}

/** The memoized client, as the PostgreSQL arm uses it. */
const pgClient = () => getPgDb({ client: getDb(), dialect: { kind: 'postgres' } })

/** Best-effort close of the memoized client's underlying driver handle. */
const closeCachedClient = (): void => {
  try {
    const client = (getDb() as unknown as { readonly $client?: { readonly close?: () => unknown } })
      .$client
    client?.close?.()
  } catch {
    // Nothing to close (cache empty or client already closed).
  }
}

/**
 * Restore `DATABASE_URL` to what it was before this file ran.
 *
 * MUST NOT be written as `process.env['DATABASE_URL'] = original`. When the var
 * was unset to begin with — the default for a local `bun test` run — `original`
 * is `undefined`, and assigning `undefined` to a `process.env` key stores the
 * LITERAL STRING "undefined" rather than removing the key. Every test file that
 * runs after this one in the same process would then fail dialect resolution
 * with `Unsupported DATABASE_URL scheme: "undefined"`, and none of those
 * failures would reproduce in isolation.
 */
const restoreDatabaseUrl = (original: string | undefined): void => {
  if (original === undefined) {
    // Deleting the key is the ONLY way to restore "unset"; assignment stores "undefined".
    delete process.env['DATABASE_URL']
    return
  }
  process.env['DATABASE_URL'] = original
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

describe('db query counting — SQLite (bun-sqlite driver)', () => {
  const originalDatabaseUrl = process.env['DATABASE_URL']

  beforeAll(async () => {
    process.env['DATABASE_URL'] = ':memory:'
    resetDbCache()
    // Setup DDL runs OUTSIDE any box — it must not pollute the first test.
    const raw = getDb() as unknown as SqliteRawClient
    await raw.run(sql`CREATE TABLE probe (id integer primary key, label text)`)
  })

  afterAll(() => {
    closeCachedClient()
    restoreDatabaseUrl(originalDatabaseUrl)
    resetDbCache()
  })

  test('statements issued outside a box record nothing', async () => {
    const raw = getDb() as unknown as SqliteRawClient
    await raw.all(sql`SELECT 1`)
    expect(currentDbQueryCount()).toBe(0)
  })

  test('counts a known-fixed statement sequence exactly', async () => {
    const raw = getDb() as unknown as SqliteRawClient
    const { count } = await withDbQueryCount(async () => {
      await raw.run(sql`INSERT INTO probe (label) VALUES ('a')`)
      await raw.all(sql`SELECT * FROM probe`)
      await raw.all(sql`SELECT count(*) FROM probe`)
    })
    expect(count).toBe(3)
  })

  test('returns to zero between requests', async () => {
    const raw = getDb() as unknown as SqliteRawClient
    const first = await withDbQueryCount(async () => {
      await raw.all(sql`SELECT 1`)
    })
    expect(first.count).toBe(1)
    expect(currentDbQueryCount()).toBe(0)
    const second = await withDbQueryCount(async () => undefined)
    expect(second.count).toBe(0)
  })

  test('does not leak across 3 interleaved concurrent request boxes', async () => {
    const raw = getDb() as unknown as SqliteRawClient
    const request = async (statements: number): Promise<number> => {
      const { count } = await withDbQueryCount(async () => {
        for (let i = 0; i < statements; i += 1) {
          await raw.all(sql`SELECT 1`)
          await sleep(1)
        }
      })
      return count
    }
    const counts = await Promise.all([request(5), request(9), request(2)])
    expect(counts).toEqual([5, 9, 2])
  })
})

// ---------------------------------------------------------------------------
// resetDbCache closes the client it drops. A process that rebuilds the client
// many times (one boot per story in an in-process test harness) otherwise
// keeps every earlier pool open and runs the server out of connections.
// ---------------------------------------------------------------------------

describe('resetDbCache — the dropped client is closed', () => {
  const originalDatabaseUrl = process.env['DATABASE_URL']

  afterAll(() => {
    restoreDatabaseUrl(originalDatabaseUrl)
    resetDbCache()
  })

  test('a dropped SQLite client refuses queries; the rebuilt one answers', async () => {
    process.env['DATABASE_URL'] = ':memory:'
    resetDbCache()
    const retired = getDb() as unknown as SqliteRawClient
    expect(await retired.all(sql`SELECT 1`)).toHaveLength(1)

    resetDbCache()
    // The close runs one microtask after the synchronous reset.
    await sleep(0)

    // The runtime client is async: a statement on the closed handle REJECTS
    // (preparing it may also throw at once), it never answers.
    const refused = await Promise.resolve()
      .then(() => retired.all(sql`SELECT 1`))
      .then(
        () => false,
        () => true
      )
    expect(refused).toBe(true)
    const rebuilt = getDb() as unknown as SqliteRawClient
    expect(rebuilt).not.toBe(retired)
    expect(await rebuilt.all(sql`SELECT 1`)).toHaveLength(1)
  })

  test('a reset with nothing cached is a no-op', () => {
    resetDbCache()
    expect(() => resetDbCache()).not.toThrow()
  })
})

// ---------------------------------------------------------------------------
// PostgreSQL. Gate matches `account-issuer-preflight.test.ts`:
// RUN_PG_MIGRATION_TESTS=1 plus a reachable Docker socket.
// ---------------------------------------------------------------------------

const dockerReachable = postgresContainerGate(
  'db-query-count',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)('db query counting — PostgreSQL (bun-sql driver)', () => {
  const originalDatabaseUrl = process.env['DATABASE_URL']
  let container: StartedPostgreSqlContainer

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    process.env['DATABASE_URL'] = container.getConnectionUri()
    resetDbCache()
    // Setup DDL runs OUTSIDE any box — it must not pollute the first test.
    await pgClient().execute(sql`CREATE TABLE probe (id serial primary key, label text)`)
  }, 180_000)

  afterAll(async () => {
    closeCachedClient()
    restoreDatabaseUrl(originalDatabaseUrl)
    resetDbCache()
    await container?.stop()
  })

  test('statements issued outside a box record nothing', async () => {
    await pgClient().execute(sql`SELECT 1`)
    expect(currentDbQueryCount()).toBe(0)
  })

  test('counts a known-fixed statement sequence exactly', async () => {
    const { count } = await withDbQueryCount(async () => {
      await pgClient().execute(sql`INSERT INTO probe (label) VALUES ('a')`)
      await pgClient().execute(sql`SELECT * FROM probe`)
      await pgClient().execute(sql`SELECT count(*) FROM probe`)
    })
    expect(count).toBe(3)
  })

  test('returns to zero between requests', async () => {
    const first = await withDbQueryCount(async () => {
      await pgClient().execute(sql`SELECT 1`)
    })
    expect(first.count).toBe(1)
    expect(currentDbQueryCount()).toBe(0)
    const second = await withDbQueryCount(async () => undefined)
    expect(second.count).toBe(0)
  })

  test('does not leak across 3 interleaved concurrent request boxes', async () => {
    const request = async (statements: number): Promise<number> => {
      const { count } = await withDbQueryCount(async () => {
        for (let i = 0; i < statements; i += 1) {
          await pgClient().execute(sql`SELECT 1`)
          await sleep(1)
        }
      })
      return count
    }
    const counts = await Promise.all([request(5), request(9), request(2)])
    expect(counts).toEqual([5, 9, 2])
  })

  test('driver-issued BEGIN/COMMIT are NOT counted; the statement inside a transaction is', async () => {
    // Pins the documented coverage boundary: `client.begin` issues transaction
    // control outside any PreparedQuery, so only the inner statement logs.
    const { count } = await withDbQueryCount(async () => {
      await pgClient().transaction(async (tx) => {
        await tx.execute(sql`SELECT 1`)
      })
    })
    expect(count).toBe(1)
  })

  test('int8 aggregates arrive as strings, never BigInt', async () => {
    // The int8 wire contract. COUNT/SUM are the int8 columns the generated
    // lookup views emit, and `formattedFieldValueSchema` admits no bigint, so a
    // BigInt here is an HTTP 500 on every table carrying rollups. bun:sql
    // returns int8 as a string by default (`bigint: false`), and the contract
    // rests on that driver default alone. This asserts the behaviour rather
    // than the flag, so a driver or an ORM that turns it on fails here. The
    // values are small on purpose: with the flag on, a COUNT of 3 arrives as
    // `3n`, not only values past the 32-bit range.
    const rows = await pgClient().execute(
      sql`SELECT COUNT(*) AS c, SUM(1) AS s FROM generate_series(1, 3)`
    )
    const row = (rows as unknown as readonly Record<string, unknown>[])[0]
    expect(typeof row?.['c']).not.toBe('bigint')
    expect(typeof row?.['s']).not.toBe('bigint')
    expect(typeof row?.['c']).toBe('string')
    expect(Number(row?.['c'])).toBe(3)
  })

  test('resetDbCache ends the dropped pool; the rebuilt pool answers', async () => {
    const retired = pgClient()
    await retired.execute(sql`SELECT 1`)

    resetDbCache()
    await sleep(50)

    await expect(Promise.resolve(retired.execute(sql`SELECT 1`))).rejects.toThrow()
    const rows = await pgClient().execute(sql`SELECT 1 AS one`)
    expect((rows as unknown as readonly Record<string, unknown>[])[0]?.['one']).toBe(1)
  })
})
