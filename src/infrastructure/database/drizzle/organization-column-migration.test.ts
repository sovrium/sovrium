/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The customer organisation joining the engine's tables, applied to an install
 * that already holds rows: a database at the release before, populated, then
 * upgraded by the engine's own migrator.
 *
 * The rows stay, with no organisation. The four unique keys the organisation
 * joins refuse a second row of no organisation exactly as before, although both
 * engines count two NULLs in a plain unique key as different, and hold one row
 * per organisation beside it.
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
import { dialectSqlStrategyFor } from '../sql/dialect-sql-strategy'
import { runMigrations } from './migrate'
import { postgresContainerGate, startPostgresTestContainer } from './postgres-test-container'
import { formClocks as formClocksPostgres } from './schema/form-clocks'
import { formClocks as formClocksSqlite } from './schema-sqlite/form-clocks'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const ROOT = join(import.meta.dir, '..', '..', '..', '..')
const MIGRATION = /_organization_column$/

/** A copy of a migration folder holding only what shipped before the organisation column. */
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
  readonly run: (statement: string) => Promise<void>
  readonly count: (statement: string) => Promise<number>
  readonly table: (schema: 'auth' | 'system', name: string) => string
  /** An instant literal: noon of a day of March 2026. */
  readonly at: (day: number) => string
  /** Write a clock over the one of the same key, as the repositories write a state value. */
  readonly restartClock: (startedAt: Date, organizationId?: string) => Promise<unknown>
}

/** One row per unique key, as an app wrote them before the column existed. */
const seed = async (db: Engine): Promise<void> => {
  await db.run(
    `INSERT INTO ${db.table('auth', 'user')} (id, name, email, email_verified, created_at, updated_at)
     VALUES ('u1', 'Nadia', 'nadia@rota.example', FALSE, ${db.at(1)}, ${db.at(1)})`
  )
  await db.run(
    `INSERT INTO ${db.table('system', 'automation_definitions')} (id, name, trigger, actions, created_at, updated_at)
     VALUES ('d1', 'order-intake', '{}', '[]', ${db.at(1)}, ${db.at(1)})`
  )
  for (const { insert } of KEYS) await db.run(insert(db, 'before'))
}

/** Each key the organisation joins: a row of it, `id` telling two rows of one key apart. */
const KEYS: readonly {
  readonly name: string
  readonly insert: (db: Engine, id: string, organization?: string) => string
}[] = [
  {
    name: 'automation_state',
    insert: (db, id, organization) =>
      row(db, 'automation_state', organization, {
        id: `'${id}'`,
        automation_id: `'d1'`,
        key: `'cursor'`,
        created_at: db.at(1),
        updated_at: db.at(1),
      }),
  },
  {
    name: 'calendar_feed_tokens',
    insert: (db, id, organization) =>
      row(db, 'calendar_feed_tokens', organization, {
        id: `'${id}'`,
        user_id: `'u1'`,
        table_name: `'shifts'`,
        token_digest: `'digest-${id}'`,
        created_at: db.at(1),
      }),
  },
  {
    name: 'form_clocks',
    insert: (db, _id, organization) =>
      row(db, 'form_clocks', organization, {
        user_id: `'u1'`,
        form_name: `'entry-test'`,
        started_at: db.at(1),
      }),
  },
  {
    name: 'template_runs',
    insert: (db, id, organization) =>
      row(db, 'template_runs', organization, {
        table_name: `'shifts'`,
        template_name: `'weekly'`,
        scheduled_at: db.at(2),
        record_id: `'${id}'`,
      }),
  },
]

/** An insert naming the organisation only when there is one, as an app without any writes it. */
const row = (
  db: Engine,
  table: string,
  organization: string | undefined,
  columns: Readonly<Record<string, string>>
): string => {
  const all =
    organization === undefined ? columns : { ...columns, organization_id: `'${organization}'` }
  return `INSERT INTO ${db.table('system', table)} (${Object.keys(all).join(', ')}) VALUES (${Object.values(all).join(', ')})`
}

const refused = (write: Promise<void>): Promise<boolean> =>
  write.then(
    () => false,
    (error: unknown) => /unique|duplicate key/i.test(String(error))
  )

/** The same expectations on both engines, over the upgraded database. */
const upgradedSuite = (engine: () => Engine): void => {
  test.each(KEYS.map((key) => [key.name, key] as const))(
    '%s keeps its rows, and one row per key in each organisation and outside any',
    async (name, key) => {
      const db = engine()
      const table = db.table('system', name)

      // The row written before the upgrade is there, of no organisation.
      expect(await db.count(`SELECT COUNT(*) FROM ${table} WHERE organization_id IS NULL`)).toBe(1)

      // A second one under the same key is still refused.
      expect(await refused(db.run(key.insert(db, 'again')))).toBe(true)

      // Two organisations use the same key, once each.
      await db.run(key.insert(db, 'a', 'org-a'))
      await db.run(key.insert(db, 'b', 'org-b'))
      expect(await refused(db.run(key.insert(db, 'a-again', 'org-a')))).toBe(true)
      expect(await db.count(`SELECT COUNT(*) FROM ${table}`)).toBe(3)
    }
  )

  test('a write over its own key replaces that row, in its organisation or outside any', async () => {
    const db = engine()
    const table = db.table('system', 'form_clocks')
    const before = await db.count(`SELECT COUNT(*) FROM ${table}`)
    const restarted = (predicate: string) =>
      db.count(`SELECT COUNT(*) FROM ${table} WHERE started_at = ${db.at(9)} AND ${predicate}`)

    await db.restartClock(new Date('2026-03-09T12:00:00Z'))
    expect(await restarted('organization_id IS NULL')).toBe(1)
    expect(await restarted('organization_id IS NOT NULL')).toBe(0)

    await db.restartClock(new Date('2026-03-09T12:00:00Z'), 'org-a')
    expect(await restarted(`organization_id = 'org-a'`)).toBe(1)
    expect(await db.count(`SELECT COUNT(*) FROM ${table}`)).toBe(before)
  })

  test('two organisations hold open digests under one key, each found by its own organisation', async () => {
    const db = engine()
    const bucket = (id: string, organization?: string) =>
      row(db, 'automation_digest_buckets', organization, {
        id: `'${id}'`,
        automation_id: `'d1'`,
        digest_key: `'weekly'`,
        created_at: db.at(1),
      })
    await db.run(bucket('none'))
    await db.run(bucket('a', 'org-a'))
    await db.run(bucket('b', 'org-b'))
    const table = db.table('system', 'automation_digest_buckets')
    const open = (predicate: string) =>
      db.count(`SELECT COUNT(*) FROM ${table} WHERE digest_key = 'weekly' AND ${predicate}`)
    expect(await open(`organization_id = 'org-a'`)).toBe(1)
    expect(await open('organization_id IS NULL')).toBe(1)
  })
}

// ---------------------------------------------------------------------------
// SQLite
// ---------------------------------------------------------------------------

describe('the organisation column on a populated SQLite install', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-organization-column-'))
  const path = join(dir, 'app.db')
  let client: BunSqlite

  const engine = (): Engine => ({
    run: async (statement) => {
      client.run(statement)
    },
    count: async (statement) =>
      Number(Object.values(client.query(statement).get() as Record<string, unknown>)[0]),
    table: (schema, name) => `${schema}_${name}`,
    at: (day) => String(Date.UTC(2026, 2, day, 12)),
    restartClock: (startedAt, organizationId) =>
      drizzleSqlite({ client })
        .insert(formClocksSqlite)
        .values({ userId: 'u1', formName: 'entry-test', startedAt, organizationId })
        .onConflictDoUpdate({
          target: dialectSqlStrategyFor('sqlite').organizationKeyTarget(
            [formClocksSqlite.userId, formClocksSqlite.formName],
            formClocksSqlite.organizationId
          ),
          set: { startedAt },
        }),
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

  test.each([
    ['system_activity_logs', 'created_at', 'activity_logs_organization_created_at_idx'],
    ['system_automation_runs', 'created_at', 'automation_runs_organization_created_idx'],
    ['system_form_submissions', 'submitted_at', 'form_submissions_organization_submitted_idx'],
    ['system_signature_requests', 'created_at', 'signature_requests_organization_created_idx'],
  ])(
    'the rows of one organisation of %s are read newest first from their own index',
    (table, order, index) => {
      const plan = client
        .query(
          `EXPLAIN QUERY PLAN SELECT id FROM ${table} WHERE organization_id = ? ORDER BY ${order} DESC LIMIT 20`
        )
        .all('org-a') as { readonly detail: string }[]
      const steps = plan.map((step) => step.detail).join('\n')
      expect(steps).toContain(index)
      expect(steps).not.toContain('TEMP B-TREE')
    }
  )
})

// ---------------------------------------------------------------------------
// PostgreSQL
// ---------------------------------------------------------------------------

const dockerReachable = postgresContainerGate(
  'organization-column-migration',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)(
  'the organisation column on a populated PostgreSQL install',
  () => {
    const dir = mkdtempSync(join(tmpdir(), 'sovrium-organization-column-pg-'))
    let container: StartedPostgreSqlContainer
    let client: SQL

    const engine = (): Engine => ({
      run: async (statement) => {
        await client.unsafe(statement)
      },
      count: async (statement) => {
        const [first] = (await client.unsafe(statement)) as Record<string, unknown>[]
        return Number(Object.values(first ?? {})[0])
      },
      table: (schema, name) => `"${schema}"."${name}"`,
      at: (day) => `'2026-03-${String(day).padStart(2, '0')}T12:00:00Z'`,
      restartClock: (startedAt, organizationId) =>
        drizzlePostgres({ client })
          .insert(formClocksPostgres)
          .values({ userId: 'u1', formName: 'entry-test', startedAt, organizationId })
          .onConflictDoUpdate({
            target: dialectSqlStrategyFor('postgres').organizationKeyTarget(
              [formClocksPostgres.userId, formClocksPostgres.formName],
              formClocksPostgres.organizationId
            ),
            set: { startedAt },
          }),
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
