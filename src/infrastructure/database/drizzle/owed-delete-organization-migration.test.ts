/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The ledger of owed deletes and the replace holds gaining the organisation of
 * the file, applied to an install that already owes some: a database at the
 * migration before, with a delete owed and a hold left by a stopped server,
 * then upgraded by the engine's own migrator.
 *
 * Both are still there afterwards and name nobody. An entry whose token opens
 * with an organisation, as no release ever wrote one, is filed under it by the
 * one statement {@link FILE_BY_TOKEN}, run by hand.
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
const MIGRATION = /_owed_delete_organization$/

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

const STORE = 'local:2b1a0f9e-8d7c-4b6a-9e5d-4c3b2a1f0e9d'
const UUID = '5f0c1d2e-3b4a-4c5d-8e6f-7a8b9c0d1e2f'

/** `<organisation>:<uuid>`: the token without its last 37 characters. */
const FILE_BY_TOKEN = (table: string): string =>
  `UPDATE ${table} SET organization_id = substr(token, 1, length(token) - 37)
    WHERE organization_id IS NULL AND length(token) > 37 AND substr(token, length(token) - 36, 1) = ':'`

const seed = async (db: Engine): Promise<void> => {
  for (const [key, token] of [
    ['plans/plain.pdf', UUID],
    ['plans/named.pdf', `org-a:${UUID}`],
  ]) {
    await db.run(
      `INSERT INTO ${db.table('owed_object_deletes')} (store, key, token, created_at)
       VALUES ('${STORE}', '${key}', '${token}', ${db.at})`
    )
  }
  await db.run(
    `INSERT INTO ${db.table('replace_holds')} (token, key, store, bucket, sent, created_at)
     VALUES ('hold-1', 'plans/half.pdf', '${STORE}', 'plans', TRUE, ${db.at})`
  )
}

const ownersOf = async (db: Engine) =>
  (
    await db.rows(
      `SELECT key, organization_id FROM ${db.table('owed_object_deletes')} ORDER BY key`
    )
  ).map((row) => [row['key'], row['organization_id']])

const upgradedSuite = (engine: () => Engine): void => {
  test('what was owed and held before the upgrade is still there, and names nobody', async () => {
    const db = engine()
    expect(await ownersOf(db)).toEqual([
      ['plans/named.pdf', null],
      ['plans/plain.pdf', null],
    ])
    expect(
      (await db.rows(`SELECT key, organization_id FROM ${db.table('replace_holds')}`)).map(
        (row) => [row['key'], row['organization_id']]
      )
    ).toEqual([['plans/half.pdf', null]])
  })

  test('an entry whose token opens with an organisation is filed under it by one statement', async () => {
    const db = engine()
    await db.run(FILE_BY_TOKEN(db.table('owed_object_deletes')))
    expect(await ownersOf(db)).toEqual([
      ['plans/named.pdf', 'org-a'],
      ['plans/plain.pdf', null],
    ])
  })
}

describe('whose file a delete is owed for, on a populated SQLite install', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-owed-organization-'))
  const path = join(dir, 'app.db')
  let client: BunSqlite

  const engine = (): Engine => ({
    run: async (statement) => client.run(statement),
    rows: async (query) => client.query(query).all() as Record<string, unknown>[],
    table: (name) => `system_${name}`,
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
  'owed-delete-organization-migration',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)(
  'whose file a delete is owed for, on a populated PostgreSQL install',
  () => {
    const dir = mkdtempSync(join(tmpdir(), 'sovrium-owed-organization-pg-'))
    let container: StartedPostgreSqlContainer
    let client: SQL

    const engine = (): Engine => ({
      run: (statement) => client.unsafe(statement),
      rows: async (query) => (await client.unsafe(query)) as Record<string, unknown>[],
      table: (name) => `"system"."${name}"`,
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
