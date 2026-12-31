/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The unique index on an automation definition's name, applied to an install
 * that already holds several definitions for one automation (simultaneous
 * first runs each inserted one before the name was unique).
 *
 * Each dialect's migration merges the duplicates FIRST — the oldest row kept,
 * the lowest id breaking a tie; every run and digest bucket moved onto it; a
 * state value moved only where the kept row has none under that key — and only
 * then creates the index. These pin what the shipped statements do to
 * populated rows: SQLite always, PostgreSQL opt-in (`RUN_PG_MIGRATION_TESTS=1`
 * plus a reachable Docker socket).
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SQL } from 'bun'
import { Database as BunSqlite } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Effect } from 'effect'
import { runMigrations } from './migrate'
import { postgresContainerGate, startPostgresTestContainer } from './postgres-test-container'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const ROOT = join(import.meta.dir, '..', '..', '..', '..')
const PG_FOLDER = 'drizzle/20261208100606_automation_definition_unique_name'
const SQLITE_FOLDER = 'drizzle/sqlite/20261208100554_automation_definition_unique_name'

/** A migration's statements, in the order the migrator runs them. */
const statementsOf = (folder: string): readonly string[] =>
  readFileSync(join(ROOT, folder, 'migration.sql'), 'utf8')
    .split('--> statement-breakpoint')
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0)

/** The SQL of a statement, its leading comment lines dropped. */
const sqlOf = (statement: string): string =>
  statement
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .trim()

describe.each([
  ['PostgreSQL', PG_FOLDER],
  ['SQLite', SQLITE_FOLDER],
])('%s automation definition unique name migration', (_dialect, folder) => {
  const statements = statementsOf(folder).map(sqlOf)

  test('merges the duplicates before it creates the unique index', () => {
    expect(statements[0]).toContain('DROP INDEX')
    expect(statements.at(-2)?.startsWith('DELETE FROM')).toBe(true)
    expect(statements.at(-2)).toContain('automation_definitions')
    expect(statements.at(-1)?.startsWith('CREATE UNIQUE INDEX')).toBe(true)
    expect(statements.at(-1)).toContain('automation_definitions_name_uidx')
  })

  test('keeps the oldest definition per name, the lowest id breaking a tie', () => {
    for (const statement of statements.slice(1, -1)) {
      expect(statement).toMatch(/PARTITION BY [`"]name[`"] ORDER BY [`"]created_at[`"], [`"]id[`"]/)
    }
  })
})

/** `[id, name, created_at ms]`: three rows for one automation, one for another. */
const DEFINITIONS: ReadonlyArray<readonly [string, string, number]> = [
  ['d-b', 'order-intake', 1000],
  ['d-a', 'order-intake', 2000],
  ['d-c', 'order-intake', 2000],
  ['d-x', 'nightly-digest', 1500],
]
/** `[id, definition, failure key]` */
const RUNS: ReadonlyArray<readonly [string, string, string | null]> = [
  ['r1', 'd-a', 'hourly-failure'],
  ['r2', 'd-c', null],
  ['r3', 'd-b', 'hourly-failure'],
  ['r4', 'd-x', null],
]
/** `[id, definition, key]`: the kept row's own cursor wins; `last` comes from the lowest id. */
const STATE: ReadonlyArray<readonly [string, string, string]> = [
  ['s-1', 'd-b', 'cursor'],
  ['s-2', 'd-a', 'cursor'],
  ['s-3', 'd-a', 'last'],
  ['s-4', 'd-c', 'last'],
]

/** What is left once the migration ran, read through `query`. */
const expectMerged = async (
  query: (sql: string) => Promise<ReadonlyArray<Record<string, unknown>>>,
  t: (name: string) => string
) => {
  const ids = async (sql: string) => (await query(sql)).map((row) => Object.values(row).join(':'))
  expect((await ids(`SELECT id FROM ${t('automation_definitions')} ORDER BY id`)).sort()).toEqual([
    'd-b',
    'd-x',
  ])
  expect(
    await ids(
      `SELECT id, automation_id, COALESCE(failure_key, '-') FROM ${t('automation_runs')} ORDER BY id`
    )
  ).toEqual(['r1:d-b:-', 'r2:d-b:-', 'r3:d-b:hourly-failure', 'r4:d-x:-'])
  expect(
    await ids(`SELECT id, automation_id, key FROM ${t('automation_state')} ORDER BY id`)
  ).toEqual(['s-1:d-b:cursor', 's-3:d-b:last'])
  expect(await ids(`SELECT id, automation_id FROM ${t('automation_digest_buckets')}`)).toEqual([
    'b-1:d-b',
  ])
}

/** A system table's name on SQLite, and on PostgreSQL. */
const sqliteTable = (name: string) => `system_${name}`
const pgTable = (name: string) => `system.${name}`

describe('SQLite automation definition unique name on populated rows', () => {
  const t = sqliteTable

  /** A database at the release before: every migration, the name index not yet unique. */
  const seededSqlite = (): BunSqlite => {
    const db = new BunSqlite(':memory:')
    migrate(drizzle({ client: db }), { migrationsFolder: join(ROOT, 'drizzle/sqlite') })
    db.exec('DROP INDEX `automation_definitions_name_uidx`')
    db.exec(
      'CREATE INDEX `automation_definitions_name_idx` ON `system_automation_definitions` (`name`)'
    )
    DEFINITIONS.forEach(([id, name, at]) =>
      db
        .query(
          `INSERT INTO ${t('automation_definitions')} (id, name, enabled, trigger, actions, created_at, updated_at) VALUES (?, ?, 1, '{}', '[]', ?, ?)`
        )
        .run(id, name, at, at)
    )
    RUNS.forEach(([id, definition, failureKey]) =>
      db
        .query(
          `INSERT INTO ${t('automation_runs')} (id, automation_id, status, failure_key, created_at) VALUES (?, ?, 'completed', ?, 1)`
        )
        .run(id, definition, failureKey)
    )
    STATE.forEach(([id, definition, key]) =>
      db
        .query(
          `INSERT INTO ${t('automation_state')} (id, automation_id, key, value, created_at, updated_at) VALUES (?, ?, ?, '1', 1, 1)`
        )
        .run(id, definition, key)
    )
    db.query(
      `INSERT INTO ${t('automation_digest_buckets')} (id, automation_id, digest_key, status, created_at) VALUES ('b-1', 'd-c', 'daily', 'collecting', 1)`
    ).run()
    return db
  }

  test('merges each duplicate into its oldest definition and builds the index', async () => {
    const db = seededSqlite()
    statementsOf(SQLITE_FOLDER).forEach((statement) => db.exec(statement))
    await expectMerged(
      async (sql) => db.query(sql).all() as ReadonlyArray<Record<string, unknown>>,
      t
    )
    expect(() =>
      db
        .query(
          `INSERT INTO ${t('automation_definitions')} (id, name, enabled, trigger, actions, created_at, updated_at) VALUES ('d-new', 'order-intake', 1, '{}', '[]', 9, 9)`
        )
        .run()
    ).toThrow()
    db.close()
  })
})

const dockerReachable = postgresContainerGate(
  'automation-definition-unique-name',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)(
  'PostgreSQL automation definition unique name on populated rows',
  () => {
    const t = pgTable
    let container: StartedPostgreSqlContainer
    let client: SQL

    beforeAll(async () => {
      container = await startPostgresTestContainer()
      const url = container.getConnectionUri()
      await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
      client = new SQL(url)
    }, 180_000)

    afterAll(async () => {
      await client?.close()
      await container?.stop()
    })

    test('merges each duplicate into its oldest definition and builds the index', async () => {
      await client.unsafe('DROP INDEX system.automation_definitions_name_uidx')
      await client.unsafe(
        'CREATE INDEX automation_definitions_name_idx ON system.automation_definitions (name)'
      )
      for (const [id, name, at] of DEFINITIONS) {
        await client.unsafe(
          `INSERT INTO ${t('automation_definitions')} (id, name, trigger, actions, created_at) VALUES ($1, $2, '{}'::jsonb, '[]'::jsonb, $3)`,
          [id, name, new Date(at)]
        )
      }
      for (const [id, definition, failureKey] of RUNS) {
        await client.unsafe(
          `INSERT INTO ${t('automation_runs')} (id, automation_id, status, failure_key, created_at) VALUES ($1, $2, 'completed', $3, now())`,
          [id, definition, failureKey]
        )
      }
      for (const [id, definition, key] of STATE) {
        await client.unsafe(
          `INSERT INTO ${t('automation_state')} (id, automation_id, key, value) VALUES ($1, $2, $3, '1'::jsonb)`,
          [id, definition, key]
        )
      }
      await client.unsafe(
        `INSERT INTO ${t('automation_digest_buckets')} (id, automation_id, digest_key) VALUES ('b-1', 'd-c', 'daily')`
      )
      for (const statement of statementsOf(PG_FOLDER)) await client.unsafe(statement)
      await expectMerged(
        async (sql) => (await client.unsafe(sql)) as ReadonlyArray<Record<string, unknown>>,
        t
      )
      await expect(
        client.unsafe(
          `INSERT INTO ${t('automation_definitions')} (id, name, trigger, actions) VALUES ('d-new', 'order-intake', '{}'::jsonb, '[]'::jsonb)`
        )
      ).rejects.toBeDefined()
    }, 60_000)
  }
)
