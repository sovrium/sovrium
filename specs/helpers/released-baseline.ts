/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Stand up a Postgres database at a PREVIOUS RELEASE's exact schema, so a spec can
 * exercise the upgrade path an operator actually takes: replace the binary, restart
 * over the database the old one left behind.
 *
 * ## Why a spec has to build its own database
 *
 * The E2E harness (`specs/fixtures/database.ts`) builds its template database by
 * applying TODAY'S migration set and clones it per test, so a fixture-provided
 * database is never "older" than the build under test. Reproducing an upgrade
 * therefore means creating a database and applying a **frozen** released migration
 * tree to it, then pointing the spawned server at it with `rawDatabaseUrl`.
 *
 * ## Two on-disk layouts, and why both readers stay
 *
 * Drizzle v1 replaced the flat `<NNNN>_<label>.sql` + `meta/_journal.json` layout
 * with one directory per migration, `<14 digits UTC>_<label>/migration.sql`, and
 * deleted the journal. The live tree ({@link CURRENT_MIGRATIONS_PG}) is in the new
 * layout; the vendored release fixtures ({@link RELEASED_BASELINE_PG}) are
 * deliberately NOT, because a converted fixture would be silently vacuous — see
 * {@link seedReleasedBaseline}. So every reader here handles both.
 *
 * ## The fixtures are frozen bytes
 *
 * `src/infrastructure/database/drizzle/__fixtures__/<version>/pg` is a byte-verbatim
 * copy of one release tag's `drizzle/` tree, in the layout that tag shipped. NEVER
 * regenerate one with `drizzle-kit generate`, and never run `drizzle-kit up` over
 * one: the `when` timestamps and the three-column bookkeeping table those releases
 * produced ARE the property under test. Regenerating produces fresh ones, destroying
 * the property while leaving every suite green. Copy from the tag instead
 * (`git show <tag>:drizzle/...`). `.prettierignore` covers the fixture tree so
 * formatting cannot touch it either.
 *
 * @see src/infrastructure/database/drizzle/migrate-upgrade-path.test.ts — the
 *      migrator-only sibling, which uses the same fixtures to test `runMigrations`
 *      in isolation rather than through a boot, and whose legacy seeder this file
 *      mirrors.
 */

import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Pool } from 'pg'

/** Frozen copy of the v0.22.2 release's Postgres migration tree (7 entries, v0 layout). */
export const RELEASED_BASELINE_PG = 'src/infrastructure/database/drizzle/__fixtures__/v0.22.2/pg'

/** The on-disk Postgres migration tree the CURRENT build ships (v1 folder layout). */
export const CURRENT_MIGRATIONS_PG = 'drizzle'

/** Whether a migration tree is in the pre-v1 flat layout (a `meta/_journal.json` beside the sql). */
const isLegacyLayout = (migrationsFolder: string): boolean =>
  existsSync(join(migrationsFolder, 'meta', '_journal.json'))

interface LegacyJournalEntry {
  readonly when: number
  readonly tag: string
}

const legacyJournal = (migrationsFolder: string): readonly LegacyJournalEntry[] =>
  (
    JSON.parse(readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf-8')) as {
      readonly entries: readonly LegacyJournalEntry[]
    }
  ).entries

/**
 * Every migration a tree ships, in apply order, named the way the database records it.
 *
 * In the v1 layout that is the DIRECTORY name (`20260830063526_perpetual_karma`) —
 * literally the value drizzle writes into `__drizzle_migrations.name` and the value
 * `sovrium migrate --dry-run` prints, which is what lets CLI-MIGRATE-006 assert on
 * the command's output without a translation step. Discovery mirrors drizzle's own
 * `readMigrationFiles`: subdirectories containing a `migration.sql`, ordered by
 * `localeCompare`. In the pre-v1 layout it is the journal tag (`0006_material_lizard`).
 *
 * Read at runtime rather than hardcoded: a spec that pins `'0011_crazy_beyonder'`
 * breaks the day someone appends a migration, which is the normal — and, since a
 * released migration may never be rewritten, the only — way to evolve the schema.
 */
export const migrationNames = (migrationsFolder: string): readonly string[] =>
  isLegacyLayout(migrationsFolder)
    ? legacyJournal(migrationsFolder).map((entry) => entry.tag)
    : readdirSync(migrationsFolder, { withFileTypes: true })
        .filter(
          (entry) =>
            entry.isDirectory() && existsSync(join(migrationsFolder, entry.name, 'migration.sql'))
        )
        .map((entry) => entry.name)
        .sort((a, b) => a.localeCompare(b))

/**
 * How many migrations a tree ships.
 *
 * Read rather than hardcoded, for the reason {@link migrationNames} is: a literal
 * count would turn every append into an unrelated spec failure.
 */
export const migrationCount = (migrationsFolder: string): number =>
  migrationNames(migrationsFolder).length

/**
 * The label half of a migration name — everything after the leading ordinal or
 * timestamp (`0006_material_lizard` and `20260731213247_material_lizard` both give
 * `material_lizard`).
 *
 * This is the ONE identity that survives the v0 → v1 layout change, which is what
 * {@link pendingMigrationNames} needs: the baseline fixture names its migrations the
 * old way and the live tree names the same migrations the new way.
 */
const migrationLabel = (name: string): string => name.replace(/^\d+_/, '')

/**
 * The migrations the current tree ships that a baseline has NOT applied, named as the
 * current tree names them.
 *
 * `drizzle-kit up` renamed every migration without reordering any, so the baseline's
 * migrations are still the leading run of the current tree — but that is a PREMISE,
 * not a guarantee, so it is checked by label rather than assumed. A silent mismatch
 * here would hand every caller a plausible-looking wrong answer; a throw names the
 * fixture that drifted.
 */
export const pendingMigrationNames = (
  currentFolder: string = CURRENT_MIGRATIONS_PG,
  baselineFolder: string = RELEASED_BASELINE_PG
): readonly string[] => {
  const current = migrationNames(currentFolder)
  const baseline = migrationNames(baselineFolder)

  baseline.forEach((name, index) => {
    const shipped = current[index]
    if (shipped === undefined || migrationLabel(shipped) !== migrationLabel(name)) {
      throw new Error(
        `${baselineFolder} is not a prefix of ${currentFolder}: entry ${index} is ${name}, ` +
          `but the current tree has ${shipped ?? '<nothing>'}. A released migration was ` +
          `renamed, reordered or deleted — see the Released Migration Immutability gate.`
      )
    }
  })

  return current.slice(baseline.length)
}

/**
 * Create a fresh, EMPTY database on the E2E Postgres container — no migrations applied,
 * no `auth` schema, no `__drizzle_migrations` table.
 *
 * This is the "fresh install" starting point, and it is the only state in which
 * Layer-A-before-Layer-B ordering is OBSERVABLE. On a released baseline `auth.user`
 * already exists, so the dynamic DDL would succeed in either order and an ordering
 * assertion made there proves nothing. On an empty database a `type: 'user'` field's
 * `FOREIGN KEY … REFERENCES auth.user(id)` cannot be created until the migration set
 * has run, so the constraint's existence afterwards IS the ordering evidence.
 *
 * The `vector` extension is created up front for the same reason
 * {@link seedReleasedBaseline} does it: migration 0000 declares a `vector(1536)` column
 * and would fail without it. That is environment preparation the container image would
 * normally carry, not schema.
 *
 * Named `sovrium_test_*` so the harness's age-aware orphan sweep
 * (`DatabaseTemplateManager.dropOrphanedTestDatabases`) reaps it if a run dies before
 * {@link dropReleasedBaseline}, which drops these exactly as it drops a baseline.
 *
 * @returns The `DATABASE_URL` of the empty database.
 */
export const createEmptyDatabase = async (): Promise<string> => {
  const containerUrl = process.env.TEST_DATABASE_CONTAINER_URL
  if (!containerUrl) {
    throw new Error(
      'TEST_DATABASE_CONTAINER_URL is unset — specs/global-setup.ts did not publish the Postgres container URL'
    )
  }

  const name = `sovrium_test_baseline_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`

  const adminUrl = new URL(containerUrl)
  adminUrl.pathname = '/postgres'
  const admin = new Pool({ connectionString: adminUrl.toString() })
  try {
    await admin.query(`CREATE DATABASE "${name}"`)
  } finally {
    await admin.end()
  }

  const targetUrl = new URL(containerUrl)
  targetUrl.pathname = `/${name}`
  const target = targetUrl.toString()

  const pool = new Pool({ connectionString: target })
  try {
    // Migration 0000 creates a vector(1536) column — the extension must exist first.
    await pool.query('CREATE EXTENSION IF NOT EXISTS vector')
  } finally {
    await pool.end()
  }

  return target
}

/**
 * Reproduce what drizzle 0.45 wrote, rather than what v1 would write.
 *
 * Driving the v1 migrator at a pre-v1 fixture is impossible — its reader throws on
 * `meta/_journal.json` — but converting the fixtures would be worse than impossible:
 * it would be silently VACUOUS. A converted fixture seeds the five-column
 * `__drizzle_migrations` that v1 creates, so the one-time v0 → v1 table upgrade every
 * existing install takes exactly once on its first boot of this build would never run,
 * and every spec here would stay green while proving nothing about the population that
 * actually upgrades.
 *
 * So this reproduces the 0.45 writer verbatim, mirroring the seeder in
 * `migrate-upgrade-path.test.ts`:
 *
 *   - split each `<tag>.sql` on `--> statement-breakpoint` and execute the parts
 *   - create the THREE-column table (`id SERIAL PRIMARY KEY, hash text NOT NULL,
 *     created_at bigint`) in schema `drizzle`
 *   - insert `(hash = sha256(whole file), created_at = the journal's MILLISECOND
 *     `when`)` — no `name`, no `applied_at`, because neither column existed
 *
 * The millisecond `created_at` is not incidental: it is what forces the boot under
 * test to reconcile a legacy row against a folder name carrying only seconds.
 */
const applyLegacyBaseline = async (pool: Pool, migrationsFolder: string): Promise<void> => {
  await pool.query('CREATE SCHEMA IF NOT EXISTS "drizzle"')
  await pool.query(
    'CREATE TABLE IF NOT EXISTS "drizzle"."__drizzle_migrations" (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)'
  )

  for (const entry of legacyJournal(migrationsFolder)) {
    const text = readFileSync(join(migrationsFolder, `${entry.tag}.sql`), 'utf-8')
    for (const statement of text.split('--> statement-breakpoint')) {
      if (statement.trim().length > 0) await pool.query(statement)
    }
    await pool.query(
      'INSERT INTO "drizzle"."__drizzle_migrations" (hash, created_at) VALUES ($1, $2)',
      [createHash('sha256').update(text).digest('hex'), entry.when]
    )
  }
}

/**
 * Create a fresh database on the E2E Postgres container and bring it to the exact
 * schema {@link RELEASED_BASELINE_PG} shipped — bookkeeping table included.
 *
 * Dispatches on the tree's LAYOUT, because the two cases mean different things. A
 * pre-v1 fixture is seeded by {@link applyLegacyBaseline}, which leaves the database
 * in the state a real operator's install is in right before it first boots this build.
 * The live `drizzle/` tree is seeded by the v1 migrator itself, which is what a caller
 * passing {@link CURRENT_MIGRATIONS_PG} is asking for: a database already AT the
 * current schema, with the modern named rows, to corrupt or to leave healthy.
 *
 * Named `sovrium_test_*` so the harness's age-aware orphan sweep
 * (`DatabaseTemplateManager.dropOrphanedTestDatabases`) reaps it if a run dies before
 * {@link dropReleasedBaseline}.
 *
 * @returns The `DATABASE_URL` of the seeded database.
 */
export const seedReleasedBaseline = async (
  migrationsFolder: string = RELEASED_BASELINE_PG
): Promise<string> => {
  const target = await createEmptyDatabase()

  const pool = new Pool({ connectionString: target })
  try {
    if (isLegacyLayout(migrationsFolder)) {
      await applyLegacyBaseline(pool, migrationsFolder)
    } else {
      await migrate(drizzle({ client: pool }), { migrationsFolder })
    }
  } finally {
    await pool.end()
  }

  return target
}

/**
 * Execute arbitrary SQL against an already-seeded baseline database, in order, on one
 * connection.
 *
 * ## Why this exists
 *
 * The baseline fixtures are EMPTY. A suite built on them proves DDL ordering and never
 * data compatibility: a `UNIQUE(...)` index added over a populated table containing
 * duplicate rows passes every existing test and still fails on a real operator's
 * database. That is the whole class of upgrade failure Atlas calls `data_depend`, and it
 * is the class the `--check` pre-flight exists to catch — so its specs cannot be written
 * without a way to POPULATE a previous-release database first.
 *
 * ## Why raw SQL rather than typed inserts
 *
 * The rows a spec needs here are deliberately INVALID under today's schema — two accounts
 * that collide on `(provider_id, account_id)`, two OAuth clients sharing a `client_id`, a
 * `__drizzle_migrations` row carrying a hash that no longer matches its file. None of
 * them can be written through a typed API, because every typed API is the thing that
 * would reject them. Raw SQL against the previous release's shape is the only honest way
 * to reproduce a database an older binary legitimately produced.
 *
 * ## What it must never be used for
 *
 * Never mutate `drizzle/**` or the `__fixtures__/` trees to set up a case. Those are
 * byte-frozen copies of release tags, and both halves of a migration's identity — the
 * name (the folder name, or the journal tag in a pre-v1 fixture) and the sha256 of its
 * SQL — ARE the property under test. New rows go here, at runtime, against the
 * database — never by re-running `drizzle-kit generate`.
 *
 * @param databaseUrl - a URL returned by {@link seedReleasedBaseline} or
 *                      {@link createEmptyDatabase}
 * @param statements - executed sequentially; the first failure rejects, so a broken
 *                     fixture surfaces as a setup error rather than as a mysterious
 *                     assertion failure later
 */
export const seedBaselineRows = async (
  databaseUrl: string,
  statements: readonly string[]
): Promise<void> => {
  const pool = new Pool({ connectionString: databaseUrl })
  try {
    for (const statement of statements) {
      await pool.query(statement)
    }
  } finally {
    await pool.end()
  }
}

/**
 * Two `auth.account` rows that collide on `(provider_id, account_id)`.
 *
 * `drizzle/20260826115558_crazy_beyonder/migration.sql` backfills `issuer` and adds a UNIQUE index over
 * `(issuer, account_id)`. The backfill maps `provider_id` injectively, so these two rows
 * collide after it if and only if they collide before it — which makes this fixture an
 * exact reproduction of the refusal, not an approximation of one.
 *
 * The v0.22.2 baseline predates both the column and the index, so the pre-flight probe's
 * "already upgraded, nothing to do" short-circuit does not fire and the rows are visible
 * to it.
 */
export const DUPLICATE_ACCOUNT_IDENTITY_ROWS: readonly string[] = [
  `INSERT INTO "auth"."user" (id, name, email) VALUES ('user-collide', 'Collision Owner', 'collide@example.com')`,
  `INSERT INTO "auth"."account" (id, account_id, provider_id, user_id)
     VALUES ('acct-a', '11223344', 'google', 'user-collide')`,
  `INSERT INTO "auth"."account" (id, account_id, provider_id, user_id)
     VALUES ('acct-b', '11223344', 'google', 'user-collide')`,
]

/**
 * Two `auth.oauth_client` rows sharing a `client_id`.
 *
 * `drizzle/20260826115558_crazy_beyonder/migration.sql` adds `oauth_client_client_id_unique`. The v0.22.2
 * baseline carries only the plain `oauthClient_clientId_idx` btree index, which the
 * pre-flight probe deliberately does not mistake for the constraint — so these rows are
 * accepted by the old shape and rejected by the new one, which is the condition under
 * test.
 *
 * `redirect_uris` is the one non-defaulted NOT NULL column; `user_id` is nullable, so
 * these rows need no `auth.user` parent.
 */
export const DUPLICATE_OAUTH_CLIENT_ID_ROWS: readonly string[] = [
  `INSERT INTO "auth"."oauth_client" (id, client_id, redirect_uris)
     VALUES ('client-a', 'shared-client-id', ARRAY['https://a.example.com/callback'])`,
  `INSERT INTO "auth"."oauth_client" (id, client_id, redirect_uris)
     VALUES ('client-b', 'shared-client-id', ARRAY['https://b.example.com/callback'])`,
]

/**
 * Read one row from a seeded baseline database.
 *
 * The `executeQuery` fixture targets the per-test CLONE of the template, not the
 * database a spec seeded itself, so baseline assertions need their own connection.
 */
export const queryBaseline = async <T>(databaseUrl: string, sql: string): Promise<T> => {
  const pool = new Pool({ connectionString: databaseUrl })
  try {
    const result = await pool.query(sql)
    return result.rows[0] as T
  } finally {
    await pool.end()
  }
}

/** Count applied migrations in a seeded baseline database. */
export const appliedMigrationCount = async (databaseUrl: string): Promise<number> => {
  const row = await queryBaseline<{ n: number }>(
    databaseUrl,
    'SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations'
  )
  return Number(row.n)
}

/** Whether a relation exists, e.g. `'auth.oauth_resource'`. */
export const baselineRelationExists = async (
  databaseUrl: string,
  qualifiedName: string
): Promise<boolean> => {
  const row = await queryBaseline<{ present: boolean }>(
    databaseUrl,
    `SELECT to_regclass('${qualifiedName}') IS NOT NULL AS present`
  )
  return row.present
}

/** Drop a seeded baseline database. Best-effort: the orphan sweep reaps leftovers. */
export const dropReleasedBaseline = async (databaseUrl: string): Promise<void> => {
  const name = new URL(databaseUrl).pathname.slice(1)
  const adminUrl = new URL(databaseUrl)
  adminUrl.pathname = '/postgres'
  const admin = new Pool({ connectionString: adminUrl.toString() })
  try {
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
  } catch {
    // Best-effort — leftovers match `sovrium_test_%` and are reaped by the sweep.
  } finally {
    await admin.end()
  }
}
