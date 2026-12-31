/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A device sign-in gaining the name asked for its key, applied to an install
 * where one is waiting: a database at the migration before, with a request
 * claimed by its person, then upgraded by the engine's own migrator.
 *
 * The request is still there afterwards, unchanged and naming no key, so the
 * key it is redeemed for takes the default name; one made after the upgrade
 * keeps the name it asked for.
 *
 * The SQLite half always runs. The PostgreSQL half runs with
 * RUN_PG_MIGRATION_TESTS=1 and a reachable Docker.
 */

import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SQL } from 'bun'
import { Database as BunSqlite } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { drizzle as drizzlePostgres } from 'drizzle-orm/bun-sql'
import { migrate as migratePostgres } from 'drizzle-orm/bun-sql/migrator'
import { drizzle as drizzleSqlite } from 'drizzle-orm/bun-sqlite'
import { migrate as migrateSqlite } from 'drizzle-orm/bun-sqlite/migrator'
import { Effect } from 'effect'
import { runMigrations } from './migrate'
import { postgresContainerGate, startPostgresTestContainer } from './postgres-test-container'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const ROOT = join(import.meta.dir, '..', '..', '..', '..')
const MIGRATION = /_device_key_name$/

/** A copy of a migration folder holding only what shipped before the column. */
const folderBefore = (source: string, target: string): string => {
  const shipped = readdirSync(source).filter((name) => /^\d{14}_/.test(name))
  const cut = shipped.find((name) => MIGRATION.test(name)) ?? ''
  expect(cut).not.toBe('')
  shipped
    .filter((name) => name < cut)
    .forEach((name) => cpSync(join(source, name), join(target, name), { recursive: true }))
  return target
}

/** What a test needs from one engine. */
interface Engine {
  readonly run: (statement: string) => Promise<unknown>
  readonly rows: (query: string) => Promise<readonly Record<string, unknown>[]>
  readonly table: (name: string) => string
  readonly at: string
}

const seed = (db: Engine): Promise<unknown> =>
  db.run(
    `INSERT INTO ${db.table('device_code')}
       (id, device_code, user_code, expires_at, status, client_id, device_name)
     VALUES ('waiting', 'device-waiting', 'WDJBMJHT', ${db.at}, 'pending', 'sovrium-cli', 'studio-mac')`
  )

const upgradedSuite = (engine: () => Engine): void => {
  test('a request waiting at the upgrade is still there, and names no key', async () => {
    const db = engine()
    expect(
      await db.rows(
        `SELECT user_code, status, device_name, key_name FROM ${db.table('device_code')}`
      )
    ).toEqual([
      { user_code: 'WDJBMJHT', status: 'pending', device_name: 'studio-mac', key_name: null },
    ])
  })

  test('a request made after it keeps the name asked for', async () => {
    const db = engine()
    await db.run(
      `INSERT INTO ${db.table('device_code')}
         (id, device_code, user_code, expires_at, status, key_name)
       VALUES ('named', 'device-named', 'KQXZRTPL', ${db.at}, 'pending', 'Nightly deploys')`
    )
    expect(
      await db.rows(`SELECT key_name FROM ${db.table('device_code')} WHERE id = 'named'`)
    ).toEqual([{ key_name: 'Nightly deploys' }])
  })
}

describe('the name asked for a key, on a populated SQLite install', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-device-key-name-'))
  const path = join(dir, 'app.db')
  let client: BunSqlite

  const engine = (): Engine => ({
    run: async (statement) => client.run(statement),
    rows: async (query) => client.query(query).all() as Record<string, unknown>[],
    table: (name) => `auth_${name}`,
    at: String(Date.UTC(2026, 2, 1, 12)),
  })

  beforeAll(async () => {
    client = new BunSqlite(path)
    migrateSqlite(drizzleSqlite({ client }), {
      migrationsFolder: folderBefore(join(ROOT, 'drizzle/sqlite'), join(dir, 'before')),
    })
    await seed(engine())
    client.close()
    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
    client = new BunSqlite(path)
  })

  afterAll(() => {
    client?.close()
    rmSync(dir, { recursive: true, force: true })
  })

  upgradedSuite(engine)
})

const dockerReachable = postgresContainerGate(
  'device-key-name-migration',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)(
  'the name asked for a key, on a populated PostgreSQL install',
  () => {
    const dir = mkdtempSync(join(tmpdir(), 'sovrium-device-key-name-pg-'))
    let container: StartedPostgreSqlContainer
    let client: SQL

    const engine = (): Engine => ({
      run: (statement) => client.unsafe(statement),
      rows: async (query) => (await client.unsafe(query)) as Record<string, unknown>[],
      table: (name) => `"auth"."${name}"`,
      at: `'2026-03-01T12:00:00Z'`,
    })

    beforeAll(async () => {
      container = await startPostgresTestContainer()
      const url = container.getConnectionUri()
      client = new SQL(url)
      await client.unsafe('CREATE EXTENSION IF NOT EXISTS vector')
      await migratePostgres(drizzlePostgres({ client }), {
        migrationsFolder: folderBefore(join(ROOT, 'drizzle'), dir),
      })
      await seed(engine())
      await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
    }, 180_000)

    afterAll(async () => {
      await client?.close()
      await container?.stop()
      rmSync(dir, { recursive: true, force: true })
    })

    upgradedSuite(engine)
  }
)
