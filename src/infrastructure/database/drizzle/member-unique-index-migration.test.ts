/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `auth_member` unique index on `(organization_id, user_id)`, applied to an
 * install that already holds duplicate memberships.
 *
 * A fresh install and the upgrade-path suite apply the migration to an EMPTY
 * table, where the index always builds. An install that ran without the index
 * may hold two rows for one person (two sign-ins raced), and a bare `CREATE
 * UNIQUE INDEX` would fail its first boot. So each dialect's migration deletes
 * the duplicates FIRST — keeping the oldest row, the lowest id breaking a tie —
 * and only then creates the index. These pin both halves: the order of the
 * statements in both files, and what the shipped SQLite statements do to
 * populated rows (PostgreSQL opt-in: `RUN_PG_MIGRATION_TESTS=1` plus a
 * reachable Docker socket, like the upgrade-path suite).
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SQL } from 'bun'
import { Database as BunSqlite } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { postgresContainerGate, startPostgresTestContainer } from './postgres-test-container'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const ROOT = join(import.meta.dir, '..', '..', '..', '..')
const PG_FOLDER = 'drizzle/20261029212100_member_unique_index'
const SQLITE_FOLDER = 'drizzle/sqlite/20261029212046_member_unique_index'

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
  ['PostgreSQL', PG_FOLDER, '"auth"."member"'],
  ['SQLite', SQLITE_FOLDER, '`auth_member`'],
])('%s member unique index migration', (_dialect, folder, table) => {
  const statements = statementsOf(folder).map(sqlOf)

  test('deletes the duplicate memberships, then creates the unique index', () => {
    expect(statements).toHaveLength(3)
    // The plain organisation index is dropped: the unique one leads with the same column.
    expect(statements[0]).toContain('DROP INDEX IF EXISTS')
    expect(statements[0]).toContain('member_organizationId_idx')
    expect(statements[1]?.startsWith(`DELETE FROM ${table}`)).toBe(true)
    expect(statements[2]?.startsWith('CREATE UNIQUE INDEX')).toBe(true)
    expect(statements[2]).toContain('member_organizationId_userId_uidx')
    expect(statements[2]).toContain(table)
  })

  test('keeps the oldest row per person and organisation, the lowest id breaking a tie', () => {
    expect(statements[1]).toContain('PARTITION BY')
    expect(statements[1]).toMatch(/ORDER BY [`"]created_at[`"], [`"]id[`"]/)
  })
})

/** `[id, organization, user, role, created_at ms]`, in insertion order. */
const SEED: ReadonlyArray<readonly [string, string, string, string, number]> = [
  // Raced twice: the older row survives, whatever its id.
  ['m-b', 'org', 'alice', 'owner', 1000],
  ['m-a', 'org', 'alice', 'member', 2000],
  // Raced at the same instant: the lowest id survives.
  ['m-d', 'org', 'bob', 'member', 3000],
  ['m-c', 'org', 'bob', 'member', 3000],
  // One person, one row: untouched.
  ['m-e', 'org', 'carol', 'member', 4000],
  // The same person in another organisation is a different membership.
  ['m-f', 'other', 'alice', 'member', 5000],
]

const seededSqlite = (): BunSqlite => {
  const db = new BunSqlite(':memory:')
  db.exec(
    "CREATE TABLE `auth_member` (`id` text PRIMARY KEY NOT NULL, `organization_id` text NOT NULL, `user_id` text NOT NULL, `role` text DEFAULT 'member' NOT NULL, `created_at` integer NOT NULL)"
  )
  db.exec('CREATE INDEX `member_organizationId_idx` ON `auth_member` (`organization_id`)')
  SEED.forEach(([id, organization, user, role, at]) => {
    db.query(
      'INSERT INTO `auth_member` (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(id, organization, user, role, at)
  })
  return db
}

const remainingIds = (db: BunSqlite): readonly string[] =>
  db
    .query('SELECT id FROM `auth_member`')
    .all()
    .map((row) => (row as { id: string }).id)
    .toSorted()

describe('SQLite member unique index on populated rows', () => {
  const statements = statementsOf(SQLITE_FOLDER)

  test('collapses each duplicate to its oldest membership and builds the index', () => {
    const db = seededSqlite()
    statements.forEach((statement) => db.exec(statement))
    expect(remainingIds(db)).toEqual(['m-b', 'm-c', 'm-e', 'm-f'])
    db.close()
  })

  test('a second insert for the same person resolves on the index and is ignored', () => {
    const db = seededSqlite()
    statements.forEach((statement) => db.exec(statement))
    db.query(
      'INSERT INTO `auth_member` (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (organization_id, user_id) DO NOTHING'
    ).run('m-new', 'org', 'carol', 'member', 9000)
    expect(remainingIds(db)).toEqual(['m-b', 'm-c', 'm-e', 'm-f'])
    db.close()
  })
})

const dockerReachable = postgresContainerGate(
  'member-unique-index',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)('PostgreSQL member unique index on populated rows', () => {
  const statements = statementsOf(PG_FOLDER)
  let container: StartedPostgreSqlContainer
  let client: SQL

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    client = new SQL(container.getConnectionUri())
  }, 180_000)

  afterAll(async () => {
    await client?.close()
    await container?.stop()
  })

  test('collapses each duplicate to its oldest membership and builds the index', async () => {
    await client.unsafe(`DROP SCHEMA IF EXISTS "auth" CASCADE`)
    await client.unsafe(`CREATE SCHEMA "auth"`)
    await client.unsafe(
      `CREATE TABLE "auth"."member" ("id" text PRIMARY KEY, "organization_id" text NOT NULL, "user_id" text NOT NULL, "role" text DEFAULT 'member' NOT NULL, "created_at" timestamp with time zone NOT NULL)`
    )
    await client.unsafe(
      `CREATE INDEX "member_organizationId_idx" ON "auth"."member" ("organization_id")`
    )
    for (const [id, organization, user, role, at] of SEED) {
      await client.unsafe(
        `INSERT INTO "auth"."member" (id, organization_id, user_id, role, created_at) VALUES ($1, $2, $3, $4, $5)`,
        [id, organization, user, role, new Date(at)]
      )
    }
    for (const statement of statements) await client.unsafe(statement)
    const rows = (await client.unsafe(`SELECT id FROM "auth"."member"`)) as ReadonlyArray<{
      id: string
    }>
    expect(rows.map((row) => row.id).toSorted()).toEqual(['m-b', 'm-c', 'm-e', 'm-f'])
  }, 60_000)
})
