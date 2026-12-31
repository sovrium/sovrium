/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The freeze of a whole table gaining the organisation it is for, applied to an
 * install where a table is already frozen: a database at the release before,
 * with a waiting request and its lock trigger, then upgraded by the engine's own
 * migrator.
 *
 * The waiting freeze stays one of the whole table: it still refuses every
 * write, and a second one on the table is still refused, as in an app serving
 * no organisations. Two organisations may then each freeze the same table once.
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
import { approvalLockInstall, approvalLockPlan } from '../generators/approval-lock-triggers'
import { runMigrations } from './migrate'
import { postgresContainerGate, startPostgresTestContainer } from './postgres-test-container'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const ROOT = join(import.meta.dir, '..', '..', '..', '..')
const MIGRATION = /_approval_freeze_scope$/

/** A copy of a migration folder holding only what shipped before the scope. */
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
  readonly dialect: 'sqlite' | 'postgres'
  readonly run: (statement: string) => Promise<unknown>
  readonly table: (name: string) => string
  /** Noon of the first of March 2026. */
  readonly at: string
}

const freeze = (db: Engine, id: string, scope?: string) =>
  db.run(
    `INSERT INTO ${db.table('automation_approval_tables')} (id, request_id, position, table_name, lock, freezing${scope === undefined ? '' : ', freeze_scope'})
     VALUES ('${id}', '${id}', 0, 'jobs', TRUE, TRUE${scope === undefined ? '' : `, '${scope}'`})`
  )

const waiting = async (db: Engine, id: string): Promise<void> => {
  await db.run(
    `INSERT INTO ${db.table('automation_runs')} (id, automation_id, status, trigger_data, created_at)
     VALUES ('${id}', 'd1', 'waiting-approval', '{}', ${db.at})`
  )
  await db.run(
    `INSERT INTO ${db.table('automation_approval_requests')} (id, run_id, step_index, status, created_at)
     VALUES ('${id}', '${id}', 0, 'pending', ${db.at})`
  )
}

/** A table `jobs` frozen by a waiting request, as the release before left it. */
const seed = async (db: Engine): Promise<void> => {
  await db.run('CREATE TABLE jobs (id INTEGER PRIMARY KEY, title TEXT, organization_id TEXT)')
  await db.run(
    `INSERT INTO ${db.table('automation_definitions')} (id, name, trigger, actions, created_at, updated_at)
     VALUES ('d1', 'close-the-month', '{}', '[]', ${db.at}, ${db.at})`
  )
  for (const id of ['before', 'again', 'a', 'b', 'a-again']) await waiting(db, id)
  await freeze(db, 'before')
  for (const statement of lockOf(db, undefined).statements) await db.run(statement)
}

/** The lock of a table frozen whole, or of one whose records each belong to an organisation. */
const lockOf = (db: Engine, owned: true | undefined) =>
  approvalLockInstall('jobs', 'jobs', db.dialect, {
    record: false,
    table: true,
    ...(owned === undefined ? {} : { owned }),
  })

/** What the start of the new release does to the lock the one before installed. */
const relock = async (db: Engine): Promise<void> => {
  const before = lockOf(db, undefined)
  const plan = approvalLockPlan(
    db.dialect,
    {
      triggers: before.triggerNames.map((name) => ({ name, relation: 'jobs', schema: 'public' })),
      functions: before.functionNames.map((name) => ({ name, schema: 'public' })),
    },
    [lockOf(db, true)]
  )
  for (const statement of plan) await db.run(statement)
}

const outcome = (write: Promise<unknown>): Promise<string> =>
  write.then(
    () => 'written',
    (error: unknown) =>
      /unique|duplicate key/i.test(String(error))
        ? 'taken'
        : /approval/i.test(String(error))
          ? 'frozen'
          : String(error)
  )

const upgradedSuite = (engine: () => Engine): void => {
  test('the freeze waiting before the upgrade goes on, on the whole table', async () => {
    const db = engine()
    expect(await outcome(db.run("INSERT INTO jobs (id, title) VALUES (1, 'Poster')"))).toBe(
      'frozen'
    )
    expect(await outcome(freeze(db, 'again'))).toBe('taken')
  })

  test('each organisation then freezes its own records once, and the others go on', async () => {
    const db = engine()
    await db.run(
      `UPDATE ${db.table('automation_approval_requests')} SET status = 'approved' WHERE id = 'before'`
    )
    await relock(db)
    expect(await outcome(freeze(db, 'a', 'org-a'))).toBe('written')
    expect(await outcome(freeze(db, 'a-again', 'org-a'))).toBe('taken')

    const file = (id: number, organization: string) =>
      outcome(db.run(`INSERT INTO jobs VALUES (${id}, 'Poster', '${organization}')`))
    expect(await file(1, 'org-a')).toBe('frozen')
    expect(await file(2, 'org-b')).toBe('written')
    expect(await outcome(freeze(db, 'b', 'org-b'))).toBe('written')
    expect(await outcome(db.run("UPDATE jobs SET title = 'Banner' WHERE id = 2"))).toBe('frozen')
    expect(await outcome(db.run('DELETE FROM jobs WHERE id = 2'))).toBe('frozen')
  })
}

describe('the scope of a freeze on a populated SQLite install', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-freeze-scope-'))
  const path = join(dir, 'app.db')
  let client: BunSqlite

  const engine = (): Engine => ({
    dialect: 'sqlite',
    run: async (statement) => client.run(statement),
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
  'approval-freeze-scope-migration',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)('the scope of a freeze on a populated PostgreSQL install', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-freeze-scope-pg-'))
  let container: StartedPostgreSqlContainer
  let client: SQL

  const engine = (): Engine => ({
    dialect: 'postgres',
    run: (statement) => client.unsafe(statement),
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
})
