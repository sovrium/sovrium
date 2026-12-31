/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The named browser sessions kept apart per organisation, applied to an install
 * that already keeps one: a database at the migration before, with a session
 * under its name, then upgraded by the engine's own migrator.
 *
 * The session is still there afterwards and names nobody, so the run that left
 * it finds it; the name is then free once in each organisation, and in each
 * alone.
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
const MIGRATION = /_browser_session_organization$/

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

const keep = (db: Engine, jar: string, organization = 'NULL'): Promise<unknown> =>
  db.run(
    `INSERT INTO ${db.table('browser_sessions')} (name, jar, updated_at, organization_id)
     VALUES ('supplier-portal', '${jar}', ${db.at}, ${organization})`
  )

const seed = (db: Engine): Promise<unknown> =>
  db.run(
    `INSERT INTO ${db.table('browser_sessions')} (name, jar, updated_at)
     VALUES ('supplier-portal', 'sealed-before', ${db.at})`
  )

const upgradedSuite = (engine: () => Engine): void => {
  test('a session kept before the upgrade is still there, and names nobody', async () => {
    const db = engine()
    expect(
      await db.rows(`SELECT name, jar, organization_id FROM ${db.table('browser_sessions')}`)
    ).toEqual([{ name: 'supplier-portal', jar: 'sealed-before', organization_id: null }])
  })

  test('its name is kept once in each organisation, and once for none', async () => {
    const db = engine()
    await keep(db, 'sealed-a', `'org-a'`)
    await keep(db, 'sealed-b', `'org-b'`)
    const again = (organization?: string) =>
      keep(db, 'sealed-twice', organization).then(
        () => 'kept',
        () => 'refused'
      )
    expect(await again(`'org-a'`)).toBe('refused')
    expect(await again()).toBe('refused')
    expect(await db.rows(`SELECT jar FROM ${db.table('browser_sessions')} ORDER BY jar`)).toEqual([
      { jar: 'sealed-a' },
      { jar: 'sealed-b' },
      { jar: 'sealed-before' },
    ])
  })
}

describe('the browser session of each organisation, on a populated SQLite install', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-browser-session-'))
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
  'browser-session-organization-migration',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)(
  'the browser session of each organisation, on a populated PostgreSQL install',
  () => {
    const dir = mkdtempSync(join(tmpdir(), 'sovrium-browser-session-pg-'))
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
