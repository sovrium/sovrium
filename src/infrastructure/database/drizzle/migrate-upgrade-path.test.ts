/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The released-migration upgrade path (both dialects, every baseline).
 *
 * Drizzle's migrator decides what to apply by comparing what a database
 * recorded against the shipped migrations; the content hash is stored but NOT
 * used for the apply decision. So rewriting an already-released migration makes
 * every existing database see it as "unapplied" and re-run it, hitting `CREATE
 * TABLE "auth"."account"` → "already exists" → `Sovrium failed to start:
 * MigrationError`.
 *
 * That failure mode is **fatal on every upgrade and completely invisible on a
 * fresh install**, so a fresh-install check can never catch it. Only replaying
 * a genuine, previously-released migration set can, and only for the releases a
 * fixture actually exists for.
 *
 * ## Baselines
 *
 * Each entry in {@link BASELINES} names a byte-verbatim copy of one release
 * tag's `drizzle/` tree, vendored under `__fixtures__/<version>/{pg,sqlite}/`:
 * **v0.11.0**, the oldest supported upgrade origin, and **v0.22.2**, a later
 * one.
 *
 * **Keep the newest release baseline current.** A migration that is safe from
 * v0.11.0 is not automatically safe from a later baseline: the two databases
 * differ in which migrations they have already recorded, so they take different
 * branches through the `when`-ordering comparison.
 *
 * ## Fixtures are frozen bytes
 *
 * Copy fixtures out of the tag (`git show <tag>:drizzle/...`) — never
 * regenerate them with `drizzle-kit generate`. The `when` timestamps in
 * `_journal.json` are the entire property under test; regenerating produces
 * fresh timestamps, which destroys the property while leaving the suite green.
 * `.prettierignore` covers the fixture tree so formatting cannot touch them
 * either.
 *
 * ## Coverage
 *
 * SQLite (the zero-config default dialect) always runs. PostgreSQL is opt-in
 * behind `RUN_PG_MIGRATION_TESTS=1` plus a reachable Docker socket; see the
 * gate note above the PostgreSQL block.
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SQL } from 'bun'
import { Database as BunSqlite } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { Effect } from 'effect'
import { materializeMigrations } from '@/infrastructure/assets/embedded-static-assets'
import { runMigrations } from './migrate'
import { postgresContainerGate, startPostgresTestContainer } from './postgres-test-container'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

// ---------------------------------------------------------------------------
// Schema probes
// ---------------------------------------------------------------------------

const sqliteTableExists = (db: BunSqlite, name: string): boolean =>
  db.query(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`).get(name) != null

const sqliteColumnExists = (db: BunSqlite, table: string, column: string): boolean =>
  (db.query(`PRAGMA table_info(${table})`).all() as { name: string }[]).some(
    (c) => c.name === column
  )

const sqliteIndexExists = (db: BunSqlite, name: string): boolean =>
  db.query(`SELECT name FROM sqlite_master WHERE type='index' AND name=?`).get(name) != null

const pgTableExists = async (sql: SQL, schema: string, name: string): Promise<boolean> =>
  (
    await sql.unsafe(
      `SELECT 1 FROM information_schema.tables WHERE table_schema=$1 AND table_name=$2`,
      [schema, name]
    )
  ).length > 0

const pgColumnExists = async (
  sql: SQL,
  schema: string,
  table: string,
  column: string
): Promise<boolean> =>
  (
    await sql.unsafe(
      `SELECT 1 FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2 AND column_name=$3`,
      [schema, table, column]
    )
  ).length > 0

const pgIndexExists = async (sql: SQL, schema: string, name: string): Promise<boolean> =>
  (
    await sql.unsafe(`SELECT 1 FROM pg_indexes WHERE schemaname=$1 AND indexname=$2`, [
      schema,
      name,
    ])
  ).length > 0

/**
 * One observable schema fact, probed equivalently in both dialects.
 *
 * `inCurrentSchema` states whether the CURRENT (on-disk) migration set produces
 * it — `false` for something a later migration dropped. A baseline that predates
 * the migration owning the fact shows the OPPOSITE value before the upgrade,
 * which is what makes the post-upgrade assertion non-vacuous: an object added
 * only to the schema files lands on a fresh install by definition, so a
 * fresh-install check proves nothing about the population that actually breaks.
 */
interface SchemaFact {
  readonly inCurrentSchema: boolean
  readonly sqlite: (db: BunSqlite) => boolean
  readonly pg: (sql: SQL) => Promise<boolean>
}

const FACTS = {
  // 0001-0003.
  'system._admin_search_index table': {
    inCurrentSchema: true,
    sqlite: (db) => sqliteTableExists(db, 'system__admin_search_index'),
    pg: (sql) => pgTableExists(sql, 'system', '_admin_search_index'),
  },
  'system.sovrium_app_drafts table': {
    inCurrentSchema: false,
    sqlite: (db) => sqliteTableExists(db, 'system_sovrium_app_drafts'),
    pg: (sql) => pgTableExists(sql, 'system', 'sovrium_app_drafts'),
  },
  'audit_log.transport column': {
    inCurrentSchema: true,
    sqlite: (db) => sqliteColumnExists(db, 'system_audit_log', 'transport'),
    pg: (sql) => pgColumnExists(sql, 'system', 'audit_log', 'transport'),
  },
  // 0005 — composite index backing the `autoApprove.previouslyApproved`
  // guest-email probe.
  'record_comments_guest_email_status_idx index': {
    inCurrentSchema: true,
    sqlite: (db) => sqliteIndexExists(db, 'record_comments_guest_email_status_idx'),
    pg: (sql) => pgIndexExists(sql, 'system', 'record_comments_guest_email_status_idx'),
  },
  // 0007 — automation pause registry.
  'system.automation_pauses table': {
    inCurrentSchema: true,
    sqlite: (db) => sqliteTableExists(db, 'system_automation_pauses'),
    pg: (sql) => pgTableExists(sql, 'system', 'automation_pauses'),
  },
  // 0008 — per-connection app tokens.
  'system.connection_app_tokens table': {
    inCurrentSchema: true,
    sqlite: (db) => sqliteTableExists(db, 'system_connection_app_tokens'),
    pg: (sql) => pgTableExists(sql, 'system', 'connection_app_tokens'),
  },
  // 0009 — short links, plus an index added to the PRE-EXISTING
  // `analytics_events` table (an ALTER-shaped change, not a CREATE TABLE).
  'system.links table': {
    inCurrentSchema: true,
    sqlite: (db) => sqliteTableExists(db, 'system_links'),
    pg: (sql) => pgTableExists(sql, 'system', 'links'),
  },
  'analytics_events_app_type_name_idx index': {
    inCurrentSchema: true,
    sqlite: (db) => sqliteIndexExists(db, 'analytics_events_app_type_name_idx'),
    pg: (sql) => pgIndexExists(sql, 'system', 'analytics_events_app_type_name_idx'),
  },
} as const satisfies Record<string, SchemaFact>

type FactLabel = keyof typeof FACTS

const FACT_ENTRIES = Object.entries(FACTS) as readonly (readonly [FactLabel, SchemaFact])[]

// ---------------------------------------------------------------------------
// Baselines
// ---------------------------------------------------------------------------

/**
 * A previously-released migration set, vendored byte-verbatim from its tag.
 *
 * `predates` lists the facts this release does NOT yet have (or, for a dropped
 * object, still HAS). Everything else in {@link FACTS} must already match the
 * current schema before the upgrade runs — which doubles as a fixture-identity
 * check: copying the wrong tag into the fixture folder then fails the
 * pre-upgrade assertions instead of passing silently.
 */
interface Baseline {
  readonly version: string
  readonly predates: readonly FactLabel[]
}

const BASELINES: readonly Baseline[] = [
  {
    version: 'v0.11.0',
    predates: [
      'system._admin_search_index table',
      'system.sovrium_app_drafts table',
      'audit_log.transport column',
      'record_comments_guest_email_status_idx index',
      'system.automation_pauses table',
      'system.connection_app_tokens table',
      'system.links table',
      'analytics_events_app_type_name_idx index',
    ],
  },
  {
    version: 'v0.22.2',
    predates: [
      'audit_log.transport column',
      'system.automation_pauses table',
      'system.connection_app_tokens table',
      'system.links table',
      'analytics_events_app_type_name_idx index',
    ],
  },
]

const fixtureFolder = (baseline: Baseline, dialect: 'pg' | 'sqlite'): string =>
  join(import.meta.dir, '__fixtures__', baseline.version, dialect)

/** Postgres-identifier-safe database name for a baseline. */
const pgDatabaseName = (baseline: Baseline): string =>
  `upgrade_path_${baseline.version.replaceAll('.', '_')}`

/** Whether a fact is expected to be present on the baseline, pre-upgrade. */
const expectedBefore = (baseline: Baseline, label: FactLabel, fact: SchemaFact): boolean =>
  baseline.predates.includes(label) ? !fact.inCurrentSchema : fact.inCurrentSchema

/**
 * The live (v1) migration folders for a dialect directory.
 *
 * drizzle v1 has no journal, and a migration IS a
 * `<14digits>_<name>/migration.sql` directory. Derived rather than hard-coded
 * so appending a migration does not silently require editing this test — while
 * still asserting the invariant: every shipped migration is recorded EXACTLY
 * once. A re-applied `0000` records a duplicate row and overshoots; a migration
 * the migrator declines to apply undershoots. Both fail.
 */
const liveMigrationFolders = (relativeFolder: string): readonly string[] => {
  const dir = join(import.meta.dir, '../../../..', relativeFolder)
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(dir, entry.name, 'migration.sql')))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b))
}

const liveMigrationCount = (relativeFolder: string): number =>
  liveMigrationFolders(relativeFolder).length

// ---------------------------------------------------------------------------
// The LEGACY seeder — the whole point of keeping the fixtures in v0 layout.
// ---------------------------------------------------------------------------

/**
 * Reproduce what drizzle 0.45 writes, rather than what v1 writes.
 *
 * Driving the v1 migrator at a v0 fixture is impossible (its reader throws on
 * `meta/_journal.json`), and converting the fixtures would be worse than
 * impossible — it would be silently vacuous. A converted fixture seeds the
 * FIVE-column `__drizzle_migrations` that v1 creates, and `upgradeIfNeeded`
 * then returns immediately without doing anything. The riskiest path — the
 * one-time v0 → v1 table upgrade, which every existing install takes exactly
 * once and which THROWS on a row it cannot name — would never execute, and the
 * suite would stay green while proving nothing.
 *
 * So this reproduces the 0.45 writer verbatim, read straight off
 * `pg-core/dialect.js` and `sqlite-core/dialect.js` at that version:
 *
 *   - split each `<tag>.sql` on `--> statement-breakpoint` and execute the parts
 *   - create the THREE-column table (`id SERIAL PRIMARY KEY, hash text NOT NULL,
 *     created_at {bigint|numeric}`), in schema `drizzle` on Postgres
 *   - insert `(hash = sha256(whole file), created_at = the journal's MILLISECOND
 *     `when`)` — no `name`, no `applied_at`, because neither column existed
 *
 * The millisecond `created_at` is not incidental: it is what forces the upgrade
 * to reconcile against a folder name carrying only seconds, which is the
 * behaviour assertion (viii) pins.
 *
 * `id SERIAL PRIMARY KEY` is copied verbatim rather than "corrected" to
 * `INTEGER PRIMARY KEY`. SQLite does not know `SERIAL`, so the column is NOT a
 * rowid alias and every legacy row's `id` is NULL — which is precisely why
 * drizzle's sqlite upgrade function carries an `if (backfillEntry.id)` branch.
 * Writing a well-formed `INTEGER PRIMARY KEY` here would take a branch real
 * databases never take.
 */
interface LegacyJournalEntry {
  readonly when: number
  readonly tag: string
}

const legacyJournal = (folder: string): readonly LegacyJournalEntry[] =>
  (
    JSON.parse(readFileSync(join(folder, 'meta', '_journal.json'), 'utf8')) as {
      readonly entries: readonly LegacyJournalEntry[]
    }
  ).entries

/** `(sql text, sha256, when)` for one fixture entry, exactly as 0.45 read it. */
const legacyMigration = (
  folder: string,
  entry: LegacyJournalEntry
): { readonly statements: readonly string[]; readonly hash: string; readonly when: number } => {
  const text = readFileSync(join(folder, `${entry.tag}.sql`), 'utf8')
  return {
    statements: text.split('--> statement-breakpoint'),
    hash: createHash('sha256').update(text).digest('hex'),
    when: entry.when,
  }
}

/** Reproduce a released-version SQLite DB the way drizzle 0.45 left it. */
const seedSqlite = (baseline: Baseline, path: string): void => {
  const folder = fixtureFolder(baseline, 'sqlite')
  const client = new BunSqlite(path, { create: true })
  client.exec('PRAGMA foreign_keys = ON')

  client.exec(
    'CREATE TABLE IF NOT EXISTS `__drizzle_migrations` (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)'
  )
  legacyJournal(folder).forEach((entry) => {
    const migration = legacyMigration(folder, entry)
    migration.statements.forEach((statement) => {
      if (statement.trim().length > 0) client.exec(statement)
    })
    client
      .query('INSERT INTO `__drizzle_migrations` (hash, created_at) VALUES (?, ?)')
      .run(migration.hash, migration.when)
  })

  client.close()
}

describe('SQLite migration upgrade path', () => {
  const dirs: string[] = []
  const freshDbPath = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'sovrium-migrate-'))
    dirs.push(dir)
    return join(dir, 'app.db')
  }

  afterAll(() => {
    dirs.forEach((d) => rmSync(d, { recursive: true, force: true }))
  })

  BASELINES.forEach((baseline) => {
    describe(`${baseline.version} → current`, () => {
      test('upgrades a released-journal database to the current schema without error', async () => {
        const path = freshDbPath()
        seedSqlite(baseline, path)

        // Sanity: the fixture reproduces the genuine released shape.
        const before = new BunSqlite(path)
        FACT_ENTRIES.forEach(([label, fact]) => {
          expect(`${label}=${fact.sqlite(before)}`).toBe(
            `${label}=${expectedBefore(baseline, label, fact)}`
          )
        })

        // (vi) The bookkeeping table is genuinely the pre-v1 three-column shape,
        // so the upgrade path below cannot be satisfied vacuously by a fixture
        // that already carried the columns it is supposed to add.
        expect(sqliteColumnExists(before, '__drizzle_migrations', 'name')).toBe(false)
        expect(sqliteColumnExists(before, '__drizzle_migrations', 'applied_at')).toBe(false)
        const legacyCreatedAt = before
          .query('SELECT created_at FROM __drizzle_migrations ORDER BY created_at')
          .all() as { created_at: number }[]
        before.close()

        // The production migrator against a released DB must NOT throw (a
        // re-run migration would throw MigrationError re-creating
        // already-existing tables).
        await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))

        // Every fact must now match the current schema — on an ALREADY-MIGRATED
        // database, not merely a fresh one.
        const after = new BunSqlite(path)
        FACT_ENTRIES.forEach(([label, fact]) => {
          expect(`${label}=${fact.sqlite(after)}`).toBe(`${label}=${fact.inCurrentSchema}`)
        })
        // 0000 skipped (already recorded), every later migration recorded once.
        const rows = after.query(`SELECT count(*) AS n FROM __drizzle_migrations`).get() as {
          n: number
        }
        expect(rows.n).toBe(liveMigrationCount('drizzle/sqlite'))

        // (vi, cont.) both columns exist now — the one-time table upgrade ran.
        expect(sqliteColumnExists(after, '__drizzle_migrations', 'name')).toBe(true)
        expect(sqliteColumnExists(after, '__drizzle_migrations', 'applied_at')).toBe(true)

        // (vii) Every row is NAMED, and the names are exactly the shipped folder
        // names. A NULL name is invisible to v1's apply decision — the migration
        // would be re-run on the next boot and collide.
        const unnamed = after
          .query('SELECT count(*) AS n FROM __drizzle_migrations WHERE name IS NULL')
          .get() as { n: number }
        expect(unnamed.n).toBe(0)
        const names = (
          after.query('SELECT name FROM __drizzle_migrations').all() as { name: string }[]
        )
          .map((row) => row.name)
          .sort((a, b) => a.localeCompare(b))
        expect(names).toEqual([...liveMigrationFolders('drizzle/sqlite')])

        // (viii) The legacy rows kept their MILLISECOND `created_at` while the
        // newly-applied rows carry the folder's second-precision value — so the
        // column is genuinely mixed-precision, and the legacy rows were
        // nonetheless named. That can only have happened through the
        // second-truncating timestamp join; a raw equality join would have left
        // them unmatched and thrown.
        const backfilled = after
          .query(
            'SELECT created_at FROM __drizzle_migrations WHERE name IS NOT NULL AND created_at IN (' +
              legacyCreatedAt.map(() => '?').join(', ') +
              ')'
          )
          .all(...legacyCreatedAt.map((row) => row.created_at)) as { created_at: number }[]
        expect(backfilled.length).toBe(legacyCreatedAt.length)
        expect(legacyCreatedAt.some((row) => row.created_at % 1000 !== 0)).toBe(true)
        after.close()
      })

      // (ix) The canary for the one-time table upgrade's refusal.
      //
      // A row that matches no shipped migration by second-truncated timestamp
      // AND no shipped migration by hash makes `upgradeIfNeeded` throw rather
      // than guess — the behaviour that turns "this database holds a migration
      // you do not ship" from a silent divergence into a refused boot. The
      // upstream wording differs between the two dialects; the tail they share
      // is what is asserted, since that is the part a Sovrium operator reads.
      test('refuses to upgrade a database holding a migration this build does not ship', async () => {
        const path = freshDbPath()
        seedSqlite(baseline, path)

        const seeded = new BunSqlite(path)
        seeded.exec(
          `UPDATE __drizzle_migrations SET hash = 'nonsense', created_at = 1
           WHERE created_at = (SELECT MIN(created_at) FROM __drizzle_migrations)`
        )
        seeded.close()

        const error = await Effect.runPromise(
          Effect.flip(runMigrations({ dialect: 'sqlite', path }))
        )
        expect(error.message).toContain('do not match any local migration')

        // Nothing applied: the table is still the pre-v1 shape, so the refusal
        // happened before any DDL and the operator can repair and retry.
        const after = new BunSqlite(path)
        expect(sqliteColumnExists(after, '__drizzle_migrations', 'name')).toBe(false)
        after.close()
      })

      test('re-running the migrator against an up-to-date database is a no-op', async () => {
        const path = freshDbPath()
        seedSqlite(baseline, path)
        await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
        // Second boot must also succeed (idempotency across restarts).
        await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
        const db = new BunSqlite(path)
        const rows = db.query(`SELECT count(*) AS n FROM __drizzle_migrations`).get() as {
          n: number
        }
        expect(rows.n).toBe(liveMigrationCount('drizzle/sqlite'))
        db.close()
      })
    })
  })

  test('fresh install produces the current schema', async () => {
    const path = freshDbPath()
    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
    const db = new BunSqlite(path)
    expect(sqliteTableExists(db, 'system_audit_log')).toBe(true)
    FACT_ENTRIES.forEach(([label, fact]) => {
      expect(`${label}=${fact.sqlite(db)}`).toBe(`${label}=${fact.inCurrentSchema}`)
    })
    db.close()
  })
})

// PostgreSQL. OPT-IN via RUN_PG_MIGRATION_TESTS=1 (needs a working Docker +
// testcontainers setup). CI turns it on in its unit-test job, where
// TESTCONTAINERS_HOST_OVERRIDE points the client at the published ports. Every
// PG suite starts its container through `startPostgresTestContainer`, which
// retries a transient `socket hang up` (a keep-alive socket the Docker proxy
// has just closed) and nothing else.
//
// A SKIP here is indistinguishable from a PASS in the reporter output. Any
// claim of dual-dialect coverage must be backed by a run with
// RUN_PG_MIGRATION_TESTS=1.

const dockerReachable = postgresContainerGate(
  'migrate-upgrade-path',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

/**
 * Reproduce a released-version Postgres DB the way drizzle 0.45 left it.
 *
 * The Postgres counterpart of {@link seedSqlite}; see its comment for why the
 * legacy writer is reproduced rather than the v1 migrator driven at a fixture.
 * The only dialect differences are the `drizzle` schema, `created_at bigint`,
 * and the fact that `SERIAL` here really is a sequence — so Postgres legacy
 * rows DO carry an `id`, and drizzle's pg upgrade function has no id-less
 * branch to take.
 */
const seedPostgres = async (baseline: Baseline, databaseUrl: string): Promise<void> => {
  const folder = fixtureFolder(baseline, 'pg')
  const client = new SQL(databaseUrl)

  // 0000 creates a vector(1536) column — the extension must exist first.
  await client.unsafe('CREATE EXTENSION IF NOT EXISTS vector')
  await client.unsafe('CREATE SCHEMA IF NOT EXISTS "drizzle"')
  await client.unsafe(
    'CREATE TABLE IF NOT EXISTS "drizzle"."__drizzle_migrations" (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)'
  )

  for (const entry of legacyJournal(folder)) {
    const migration = legacyMigration(folder, entry)
    for (const statement of migration.statements) {
      if (statement.trim().length > 0) await client.unsafe(statement)
    }
    await client.unsafe(
      'INSERT INTO "drizzle"."__drizzle_migrations" (hash, created_at) VALUES ($1, $2)',
      [migration.hash, migration.when]
    )
  }

  await client.close()
}

describe.skipIf(!dockerReachable)('PostgreSQL migration upgrade path', () => {
  let container: StartedPostgreSqlContainer
  let baseUrl: string

  const withDb = (name: string): string => baseUrl.replace(/\/[^/?]+(\?|$)/, `/${name}$1`)

  const createDatabase = async (name: string): Promise<string> => {
    const admin = new SQL(baseUrl)
    await admin.unsafe(`CREATE DATABASE ${name}`)
    await admin.close()
    return withDb(name)
  }

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    baseUrl = container.getConnectionUri()
  }, 180_000)

  afterAll(async () => {
    await container?.stop()
  })

  BASELINES.forEach((baseline) => {
    test(`upgrades a ${baseline.version}-journal database to the current schema without error`, async () => {
      const url = await createDatabase(pgDatabaseName(baseline))
      await seedPostgres(baseline, url)

      // Sanity: the fixture reproduces the genuine released shape.
      const before = new SQL(url)
      expect(await pgTableExists(before, 'auth', 'account')).toBe(true)
      for (const [label, fact] of FACT_ENTRIES) {
        expect(`${label}=${await fact.pg(before)}`).toBe(
          `${label}=${expectedBefore(baseline, label, fact)}`
        )
      }

      // (vi) The bookkeeping table is genuinely the pre-v1 three-column shape.
      expect(await pgColumnExists(before, 'drizzle', '__drizzle_migrations', 'name')).toBe(false)
      expect(await pgColumnExists(before, 'drizzle', '__drizzle_migrations', 'applied_at')).toBe(
        false
      )
      const legacyCreatedAt = (await before.unsafe(
        'SELECT created_at FROM drizzle.__drizzle_migrations ORDER BY created_at'
      )) as { created_at: string | number }[]
      await before.close()

      // Re-running CREATE TABLE "auth"."account" here would throw
      // MigrationError.
      await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))

      const after = new SQL(url)
      expect(await pgTableExists(after, 'auth', 'account')).toBe(true) // not re-created
      for (const [label, fact] of FACT_ENTRIES) {
        expect(`${label}=${await fact.pg(after)}`).toBe(`${label}=${fact.inCurrentSchema}`)
      }
      const rows = await after.unsafe('SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations')
      expect(rows[0].n).toBe(liveMigrationCount('drizzle'))

      // (vi, cont.) both columns exist now — the one-time table upgrade ran.
      expect(await pgColumnExists(after, 'drizzle', '__drizzle_migrations', 'name')).toBe(true)
      expect(await pgColumnExists(after, 'drizzle', '__drizzle_migrations', 'applied_at')).toBe(
        true
      )

      // (vii) Every row is NAMED, and the names are exactly the shipped folders.
      const unnamed = await after.unsafe(
        'SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations WHERE name IS NULL'
      )
      expect(unnamed[0].n).toBe(0)
      const named = (await after.unsafe(
        'SELECT name FROM drizzle.__drizzle_migrations ORDER BY name'
      )) as { name: string }[]
      expect(named.map((row) => row.name)).toEqual([...liveMigrationFolders('drizzle')])

      // (viii) The legacy rows kept their MILLISECOND `created_at` and were
      // named anyway — only the second-truncating join can do that.
      expect(legacyCreatedAt.some((row) => Number(row.created_at) % 1000 !== 0)).toBe(true)
      // Bound one placeholder per value rather than a single `= ANY($1::bigint[])`:
      // bun:sql passes a JS array through as a comma-joined string, which
      // Postgres rejects as a malformed array literal.
      const backfilled = await after.unsafe(
        'SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations WHERE name IS NOT NULL AND created_at IN (' +
          legacyCreatedAt.map((_row, index) => `$${index + 1}`).join(', ') +
          ')',
        legacyCreatedAt.map((row) => Number(row.created_at))
      )
      expect(backfilled[0].n).toBe(legacyCreatedAt.length)
      await after.close()
    }, 120_000)

    // (ix) The Postgres half of the refusal canary. See the SQLite twin.
    test(`refuses a ${baseline.version}-journal database holding a migration this build does not ship`, async () => {
      const name = `${pgDatabaseName(baseline)}_canary`
      const url = await createDatabase(name)
      await seedPostgres(baseline, url)

      const seeded = new SQL(url)
      await seeded.unsafe(
        `UPDATE drizzle.__drizzle_migrations SET hash = 'nonsense', created_at = 1
         WHERE created_at = (SELECT MIN(created_at) FROM drizzle.__drizzle_migrations)`
      )
      await seeded.close()

      const error = await Effect.runPromise(
        Effect.flip(runMigrations({ dialect: 'postgres', databaseUrl: url }))
      )
      expect(error.message).toContain('do not match any local migration')

      // Nothing applied: still the pre-v1 shape, so the refusal preceded any DDL.
      const after = new SQL(url)
      expect(await pgColumnExists(after, 'drizzle', '__drizzle_migrations', 'name')).toBe(false)
      await after.close()

      // The refused run released its maintenance connection: a restart that
      // retries must not find the previous attempt's connection still open
      // against `DATABASE_POOL_MAX`. Proved by dropping the database, which
      // Postgres refuses while any other session is connected to it — after
      // first waiting up to five seconds for sessions that are already exiting.
      // That wait is the point. A closed client's backend leaves the server
      // asynchronously, so a one-shot `pg_stat_activity` count raced every
      // close above (the seed, the runtime-settings probe, the maintenance
      // slot, the shape probe) and, on a CPU-starved runner, counted backends that
      // were already on their way out. A connection the migrator LEAKED never
      // exits, so it still fails here with "is being accessed by other users".
      const admin = new SQL(baseUrl)
      const dropped = await admin.unsafe(`DROP DATABASE ${name}`).then(
        () => 'dropped',
        (error: unknown) => String(error)
      )
      await admin.close()
      expect(dropped).toBe('dropped')
    }, 120_000)
  })

  test('fresh install produces the current schema', async () => {
    const url = await createDatabase('fresh_install')

    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))

    const db = new SQL(url)
    expect(await pgTableExists(db, 'auth', 'account')).toBe(true)
    for (const [label, fact] of FACT_ENTRIES) {
      expect(`${label}=${await fact.pg(db)}`).toBe(`${label}=${fact.inCurrentSchema}`)
    }
    await db.close()
  }, 120_000)
})

// ---------------------------------------------------------------------------
// (x) The compiled-binary materialization path.
// ---------------------------------------------------------------------------

/**
 * The one path no other test in this file exercises, and the one whose failure
 * mode is invisible in dev.
 *
 * In a compiled binary the migration files are embedded, so `runMigrations`
 * writes them to a temp directory first. Drizzle v1 THROWS on a folder holding
 * `meta/_journal.json` — so if `materializeMigrations` ever wrote a `meta/`,
 * every binary boot would fail on migration while every `bun run` stayed green.
 * Asserting the absence of the directory is not enough on its own: drizzle's
 * own reader is run over the result, so the test fails the same way production
 * would rather than on a proxy for it.
 */
describe('embedded migration materialization', () => {
  const roots: string[] = []

  afterAll(() => {
    roots.forEach((root) => rmSync(root, { recursive: true, force: true }))
  })

  ;(['pg', 'sqlite'] as const).forEach((dialect) => {
    test(`materializes ${dialect} with no meta/ and a folder set drizzle can read`, async () => {
      const root = await materializeMigrations(dialect)
      roots.push(root)

      expect(existsSync(join(root, 'meta'))).toBe(false)
      expect(existsSync(join(root, 'meta', '_journal.json'))).toBe(false)

      // Drizzle's own reader, over the real materialized tree.
      const read = readMigrationFiles({ migrationsFolder: root })
      const expected = liveMigrationFolders(dialect === 'pg' ? 'drizzle' : 'drizzle/sqlite')
      expect(read.map((entry) => entry.name)).toEqual([...expected])

      // Each folder holds exactly the file drizzle looks for.
      expected.forEach((folder) => {
        expect(existsSync(join(root, folder, 'migration.sql'))).toBe(true)
      })
    })
  })
})

// ---------------------------------------------------------------------------
// Account identity backfill — POPULATED databases.
// ---------------------------------------------------------------------------

/**
 * The blocks above prove DDL ORDERING against EMPTY fixture databases. They
 * cannot say anything about DATA compatibility, and the `account.issuer`
 * migration is a data migration: it adds a nullable column, backfills every
 * existing row, and only then enforces UNIQUE (issuer, account_id).
 *
 * A real operator's account table has rows. Two failure modes live there and
 * are invisible to an empty fixture:
 *
 *  - the backfill computing the wrong issuer, which silently locks people out
 *    (a row whose issuer does not match is not found by credential lookups);
 *  - duplicate `(provider_id, account_id)` rows, legal before this release and
 *    rejected by the new index, which must abort the upgrade with something the
 *    operator can act on rather than a bare constraint error.
 *
 * These tests populate the newest release baseline and exercise both.
 */

const ACCOUNT_USERS = ['u1', 'u2'] as const

/** Rows a v0.22.2-era database plausibly holds: password + social, two users. */
const ACCOUNT_SEED = [
  { id: 'acc1', accountId: 'u1', providerId: 'credential', userId: 'u1' },
  { id: 'acc2', accountId: '11223344', providerId: 'google', userId: 'u1' },
  { id: 'acc3', accountId: 'u2', providerId: 'credential', userId: 'u2' },
  { id: 'acc4', accountId: '99887766', providerId: 'github', userId: 'u2' },
] as const

/**
 * Same external Google identity linked to a SECOND user, which the older schema
 * allows.
 */
const COLLIDING_ACCOUNT = {
  id: 'acc5',
  accountId: '11223344',
  providerId: 'google',
  userId: 'u2',
} as const

type SeedAccount = (typeof ACCOUNT_SEED)[number] | typeof COLLIDING_ACCOUNT

/** Issuer the backfill must produce for a seeded row. */
const expectedIssuer = (row: SeedAccount): string =>
  row.providerId === 'credential' ? 'local:credential' : `local:oauth:${row.providerId}`

const POPULATED_BASELINE: Baseline = BASELINES[BASELINES.length - 1] as Baseline

const seedSqliteAccounts = (path: string, rows: readonly SeedAccount[]): void => {
  const db = new BunSqlite(path)
  db.exec('PRAGMA foreign_keys = ON')
  const now = Date.now()
  ACCOUNT_USERS.forEach((id) => {
    db.query(
      `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at)
       VALUES (?, ?, ?, 1, ?, ?)`
    ).run(id, `User ${id}`, `${id}@example.com`, now, now)
  })
  rows.forEach((r) => {
    db.query(
      `INSERT INTO auth_account (id, account_id, provider_id, user_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(r.id, r.accountId, r.providerId, r.userId, now, now)
  })
  db.close()
}

describe('SQLite account identity backfill', () => {
  const dirs: string[] = []
  const freshDbPath = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'sovrium-issuer-'))
    dirs.push(dir)
    return join(dir, 'app.db')
  }

  afterAll(() => {
    dirs.forEach((d) => rmSync(d, { recursive: true, force: true }))
  })

  test('backfills every existing account row with the issuer its writer would use', async () => {
    const path = freshDbPath()
    seedSqlite(POPULATED_BASELINE, path)
    seedSqliteAccounts(path, ACCOUNT_SEED)

    // Pre-condition: the column under test genuinely does not exist yet,
    // so the assertions below cannot pass vacuously.
    const before = new BunSqlite(path)
    expect(sqliteColumnExists(before, 'auth_account', 'issuer')).toBe(false)
    before.close()

    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))

    const after = new BunSqlite(path)
    expect(sqliteColumnExists(after, 'auth_account', 'issuer')).toBe(true)
    expect(sqliteIndexExists(after, 'account_issuer_accountId_uidx')).toBe(true)

    const rows = after.query(`SELECT id, issuer FROM auth_account ORDER BY id`).all() as {
      id: string
      issuer: string | null
    }[]
    expect(rows).toEqual(ACCOUNT_SEED.map((r) => ({ id: r.id, issuer: expectedIssuer(r) })))

    // No row may be left NULL: a NULL issuer is invisible to credential
    // lookups and the unique index does not catch it (NULLs never collide).
    const nulls = after
      .query(`SELECT COUNT(*) AS n FROM auth_account WHERE issuer IS NULL`)
      .get() as {
      n: number
    }
    expect(nulls.n).toBe(0)
    after.close()
  }, 120_000)

  test('refuses to upgrade a database holding duplicate account identities', async () => {
    const path = freshDbPath()
    seedSqlite(POPULATED_BASELINE, path)
    seedSqliteAccounts(path, [...ACCOUNT_SEED, COLLIDING_ACCOUNT])

    const error = await Effect.runPromise(Effect.flip(runMigrations({ dialect: 'sqlite', path })))

    // Actionable: names the offending rows, not "UNIQUE constraint failed".
    expect(error.message).toContain('provider_id=google')
    expect(error.message).toContain('account_id=11223344')
    expect(error.message).toContain('Nothing has been changed')

    // And it must have changed nothing — refusing before the migration runs is
    // what makes this recoverable by deleting a row and starting again.
    const after = new BunSqlite(path)
    expect(sqliteColumnExists(after, 'auth_account', 'issuer')).toBe(false)
    expect(after.query(`SELECT COUNT(*) AS n FROM auth_account`).get()).toEqual({ n: 5 })
    after.close()
  }, 120_000)
})

const seedPostgresAccounts = async (
  databaseUrl: string,
  rows: readonly SeedAccount[]
): Promise<void> => {
  const client = new SQL(databaseUrl)
  for (const id of ACCOUNT_USERS) {
    await client.unsafe(`INSERT INTO "auth"."user" (id, name, email) VALUES ($1, $2, $3)`, [
      id,
      `User ${id}`,
      `${id}@example.com`,
    ])
  }
  for (const r of rows) {
    await client.unsafe(
      `INSERT INTO "auth"."account" (id, account_id, provider_id, user_id) VALUES ($1, $2, $3, $4)`,
      [r.id, r.accountId, r.providerId, r.userId]
    )
  }
  await client.close()
}

describe.skipIf(!dockerReachable)('PostgreSQL account identity backfill', () => {
  let container: StartedPostgreSqlContainer
  let baseUrl: string

  const withDb = (name: string): string => baseUrl.replace(/\/[^/?]+(\?|$)/, `/${name}$1`)

  const createDatabase = async (name: string): Promise<string> => {
    const admin = new SQL(baseUrl)
    await admin.unsafe(`CREATE DATABASE ${name}`)
    await admin.close()
    return withDb(name)
  }

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    baseUrl = container.getConnectionUri()
  }, 180_000)

  afterAll(async () => {
    await container?.stop()
  })

  test('backfills every existing account row with the issuer its writer would use', async () => {
    const url = await createDatabase('issuer_backfill')
    await seedPostgres(POPULATED_BASELINE, url)
    await seedPostgresAccounts(url, ACCOUNT_SEED)

    const before = new SQL(url)
    expect(await pgColumnExists(before, 'auth', 'account', 'issuer')).toBe(false)
    await before.close()

    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))

    const after = new SQL(url)
    expect(await pgColumnExists(after, 'auth', 'account', 'issuer')).toBe(true)
    expect(await pgIndexExists(after, 'auth', 'account_issuer_accountId_uidx')).toBe(true)

    const rows = await after.unsafe(`SELECT id, issuer FROM "auth"."account" ORDER BY id`)
    expect(rows.map((r: { id: string; issuer: string | null }) => ({ ...r }))).toEqual(
      ACCOUNT_SEED.map((r) => ({ id: r.id, issuer: expectedIssuer(r) }))
    )

    const nulls = await after.unsafe(
      `SELECT COUNT(*)::int AS n FROM "auth"."account" WHERE issuer IS NULL`
    )
    expect(nulls[0].n).toBe(0)
    await after.close()
  }, 120_000)

  test('refuses to upgrade a database holding duplicate account identities', async () => {
    const url = await createDatabase('issuer_collision')
    await seedPostgres(POPULATED_BASELINE, url)
    await seedPostgresAccounts(url, [...ACCOUNT_SEED, COLLIDING_ACCOUNT])

    const error = await Effect.runPromise(
      Effect.flip(runMigrations({ dialect: 'postgres', databaseUrl: url }))
    )

    expect(error.message).toContain('provider_id=google')
    expect(error.message).toContain('account_id=11223344')
    expect(error.message).toContain('Nothing has been changed')

    const after = new SQL(url)
    expect(await pgColumnExists(after, 'auth', 'account', 'issuer')).toBe(false)
    const count = await after.unsafe(`SELECT COUNT(*)::int AS n FROM "auth"."account"`)
    expect(count[0].n).toBe(5)
    await after.close()
  }, 120_000)
})

/**
 * `oauth_client.client_id` UNIQUE — the second identity constraint 0011 adds.
 *
 * `oauth_client` has shipped since v0.11.0 with no uniqueness on `client_id`,
 * while the OAuth-provider plugin enforces it THROUGH the database (it inserts
 * and catches the violation rather than looking up first). So duplicates are
 * reachable on a real operator's data, and `ADD CONSTRAINT … UNIQUE` can fail
 * mid-upgrade with a bare `duplicate key` naming nothing.
 *
 * These assert the guard REFUSES and leaves the database untouched — never that
 * it de-duplicates. Removing one of two clients sharing an id revokes a live
 * integration and cascades into its tokens and consents; the operator chooses.
 */

/** Two clients claiming the same id, which the older schema allows. */
const OAUTH_CLIENT_SEED = [
  { id: 'oc1', clientId: 'mcp-client-alpha' },
  { id: 'oc2', clientId: 'mcp-client-alpha' },
  { id: 'oc3', clientId: 'mcp-client-beta' },
] as const

const seedSqliteOauthClients = (path: string): void => {
  const db = new BunSqlite(path)
  const now = Date.now()
  OAUTH_CLIENT_SEED.forEach((c) => {
    db.query(
      `INSERT INTO auth_oauth_client (id, client_id, redirect_uris, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(c.id, c.clientId, '["https://mcp.example.com/callback"]', now, now)
  })
  db.close()
}

describe('SQLite OAuth client identity', () => {
  const dirs: string[] = []
  const freshDbPath = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'sovrium-oauthclient-'))
    dirs.push(dir)
    return join(dir, 'app.db')
  }

  afterAll(() => {
    dirs.forEach((d) => rmSync(d, { recursive: true, force: true }))
  })

  test('refuses to upgrade a database holding duplicate OAuth client ids', async () => {
    const path = freshDbPath()
    seedSqlite(POPULATED_BASELINE, path)
    seedSqliteOauthClients(path)

    const error = await Effect.runPromise(Effect.flip(runMigrations({ dialect: 'sqlite', path })))

    // Actionable: names the offending id, not "UNIQUE constraint failed".
    expect(error.message).toContain('client_id=mcp-client-alpha')
    expect(error.message).toContain('Nothing has been changed')
    expect(error.message).toContain('will not choose for you')

    // And it must have changed nothing — refusing BEFORE the migration runs is
    // what makes this recoverable by removing a row and starting again. Every
    // seeded row survives: the guard must never de-duplicate.
    const after = new BunSqlite(path)
    expect(sqliteIndexExists(after, 'auth_oauth_client_client_id_unique')).toBe(false)
    expect(after.query(`SELECT COUNT(*) AS n FROM auth_oauth_client`).get()).toEqual({ n: 3 })
    after.close()
  }, 120_000)

  test('upgrades cleanly once the duplicate is gone, and then enforces the constraint', async () => {
    // The other half of the contract: the guard must not be a permanent block.
    const path = freshDbPath()
    seedSqlite(POPULATED_BASELINE, path)
    seedSqliteOauthClients(path)
    const fixed = new BunSqlite(path)
    fixed.query(`DELETE FROM auth_oauth_client WHERE id = ?`).run('oc2')
    fixed.close()

    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))

    const after = new BunSqlite(path)
    expect(sqliteIndexExists(after, 'auth_oauth_client_client_id_unique')).toBe(true)
    // The constraint is live, not merely declared.
    expect(() =>
      after
        .query(
          `INSERT INTO auth_oauth_client (id, client_id, redirect_uris, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run('oc4', 'mcp-client-alpha', '["https://x.example.com/cb"]', Date.now(), Date.now())
    ).toThrow(/UNIQUE constraint failed/i)
    after.close()
  }, 120_000)
})

const seedPostgresOauthClients = async (databaseUrl: string): Promise<void> => {
  const client = new SQL(databaseUrl)
  for (const c of OAUTH_CLIENT_SEED) {
    await client.unsafe(
      `INSERT INTO "auth"."oauth_client" (id, client_id, redirect_uris)
       VALUES ($1, $2, ARRAY['https://mcp.example.com/callback'])`,
      [c.id, c.clientId]
    )
  }
  await client.close()
}

describe.skipIf(!dockerReachable)('PostgreSQL OAuth client identity', () => {
  let container: StartedPostgreSqlContainer
  let baseUrl: string

  const withDb = (name: string): string => baseUrl.replace(/\/[^/?]+(\?|$)/, `/${name}$1`)

  const createDatabase = async (name: string): Promise<string> => {
    const admin = new SQL(baseUrl)
    await admin.unsafe(`CREATE DATABASE ${name}`)
    await admin.close()
    return withDb(name)
  }

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    baseUrl = container.getConnectionUri()
  }, 180_000)

  afterAll(async () => {
    await container?.stop()
  })

  test('refuses to upgrade a database holding duplicate OAuth client ids', async () => {
    const url = await createDatabase('oauth_client_collision')
    await seedPostgres(POPULATED_BASELINE, url)
    await seedPostgresOauthClients(url)

    const error = await Effect.runPromise(
      Effect.flip(runMigrations({ dialect: 'postgres', databaseUrl: url }))
    )

    expect(error.message).toContain('client_id=mcp-client-alpha')
    expect(error.message).toContain('Nothing has been changed')
    expect(error.message).toContain('will not choose for you')

    const after = new SQL(url)
    expect(await pgIndexExists(after, 'auth', 'oauth_client_client_id_unique')).toBe(false)
    const count = await after.unsafe(`SELECT COUNT(*)::int AS n FROM "auth"."oauth_client"`)
    expect(count[0].n).toBe(3)
    await after.close()
  }, 120_000)

  test('upgrades cleanly once the duplicate is gone, and then enforces the constraint', async () => {
    const url = await createDatabase('oauth_client_resolved')
    await seedPostgres(POPULATED_BASELINE, url)
    await seedPostgresOauthClients(url)
    const fixer = new SQL(url)
    await fixer.unsafe(`DELETE FROM "auth"."oauth_client" WHERE id = 'oc2'`)
    await fixer.close()

    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))

    const after = new SQL(url)
    expect(await pgIndexExists(after, 'auth', 'oauth_client_client_id_unique')).toBe(true)
    // Explicit try/catch rather than `expect(...).rejects`: a `bun:sql` query is
    // a lazy thenable, and driving one through the rejects matcher hangs.
    const violation = await after
      .unsafe(
        `INSERT INTO "auth"."oauth_client" (id, client_id, redirect_uris)
         VALUES ('oc4', 'mcp-client-alpha', ARRAY['https://x.example.com/cb'])`
      )
      .then(
        () => null,
        (error: unknown) => error
      )
    expect(String(violation)).toMatch(/duplicate key|unique/i)
    await after.close()
  }, 120_000)
})

// ---------------------------------------------------------------------------
// Data compatibility over a POPULATED previous-release database.
// ---------------------------------------------------------------------------

/**
 * The account-identity and OAuth-client blocks above populate ONE table each,
 * to exercise ONE guard each. This block asks the orthogonal question: when an
 * operator's whole database goes through the upgrade, does the DATA come out
 * the other side intact and correct?
 *
 * That is not the same question as "did the migration exit 0", and it is the
 * question the empty fixtures cannot ask. Four shapes live here, each chosen
 * because it is a documented way real upgrades break and none of them is
 * observable on an empty database:
 *
 *  1. **A widening ALTER over populated rows.** `0011` adds seven columns to
 *     `auth.oauth_access_token`. The pre-existing payload — including
 *     `scopes`, whose STORAGE TYPE differs by dialect (`text[]` on Postgres,
 *     JSON-in-`text` on SQLite) — must survive unchanged, and the new columns
 *     must read NULL rather than a coerced default.
 *  2. **A `DEFAULT … NOT NULL` column added over populated rows.** `0011` adds
 *     `auth.team.member_count integer DEFAULT 0 NOT NULL` with NO backfill, so
 *     a team that really has three members reports zero afterwards. Pinned
 *     deliberately — see the test for why that is the correct contract and not
 *     a defect.
 *  3. **A UNIQUE index added over a column every existing row leaves NULL.**
 *     `0011` adds `team_member.membership_key` unbackfilled plus a UNIQUE index
 *     over it. Duplicate NULLs never collide on either engine, so the upgrade
 *     must succeed — the mirror image of the collision guards above, which
 *     abort on duplicate NON-NULL values.
 *  4. **Volume.** The `issuer` backfill is one `UPDATE … WHERE issuer IS NULL`.
 *     A page-limited or per-row rewrite would leave later rows NULL, which is
 *     silent (a NULL issuer is invisible to credential lookups and NULLs never
 *     trip the unique index). Seeding thousands of rows is what makes the
 *     "every row, not the first page" claim testable.
 *
 * All four are seeded into ONE database per dialect and migrated once: the
 * shapes are independent, and paying the migration per shape would multiply
 * runtime for no extra evidence.
 */

/** Fixed epoch millis — SQLite stores these columns as integers. */
const SEED_EPOCH_MS = 1_780_000_000_000

/** Token expiry, an hour past {@link SEED_EPOCH_MS}. */
const SEED_EXPIRY_MS = SEED_EPOCH_MS + 3_600_000

/** Scopes exactly as each dialect's writer stores them. */
const SEED_SCOPES = ['openid', 'profile'] as const

/** Analytics payload — `jsonb` on Postgres, JSON-in-`text` on SQLite. */
const SEED_PROPERTIES = { path: '/pricing', visits: 7 } as const

/** A stored object written before `file_storage_metadata.bucket` existed. */
const SEED_OBJECT_KEY = 'legacy/2025/portrait.png'

/**
 * Enough accounts that a page-limited backfill would leave some behind.
 *
 * Chosen against the two limits a naive implementation reaches for — a `LIMIT
 * 1000` page, and the ~999 SQLite parameter ceiling that pushes an `IN
 * (...)`-shaped rewrite into batching.
 */
const VOLUME_ACCOUNTS = 2000

/** Three members of one team, none of which the upgrade may lose. */
const TEAM_MEMBER_USERS = ['tm-user-a', 'tm-user-b', 'tm-user-c'] as const

const seedSqlitePopulated = (path: string): void => {
  const db = new BunSqlite(path)
  db.exec('PRAGMA foreign_keys = ON')

  db.query(`INSERT INTO auth_organization (id, name, slug, created_at) VALUES (?, ?, ?, ?)`).run(
    'org1',
    'Acme',
    'acme',
    SEED_EPOCH_MS
  )
  db.query(
    `INSERT INTO auth_team (id, name, organization_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run('team1', 'Operations', 'org1', SEED_EPOCH_MS, SEED_EPOCH_MS)
  TEAM_MEMBER_USERS.forEach((userId) => {
    db.query(
      `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at)
       VALUES (?, ?, ?, 1, ?, ?)`
    ).run(userId, `User ${userId}`, `${userId}@example.com`, SEED_EPOCH_MS, SEED_EPOCH_MS)
    db.query(
      `INSERT INTO auth_team_member (id, team_id, user_id, created_at) VALUES (?, ?, ?, ?)`
    ).run(`member-${userId}`, 'team1', userId, SEED_EPOCH_MS)
  })

  db.query(
    `INSERT INTO auth_oauth_client (id, client_id, redirect_uris, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(
    'client1',
    'integration-client',
    '["https://app.example.com/cb"]',
    SEED_EPOCH_MS,
    SEED_EPOCH_MS
  )
  db.query(
    `INSERT INTO auth_oauth_access_token
       (id, token, client_id, user_id, scopes, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    'token1',
    'opaque-token-value',
    'integration-client',
    'tm-user-a',
    JSON.stringify(SEED_SCOPES),
    SEED_EPOCH_MS,
    SEED_EXPIRY_MS
  )
  // A consent given before a connection could be read only: no access column yet.
  db.query(
    `INSERT INTO auth_oauth_consent (id, user_id, client_id, scopes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    'consent1',
    'tm-user-a',
    'integration-client',
    JSON.stringify(SEED_SCOPES),
    SEED_EPOCH_MS,
    SEED_EPOCH_MS
  )

  db.query(
    `INSERT INTO system_file_storage_metadata
       (id, key, filename, mime_type, size, storage_provider, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run('file1', SEED_OBJECT_KEY, 'portrait.png', 'image/png', 4096, 'local', SEED_EPOCH_MS)

  db.query(
    `INSERT INTO system_analytics_events
       (id, app_name, event_type, event_name, visitor_hash, session_hash, timestamp, properties)
     VALUES (?, 'default', 'pageview', 'view', 'visitor-hash', 'session-hash', ?, ?)`
  ).run('event1', SEED_EPOCH_MS, JSON.stringify(SEED_PROPERTIES))

  // One transaction: 4000 individually-committed inserts dominate the runtime.
  db.exec('BEGIN')
  Array.from({ length: VOLUME_ACCOUNTS }, (_, i) => i).forEach((i) => {
    db.query(
      `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at)
       VALUES (?, ?, ?, 1, ?, ?)`
    ).run(`bulk-${i}`, 'Bulk User', `bulk-${i}@example.com`, SEED_EPOCH_MS, SEED_EPOCH_MS)
    db.query(
      `INSERT INTO auth_account (id, account_id, provider_id, user_id, created_at, updated_at)
       VALUES (?, ?, 'google', ?, ?, ?)`
    ).run(`bulk-acct-${i}`, `external-${i}`, `bulk-${i}`, SEED_EPOCH_MS, SEED_EPOCH_MS)
  })
  db.exec('COMMIT')

  db.close()
}

describe('SQLite populated-database upgrade', () => {
  const dirs: string[] = []
  let dbPath = ''

  beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sovrium-populated-'))
    dirs.push(dir)
    dbPath = join(dir, 'app.db')
    seedSqlite(POPULATED_BASELINE, dbPath)
    seedSqlitePopulated(dbPath)

    // Pre-condition: the release under upgrade genuinely predates every column
    // asserted below, so none of those assertions can pass vacuously.
    const before = new BunSqlite(dbPath)
    expect(sqliteColumnExists(before, 'auth_team', 'member_count')).toBe(false)
    expect(sqliteColumnExists(before, 'auth_team_member', 'membership_key')).toBe(false)
    expect(sqliteColumnExists(before, 'auth_oauth_access_token', 'resources')).toBe(false)
    expect(sqliteColumnExists(before, 'system_file_storage_metadata', 'bucket')).toBe(false)
    expect(sqliteColumnExists(before, 'auth_oauth_consent', 'access')).toBe(false)
    before.close()

    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path: dbPath }))
  }, 300_000)

  test('records a consent given before the access choice as read and change', () => {
    const db = new BunSqlite(dbPath)
    const consent = db.query(`SELECT access FROM auth_oauth_consent WHERE id = 'consent1'`).get()
    db.close()
    // The engine reads an empty access as read only, so the upgrade must write
    // down what the consent screen promised rather than leave it empty.
    expect(consent).toEqual({ access: 'full' })
  })

  afterAll(() => {
    dirs.forEach((d) => rmSync(d, { recursive: true, force: true }))
  })

  test('preserves the payload of a row a widening ALTER passes over', () => {
    const db = new BunSqlite(dbPath)
    const row = db
      .query(
        `SELECT token, client_id, user_id, scopes, created_at, expires_at, resources, revoked, confirmation
         FROM auth_oauth_access_token WHERE id = 'token1'`
      )
      .get() as Record<string, unknown>
    db.close()

    // Every pre-existing value, unchanged — including the two integer
    // timestamps, which a careless rewrite to the Postgres `timestamptz` shape
    // would turn into strings.
    expect(row['token']).toBe('opaque-token-value')
    expect(row['client_id']).toBe('integration-client')
    expect(row['user_id']).toBe('tm-user-a')
    expect(row['created_at']).toBe(SEED_EPOCH_MS)
    expect(row['expires_at']).toBe(SEED_EXPIRY_MS)

    // `scopes` is `text` here and `text[]` on Postgres, so it reads back as the
    // JSON STRING it was written as — not as an array. Asserting the type is
    // the point: a caller that treats the two dialects alike is wrong, and this
    // is where that shows up.
    expect(typeof row['scopes']).toBe('string')
    expect(row['scopes']).toBe(JSON.stringify(SEED_SCOPES))

    // The columns 0011 adds arrive empty on an existing row. NULL, not a
    // coerced `''` or `'[]'`, is what distinguishes "never set" from "set to
    // nothing" for every reader downstream.
    expect(row['resources']).toBeNull()
    expect(row['revoked']).toBeNull()
    expect(row['confirmation']).toBeNull()
  })

  test('lands a DEFAULT NOT NULL column at its default, leaving the counter stale by design', () => {
    const db = new BunSqlite(dbPath)
    const team = db.query(`SELECT name, member_count FROM auth_team WHERE id = 'team1'`).get() as {
      name: string
      member_count: number
    }
    const members = db
      .query(`SELECT COUNT(*) AS n FROM auth_team_member WHERE team_id = 'team1'`)
      .get() as { n: number }
    db.close()

    // The team really has three members and the counter says zero. That is the
    // shipped contract, not a defect: `0011` adds the column with a DEFAULT and
    // no backfill, and Better Auth reconciles it lazily — `addTeamMemberWithLimit`
    // calls `syncTeamMemberCount` (which raises a counter that is BELOW the real
    // count) immediately before `reserveTeamSeat` reads it, so the seat limit is
    // evaluated against a freshly-synced value on the first membership change
    // after the upgrade. See
    // `vendor/better-auth/packages/better-auth/src/plugins/organization/adapter.ts`.
    //
    // Pinned rather than left implicit because both directions are hazards: a
    // well-meaning backfill added to `0011` would rewrite a released migration
    // (forbidden — the `when` timestamp is the apply key), and an upstream
    // change that dropped the lazy sync would silently un-cap every
    // pre-existing team's membership.
    expect(members.n).toBe(TEAM_MEMBER_USERS.length)
    expect(team.member_count).toBe(0)
    expect(team.name).toBe('Operations')
  })

  test('accepts a UNIQUE index over a column every pre-existing row leaves NULL', () => {
    const db = new BunSqlite(dbPath)
    expect(sqliteIndexExists(db, 'auth_team_member_membership_key_unique')).toBe(true)

    const rows = db
      .query(`SELECT id, user_id, membership_key FROM auth_team_member ORDER BY id`)
      .all() as { id: string; user_id: string; membership_key: string | null }[]
    db.close()

    // Three rows in, three rows out: duplicate NULLs do not collide, so the
    // index lands over unbackfilled data without the upgrade aborting. This is
    // the mirror of the collision guards above — those abort on duplicate
    // NON-NULL values, and conflating the two cases would either block every
    // upgrade or let a real collision through.
    expect(rows).toEqual(
      TEAM_MEMBER_USERS.map((userId) => ({
        id: `member-${userId}`,
        user_id: userId,
        membership_key: null,
      }))
    )
  })

  test('backfills every account row at volume, not merely the first page', () => {
    const db = new BunSqlite(dbPath)
    const total = db.query(`SELECT COUNT(*) AS n FROM auth_account`).get() as { n: number }
    const unbackfilled = db
      .query(`SELECT COUNT(*) AS n FROM auth_account WHERE issuer IS NULL`)
      .get() as { n: number }
    const distinct = db.query(`SELECT COUNT(DISTINCT issuer) AS n FROM auth_account`).get() as {
      n: number
    }
    const last = db
      .query(`SELECT issuer FROM auth_account WHERE id = ?`)
      .get(`bulk-acct-${VOLUME_ACCOUNTS - 1}`) as { issuer: string }
    db.close()

    expect(total.n).toBe(VOLUME_ACCOUNTS)
    // Not one row left behind. A NULL issuer is the silent failure: credential
    // lookups filter on it and NULLs never trip the unique index, so a
    // partially-backfilled table looks healthy and locks people out.
    expect(unbackfilled.n).toBe(0)
    // Every seeded row is a Google account, so exactly one issuer value is
    // correct — a backfill that wrote a per-row or per-batch constant instead
    // of deriving from `provider_id` would show up as a different count.
    expect(distinct.n).toBe(1)
    expect(last.issuer).toBe('local:oauth:google')
  })

  test('carries an untouched row through the upgrade with its value and its storage type', () => {
    const db = new BunSqlite(dbPath)
    const event = db
      .query(
        `SELECT properties, typeof(properties) AS properties_type,
                timestamp, typeof(timestamp) AS timestamp_type
         FROM system_analytics_events WHERE id = 'event1'`
      )
      .get() as Record<string, unknown>
    const file = db
      .query(
        `SELECT key, filename, size, bucket FROM system_file_storage_metadata WHERE id = 'file1'`
      )
      .get() as Record<string, unknown>
    db.close()

    // `properties` is JSON-in-`text` here and `jsonb` on Postgres; the stored
    // text must come back byte-identical rather than re-serialized with
    // different key order or spacing.
    expect(event['properties']).toBe(JSON.stringify(SEED_PROPERTIES))
    expect(event['properties_type']).toBe('text')
    expect(event['timestamp']).toBe(SEED_EPOCH_MS)
    expect(event['timestamp_type']).toBe('integer')

    expect(file['key']).toBe(SEED_OBJECT_KEY)
    expect(file['filename']).toBe('portrait.png')
    expect(file['size']).toBe(4096)
    // `0013` adds `bucket` with no backfill, and the MIGRATOR must not invent
    // one: attribution needs the app config (which bucket a column declares),
    // which `runMigrations` does not have. Recovery happens at boot instead —
    // `runStorageBucketBackfill`, covered end-to-end in
    // `specs/migrations/populated-upgrade-path.spec.ts`. Asserting NULL here
    // pins the division of labour: a value appearing at this layer would mean
    // something guessed an owner for an object it could not resolve, which is
    // exactly what failing closed exists to prevent.
    expect(file['bucket']).toBeNull()
  })
})

/**
 * The Postgres half of the populated-upgrade block.
 *
 * Run it: SQLite masks its differences. `scopes` is `text[]` here and plain
 * `text` there, `properties` is `jsonb` here and JSON-in-`text` there, and the
 * timestamps are `timestamptz` here and integers there. A claim that populated
 * upgrades are covered is only true of a run that reported `0 skip`.
 */
const seedPostgresPopulated = async (databaseUrl: string): Promise<void> => {
  const client = new SQL(databaseUrl)

  await client.unsafe(
    `INSERT INTO "auth"."organization" (id, name, slug, created_at) VALUES ('org1', 'Acme', 'acme', now())`
  )
  await client.unsafe(
    `INSERT INTO "auth"."team" (id, name, organization_id) VALUES ('team1', 'Operations', 'org1')`
  )
  for (const userId of TEAM_MEMBER_USERS) {
    await client.unsafe(`INSERT INTO "auth"."user" (id, name, email) VALUES ($1, $2, $3)`, [
      userId,
      `User ${userId}`,
      `${userId}@example.com`,
    ])
    await client.unsafe(
      `INSERT INTO "auth"."team_member" (id, team_id, user_id) VALUES ($1, 'team1', $2)`,
      [`member-${userId}`, userId]
    )
  }

  await client.unsafe(
    `INSERT INTO "auth"."oauth_client" (id, client_id, redirect_uris)
     VALUES ('client1', 'integration-client', ARRAY['https://app.example.com/cb'])`
  )
  await client.unsafe(
    `INSERT INTO "auth"."oauth_access_token"
       (id, token, client_id, user_id, scopes, created_at, expires_at)
     VALUES ('token1', 'opaque-token-value', 'integration-client', 'tm-user-a',
             $1::text[], to_timestamp($2 / 1000.0), to_timestamp($3 / 1000.0))`,
    // A JS array bound to a `text[]` parameter is serialized by `bun:sql` as a
    // comma-joined string, which Postgres rejects (`22P02`). The array literal
    // is built explicitly instead.
    [`{${SEED_SCOPES.map((scope) => `"${scope}"`).join(',')}}`, SEED_EPOCH_MS, SEED_EXPIRY_MS]
  )

  await client.unsafe(
    `INSERT INTO "system"."file_storage_metadata"
       (id, key, filename, mime_type, size, storage_provider)
     VALUES ('file1', $1, 'portrait.png', 'image/png', 4096, 'local')`,
    [SEED_OBJECT_KEY]
  )
  await client.unsafe(
    `INSERT INTO "system"."analytics_events"
       (id, app_name, event_type, event_name, visitor_hash, timestamp, properties)
     VALUES ('event1', 'default', 'pageview', 'view', 'visitor-hash',
             to_timestamp($1 / 1000.0), '${JSON.stringify(SEED_PROPERTIES)}'::jsonb)`,
    // The document is INLINE, not bound: a JSON string bound to a `jsonb`
    // parameter is JSON-encoded a second time by `bun:sql`, storing a jsonb
    // SCALAR STRING rather than an object — which then answers every `->>`
    // with NULL. The constant is a literal in this file, so there is nothing to
    // inject.
    [SEED_EPOCH_MS]
  )

  // `generate_series` rather than a 4000-round-trip loop: the volume claim is
  // about the BACKFILL's reach, and paying for the seeding round-trips would
  // make the test slow without making it stronger.
  await client.unsafe(
    `INSERT INTO "auth"."user" (id, name, email)
     SELECT 'bulk-' || g, 'Bulk User', 'bulk-' || g || '@example.com'
     FROM generate_series(0, $1) g`,
    [VOLUME_ACCOUNTS - 1]
  )
  await client.unsafe(
    `INSERT INTO "auth"."account" (id, account_id, provider_id, user_id)
     SELECT 'bulk-acct-' || g, 'external-' || g, 'google', 'bulk-' || g
     FROM generate_series(0, $1) g`,
    [VOLUME_ACCOUNTS - 1]
  )

  await client.close()
}

describe.skipIf(!dockerReachable)('PostgreSQL populated-database upgrade', () => {
  let container: StartedPostgreSqlContainer
  let url = ''

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const baseUrl = container.getConnectionUri()

    const admin = new SQL(baseUrl)
    await admin.unsafe('CREATE DATABASE populated_upgrade')
    await admin.close()
    url = baseUrl.replace(/\/[^/?]+(\?|$)/, '/populated_upgrade$1')

    await seedPostgres(POPULATED_BASELINE, url)
    await seedPostgresPopulated(url)

    const before = new SQL(url)
    expect(await pgColumnExists(before, 'auth', 'team', 'member_count')).toBe(false)
    expect(await pgColumnExists(before, 'auth', 'team_member', 'membership_key')).toBe(false)
    expect(await pgColumnExists(before, 'auth', 'oauth_access_token', 'resources')).toBe(false)
    expect(await pgColumnExists(before, 'system', 'file_storage_metadata', 'bucket')).toBe(false)
    await before.close()

    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
  }, 300_000)

  afterAll(async () => {
    await container?.stop()
  })

  test('preserves the payload of a row a widening ALTER passes over', async () => {
    const db = new SQL(url)
    const rows = await db.unsafe(
      `SELECT token, client_id, user_id, scopes,
              (EXTRACT(EPOCH FROM created_at) * 1000)::bigint AS created_ms,
              (EXTRACT(EPOCH FROM expires_at) * 1000)::bigint AS expires_ms,
              pg_typeof(scopes)::text AS scopes_type,
              resources, revoked, confirmation
       FROM "auth"."oauth_access_token" WHERE id = 'token1'`
    )
    await db.close()
    const row = rows[0] as Record<string, unknown>

    expect(row['token']).toBe('opaque-token-value')
    expect(row['client_id']).toBe('integration-client')
    expect(row['user_id']).toBe('tm-user-a')
    expect(Number(row['created_ms'])).toBe(SEED_EPOCH_MS)
    expect(Number(row['expires_ms'])).toBe(SEED_EXPIRY_MS)

    // The dialect divergence the SQLite twin pins from the other side: here
    // `scopes` really is an array-typed column and reads back as an array.
    expect(row['scopes_type']).toBe('text[]')
    expect(row['scopes']).toEqual([...SEED_SCOPES])

    expect(row['resources']).toBeNull()
    expect(row['revoked']).toBeNull()
    expect(row['confirmation']).toBeNull()
  }, 120_000)

  test('lands a DEFAULT NOT NULL column at its default, leaving the counter stale by design', async () => {
    const db = new SQL(url)
    const teams = await db.unsafe(`SELECT name, member_count FROM "auth"."team" WHERE id = 'team1'`)
    const members = await db.unsafe(
      `SELECT COUNT(*)::int AS n FROM "auth"."team_member" WHERE team_id = 'team1'`
    )
    await db.close()

    // Same contract as the SQLite twin, and the parity is the point: a
    // dialect-specific backfill added to one migration file and not the other
    // would give two installations of the same release different seat limits.
    expect(members[0].n).toBe(TEAM_MEMBER_USERS.length)
    expect(teams[0].member_count).toBe(0)
    expect(teams[0].name).toBe('Operations')
  }, 120_000)

  test('accepts a UNIQUE constraint over a column every pre-existing row leaves NULL', async () => {
    const db = new SQL(url)
    const rows = await db.unsafe(
      `SELECT id, user_id, membership_key FROM "auth"."team_member" ORDER BY id`
    )
    await db.close()

    expect(rows.map((r: Record<string, unknown>) => ({ ...r }))).toEqual(
      TEAM_MEMBER_USERS.map((userId) => ({
        id: `member-${userId}`,
        user_id: userId,
        membership_key: null,
      }))
    )
  }, 120_000)

  test('backfills every account row at volume, not merely the first page', async () => {
    const db = new SQL(url)
    const total = await db.unsafe(`SELECT COUNT(*)::int AS n FROM "auth"."account"`)
    const unbackfilled = await db.unsafe(
      `SELECT COUNT(*)::int AS n FROM "auth"."account" WHERE issuer IS NULL`
    )
    const distinct = await db.unsafe(
      `SELECT COUNT(DISTINCT issuer)::int AS n FROM "auth"."account"`
    )
    const last = await db.unsafe(`SELECT issuer FROM "auth"."account" WHERE id = $1`, [
      `bulk-acct-${VOLUME_ACCOUNTS - 1}`,
    ])
    await db.close()

    expect(total[0].n).toBe(VOLUME_ACCOUNTS)
    expect(unbackfilled[0].n).toBe(0)
    expect(distinct[0].n).toBe(1)
    expect(last[0].issuer).toBe('local:oauth:google')
  }, 120_000)

  test('carries an untouched row through the upgrade with its value and its storage type', async () => {
    const db = new SQL(url)
    const events = await db.unsafe(
      `SELECT pg_typeof(properties)::text AS properties_type,
              properties ->> 'path' AS path,
              (properties ->> 'visits')::int AS visits,
              (EXTRACT(EPOCH FROM timestamp) * 1000)::bigint AS timestamp_ms
       FROM "system"."analytics_events" WHERE id = 'event1'`
    )
    const files = await db.unsafe(
      `SELECT key, filename, size, bucket FROM "system"."file_storage_metadata" WHERE id = 'file1'`
    )
    await db.close()

    // `jsonb` here, JSON-in-`text` there: the VALUE is preserved on both, the
    // representation is not. Read through the JSON operators rather than
    // comparing the whole document — `bun:sql` hands a `jsonb` column back as a
    // parsed object in some query shapes and as its normalized text in others,
    // so a whole-document equality would be asserting the DRIVER's decoding
    // rather than that the row survived. Extracting keys asserts the stronger
    // claim: the payload is still queryable AS JSON after the upgrade.
    expect(events[0].properties_type).toBe('jsonb')
    expect(events[0].path).toBe(SEED_PROPERTIES.path)
    expect(events[0].visits).toBe(SEED_PROPERTIES.visits)
    expect(Number(events[0].timestamp_ms)).toBe(SEED_EPOCH_MS)

    expect(files[0].key).toBe(SEED_OBJECT_KEY)
    expect(files[0].filename).toBe('portrait.png')
    expect(files[0].size).toBe(4096)
    // The migrator does not attribute an owner it cannot resolve — see the
    // SQLite twin for why, and `populated-upgrade-path.spec.ts` for the
    // boot-time recovery that does.
    expect(files[0].bucket).toBeNull()
  }, 120_000)
})
