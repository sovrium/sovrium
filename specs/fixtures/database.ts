/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Pool } from 'pg'
import type { ExecuteQueryFn } from './types'

// =============================================================================
// Database Template Manager
// =============================================================================

/**
 * One-line description of a thrown value for a warning log.
 *
 * `pg` surfaces connection failures as an `AggregateError` whose own `message`
 * is empty, so the nested errors have to be unwrapped or the log says nothing.
 */
const summarizeError = (error: unknown): string =>
  error instanceof AggregateError
    ? `AggregateError(${error.errors?.length ?? 0}): ${error.errors?.map((e: any) => e?.message ?? String(e)).join('; ')}`
    : error instanceof Error
      ? error.message || error.constructor.name
      : String(error) || 'unknown error'

/**
 * PostgreSQL SQLSTATEs that abort the WHOLE transaction and are safe to replay:
 *
 *   40P01 deadlock_detected     — this session was chosen as the victim
 *   40001 serialization_failure — the transaction could not be serialized
 *
 * In both cases the server has already rolled the transaction back in full, so
 * the losing attempt applied nothing and re-running the same statements starts
 * from a clean slate. Replaying is not papering over a defect: a deadlock is a
 * lock-ordering accident between two individually well-formed transactions, and
 * PostgreSQL documents retry as the prescribed remedy for the victim.
 *
 * In a real AB-BA deadlock between two `pg` clients, the driver rejects with a
 * `DatabaseError` carrying `code: '40P01'` and `message: 'deadlock detected'`, and
 * exactly one of the two transactions is rejected. The predicate keys on `code` and
 * never on the message, so a spec that legitimately asserts on the words "deadlock
 * detected" is not silently retried behind its own back.
 */
const PG_RETRYABLE_TRANSACTION_CODES = new Set(['40P01', '40001'])

const isRetryablePgConcurrencyError = (error: unknown): boolean => {
  const code = (error as { code?: unknown } | null | undefined)?.code
  return typeof code === 'string' && PG_RETRYABLE_TRANSACTION_CODES.has(code)
}

/** Total attempts — not retries — for a statement list aborted by a concurrency error. */
const PG_CONCURRENCY_MAX_ATTEMPTS = 3

/**
 * Server settings for every PostgreSQL the E2E harness starts: the local
 * testcontainers instance (`specs/global-setup.ts`) and the CI shared container
 * (`specs/ci/setup-shared-containers.ts`). One list, so the two cannot drift.
 *
 * Everything past the first two lines trades durability for disk, which a throwaway
 * test cluster never needs. Each test clones a template, and with the default
 * `wal_level=replica` every clone, every migration and every row a spec writes goes
 * through the WAL first, so the cluster's on-disk footprint grows faster than the
 * databases it holds (the clones themselves are dropped after each test).
 * `wal_level=minimal` (which requires `max_wal_senders=0`) skips WAL for bulk
 * operations on relations created in the same transaction; `fsync`,
 * `synchronous_commit` and `full_page_writes` off remove the flushes and the full-page
 * images; a small `max_wal_size` with a short `checkpoint_timeout` recycles segments
 * instead of letting `pg_wal` grow to the default 1 GB between checkpoints. Nothing in
 * `src/` depends on logical decoding or replication, so no spec can observe the
 * difference.
 */
export const E2E_POSTGRES_SETTINGS: ReadonlyArray<readonly [string, string]> = [
  ['max_connections', '400'],
  ['idle_session_timeout', '30000'],
  ['wal_level', 'minimal'],
  ['max_wal_senders', '0'],
  ['fsync', 'off'],
  ['synchronous_commit', 'off'],
  ['full_page_writes', 'off'],
  ['max_wal_size', '512MB'],
  ['checkpoint_timeout', '60s'],
]

/** {@link E2E_POSTGRES_SETTINGS} as `postgres` command-line arguments (`-c key=value`). */
export function e2ePostgresCommandArgs(): string[] {
  return E2E_POSTGRES_SETTINGS.flatMap(([key, value]) => ['-c', `${key}=${value}`])
}

/**
 * Environment variable carrying this Playwright run's tag. `globalSetup` sets
 * it once; workers inherit it. {@link generateTestDatabaseName} appends it to
 * every database name, so the global teardown can drop exactly this run's
 * databases ({@link DatabaseTemplateManager.dropRunDatabases}) on a container
 * that concurrent runs share, without the age heuristic the orphan sweep needs.
 */
export const E2E_RUN_TAG_ENV = 'SOVRIUM_E2E_RUN_TAG'

const RUN_TAG_PATTERN = /^[0-9a-f]{8}$/

/** A fresh run tag: 8 lowercase hex characters. */
export function newE2eRunTag(): string {
  return randomUUID().slice(0, 8)
}

/** This process's run tag, or `undefined` when unset or malformed. */
export function currentE2eRunTag(): string | undefined {
  const tag = process.env[E2E_RUN_TAG_ENV]
  return tag !== undefined && RUN_TAG_PATTERN.test(tag) ? tag : undefined
}

/**
 * Replay `run` when PostgreSQL aborts it as a deadlock / serialization victim.
 *
 * The counterparty is normally the spawned app server, not another fixture. A spec that
 * resets its schema mid-test — `DROP SCHEMA public CASCADE`, the standard preamble
 * before re-booting with a different table set — races any request the PREVIOUS server
 * is still draining. Postgres names both sides of the cycle:
 *
 *   Process A waits for AccessExclusiveLock on relation X; blocked by B.
 *   Process B waits for RowExclusiveLock on relation Y; blocked by A.
 *   Process A: DROP SCHEMA IF EXISTS public CASCADE
 *   Process B: INSERT INTO "applications" (...) VALUES (...) RETURNING *
 *
 * CASCADE takes its locks one relation at a time, so it holds Y and wants X
 * while the in-flight INSERT holds X and wants Y — textbook AB-BA. The app
 * server does not retry, so by the time the victim replays, the winner has
 * committed and released everything: the replay finds an uncontended schema.
 * That is why retrying converges here instead of simply re-colliding.
 *
 * Each retry is logged in the same shape as `dropDatabase retry` below, so an
 * emerging rate stays greppable in CI output rather than silently absorbed.
 */
export async function withPgConcurrencyRetry<T>(
  run: () => Promise<T>,
  sql: string | readonly string[]
): Promise<T> {
  let lastError: unknown
  for (let attempt = 1; attempt <= PG_CONCURRENCY_MAX_ATTEMPTS; attempt++) {
    try {
      return await run()
    } catch (error) {
      if (!isRetryablePgConcurrencyError(error) || attempt === PG_CONCURRENCY_MAX_ATTEMPTS) {
        throw error
      }
      lastError = error
      const firstStatement = typeof sql === 'string' ? sql : (sql[0] ?? '')
      console.warn(
        `[e2e-fixture] executeQuery retry attempt=${attempt + 1} code=${
          (error as { code: string }).code
        } sql=${firstStatement.slice(0, 80)}`
      )
      // Randomised backoff so two fixtures that collided do not re-collide in
      // lockstep. The absolute delay only has to outlast the winner's commit.
      await new Promise((resolve) => setTimeout(resolve, 100 * attempt + Math.random() * 100))
    }
  }
  throw lastError
}

/**
 * Database Template Manager for Fast Test Isolation
 *
 * Strategy:
 * 1. Create a template database once with all migrations applied
 * 2. For each test, duplicate the template into a new database (fast operation)
 * 3. Tests run against isolated databases in parallel
 * 4. Cleanup drops test databases after completion
 *
 * Benefits:
 * - Fast: Database duplication is ~10-100x faster than running migrations
 * - Isolated: Each test gets a pristine database copy
 * - Parallel: Tests can run concurrently without interference
 */
export class DatabaseTemplateManager {
  private templateDbName = 'sovrium_test_template'
  private adminConnectionUrl: string
  private adminPool: Pool

  constructor(private containerConnectionUrl: string) {
    // Extract admin connection (connect to 'postgres' database for admin operations)
    const url = new URL(containerConnectionUrl)
    url.pathname = '/postgres'
    this.adminConnectionUrl = url.toString()

    // Single persistent pool reused for all admin operations (duplicate, drop, cleanup). A
    // pool per operation would create and destroy hundreds of them per run and exhaust the
    // connections.
    //
    // `idle_session_timeout=0` for these sessions only: the container cuts any session idle
    // for 30 s (`E2E_POSTGRES_SETTINGS`), and a worker whose event loop is held longer than
    // that (a SQLite load shape seeding 100,000 rows in-process after a PostgreSQL one) would
    // find its idle admin connection terminated ("terminating connection due to idle-session
    // timeout"), an error the pool re-raises, failing the test it lands in when nothing
    // listens. The pool's own idle timeout (10 s) still closes them client-side; the listener
    // below logs a connection the server closed anyway, and the next query opens a fresh one.
    this.adminPool = new Pool({
      connectionString: this.adminConnectionUrl,
      max: 3,
      connectionTimeoutMillis: 10_000,
      options: '-c idle_session_timeout=0',
    })
    this.adminPool.on('error', (error) => {
      console.warn(
        `[e2e-fixture] admin pool: an idle connection was closed (${summarizeError(error)}); the next query opens another`
      )
    })
  }

  /**
   * Create template database and run all migrations
   * Called once during global setup
   *
   * Concurrency safety (CI shared-container mode):
   * - Serialized across concurrent jobs via pg_advisory_lock on the template name hash.
   * - Orphan cleanup is age-aware: only drops test DBs older than ACTIVE_TEST_DB_AGE_MS
   *   (default 30 min) so concurrent jobs' running DBs are never destroyed.
   * - Idempotent: if template already exists when lock is acquired, skips rebuild.
   */
  async createTemplate(): Promise<void> {
    // Wait for container to be fully ready
    await this.waitForContainerReady()

    // Acquire advisory lock to serialize concurrent setup across jobs.
    // The lock key is a stable 32-bit hash of the template name.
    const lockKey = this.computeAdvisoryLockKey(this.templateDbName)
    await this.adminPool.query('SELECT pg_advisory_lock($1)', [lockKey])

    try {
      // If another job just built the template, skip rebuild to avoid nuking their state.
      if (await this.templateExists()) {
        return
      }

      // Clean up orphaned test databases from previous runs (age-aware — skips
      // databases younger than ACTIVE_TEST_DB_AGE_MS to protect concurrent jobs)
      await this.dropOrphanedTestDatabases()

      // Drop template if exists (for clean slate — reached only if templateExists()
      // returned false, e.g. partial prior failure)
      await this.dropDatabaseWithPool(this.adminPool, this.templateDbName)

      // Create fresh template database
      await this.adminPool.query(`CREATE DATABASE "${this.templateDbName}"`)

      // Run migrations on template
      const templateUrl = this.getTemplateUrl()
      const templatePool = new Pool({ connectionString: templateUrl })
      // No `schema` option: drizzle v1 dropped it from the client config in favour of
      // RQB v2's `relations`, and nothing here uses the relational query builder — this
      // client exists only to hand `migrate()` a connection.
      const db = drizzle({ client: templatePool })

      try {
        // Enable pgvector extension before running migrations (required by ai_embeddings table)
        await templatePool.query('CREATE EXTENSION IF NOT EXISTS vector')

        await migrate(db, { migrationsFolder: './drizzle' })

        // Clear checksum table to ensure tests start with clean state
        // Migration audit trail tables are created by Drizzle migrations, but may have
        // residual data from previous test runs if template was reused.
        await templatePool.query(`DELETE FROM system.schema_checksum`)
      } finally {
        await templatePool.end()
      }

      // Disallow normal connections to the template database.
      // PostgreSQL's CREATE DATABASE ... TEMPLATE bypasses this restriction,
      // but it prevents "source database is being accessed" errors when
      // multiple shards try to clone the template concurrently.
      await this.adminPool.query(`ALTER DATABASE "${this.templateDbName}" ALLOW_CONNECTIONS false`)
    } finally {
      await this.adminPool.query('SELECT pg_advisory_unlock($1)', [lockKey])
    }
  }

  /**
   * Check if the template database already exists, is ready, AND was built from the
   * current migration set.
   *
   * "Ready" = ALLOW_CONNECTIONS=false (set as the final step of createTemplate, so this
   * is the "fully built" signal).
   *
   * "Built from current migration set" = every migration folder under `drizzle/` is
   * recorded in the template's `drizzle.__drizzle_migrations` table, under its own name
   * and with the SHA-256 of its `migration.sql`. The NAME is what Drizzle uses to decide
   * whether a migration has been applied; the hash rides along as an integrity check, so
   * a rebuilt-but-renamed migration and a silently edited one are both caught. If a
   * migration was renamed or its content changed, the template must be rebuilt —
   * otherwise every cloned test DB starts with that migration marked as un-applied, and
   * the test server's startup `runMigrations()` re-runs DDL against an already-populated
   * database, exploding on the first non-idempotent statement
   * (`CREATE TABLE "auth"."account"` and similar).
   */
  private async templateExists(): Promise<boolean> {
    const result = await this.adminPool.query(
      `SELECT datallowconn FROM pg_database WHERE datname = $1`,
      [this.templateDbName]
    )
    if (result.rows.length === 0) return false
    if (result.rows[0].datallowconn !== false) return false
    return await this.templateMatchesCurrentMigrations()
  }

  /**
   * Compare the migrations recorded in the template's `drizzle.__drizzle_migrations`
   * table to the migration folders the current `drizzle/` tree ships.
   *
   * Returns true only when every shipped migration is recorded under its own name AND
   * with the SHA-256 of its `migration.sql`. Any mismatch — a missing name, a divergent
   * hash, or a table that predates the `name` column and therefore cannot answer the
   * question at all — returns false, forcing a rebuild on the next createTemplate().
   */
  private async templateMatchesCurrentMigrations(): Promise<boolean> {
    const expected = await this.currentMigrations()
    // No migrations to apply, so any template state is acceptable.
    if (expected.length === 0) return true

    // Template has ALLOW_CONNECTIONS=false; flip it briefly to read the migrations table,
    // then restore the original state so concurrent shards can clone safely.
    await this.adminPool.query(`ALTER DATABASE "${this.templateDbName}" ALLOW_CONNECTIONS true`)
    const verifyPool = new Pool({ connectionString: this.getTemplateUrl(), max: 1 })
    try {
      const { rows } = await verifyPool.query<{ name: string | null; hash: string }>(
        `SELECT name, hash FROM drizzle.__drizzle_migrations ORDER BY created_at`
      )
      const recorded = new Map(rows.filter((r) => r.name !== null).map((r) => [r.name!, r.hash]))
      return expected.every((migration) => recorded.get(migration.name) === migration.hash)
    } catch {
      // Missing __drizzle_migrations / drizzle schema, or a pre-v1 table with no `name`
      // column = stale or corrupted template.
      return false
    } finally {
      await verifyPool.end()
      await this.adminPool.query(`ALTER DATABASE "${this.templateDbName}" ALLOW_CONNECTIONS false`)
    }
  }

  /**
   * Every migration the current `drizzle/` tree ships, as `(name, sha256)`.
   *
   * Discovery mirrors drizzle's own `readMigrationFiles`: subdirectories of `drizzle/`
   * that contain a `migration.sql`, named by the directory. `drizzle/sqlite/` holds no
   * `migration.sql` of its own and is therefore skipped by exactly the same predicate
   * drizzle uses — not by a special case that could drift away from it. Drizzle stores
   * plain SHA-256 over the file content in `drizzle.__drizzle_migrations.hash`, so these
   * values are directly comparable.
   */
  private async currentMigrations(): Promise<readonly { name: string; hash: string }[]> {
    const entries = await readdir('drizzle', { withFileTypes: true })
    const folders = entries
      .filter(
        (entry) => entry.isDirectory() && existsSync(join('drizzle', entry.name, 'migration.sql'))
      )
      .map((entry) => entry.name)

    return Promise.all(
      folders.map(async (name) => {
        const sql = await readFile(join('drizzle', name, 'migration.sql'), 'utf8')
        return { name, hash: createHash('sha256').update(sql).digest('hex') }
      })
    )
  }

  /**
   * Stable 32-bit hash of a string, suitable for pg_advisory_lock(bigint).
   * FNV-1a variant — deterministic across Node processes.
   */
  private computeAdvisoryLockKey(input: string): number {
    let hash = 2_166_136_261
    for (let i = 0; i < input.length; i++) {
      hash ^= input.charCodeAt(i)
      hash = Math.imul(hash, 16_777_619)
    }
    // Coerce to signed 32-bit int (pg advisory locks accept bigint, but a 32-bit
    // value fits in an int4 and avoids BigInt plumbing).
    return hash | 0
  }

  /**
   * Wait for PostgreSQL container to be ready
   * Uses the persistent admin pool — retries until a query succeeds
   */
  private async waitForContainerReady(maxAttempts = 20): Promise<void> {
    for (let i = 0; i < maxAttempts; i++) {
      try {
        await this.adminPool.query('SELECT 1')
        return
      } catch (error) {
        if (i === maxAttempts - 1) {
          throw new Error(
            `PostgreSQL container not ready after ${maxAttempts} attempts: ${error instanceof Error ? error.message : error}`,
            { cause: error }
          )
        }

        const backoff = i < 3 ? 500 : i < 6 ? 1000 : 1500
        await new Promise((resolve) => setTimeout(resolve, backoff))
      }
    }
  }

  /**
   * Duplicate template into a new test database
   * Called before each test that needs database access
   * Reuses the persistent admin pool to avoid connection churn
   */
  async duplicateTemplate(testDbName: string): Promise<string> {
    const maxRetries = 5

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        // Template has ALLOW_CONNECTIONS=false (set in createTemplate), so no client
        // connections can exist. PostgreSQL's CREATE DATABASE ... TEMPLATE bypasses
        // this restriction internally, allowing lock-free concurrent cloning.
        //
        // STRATEGY FILE_COPY, not PostgreSQL 16's default WAL_LOG: WAL_LOG writes every
        // block of the clone through the WAL, whatever `wal_level` says. FILE_COPY
        // leaves `pg_wal` alone and clones in about half the time; its checkpoint is
        // cheap with `fsync=off`.
        await this.adminPool.query(
          `CREATE DATABASE "${testDbName}" TEMPLATE "${this.templateDbName}" STRATEGY FILE_COPY`
        )

        return this.getTestDatabaseUrl(testDbName)
      } catch (error) {
        // Retry on transient errors:
        // - 'being accessed': PostgreSQL internal contention during template copy
        // - AggregateError: pg.Pool connection acquisition timeout under concurrent load
        // - 'timeout'/'Connection terminated': transient pool exhaustion on CI (6 workers)
        const isTransient =
          String(error).includes('being accessed') ||
          error instanceof AggregateError ||
          String(error).includes('timeout') ||
          String(error).includes('Connection terminated')

        if (attempt < maxRetries && isTransient) {
          await new Promise((resolve) => setTimeout(resolve, 200 * attempt))
          continue
        }
        throw error
      }
    }

    // Unreachable, but satisfies TypeScript
    throw new Error(`duplicateTemplate failed after ${maxRetries} attempts`)
  }

  /**
   * Drop test database
   * Called after each test for cleanup
   */
  async dropTestDatabase(testDbName: string): Promise<void> {
    await this.dropDatabaseWithPool(this.adminPool, testDbName)
  }

  /**
   * Drop orphaned test databases (sovrium_test_* except template).
   *
   * Age-aware: under concurrent-job shared-container mode, another job may be actively
   * using databases named `sovrium_test_${worker}_${timestamp}_${random}`. We parse the
   * embedded millisecond timestamp and only drop databases older than
   * ACTIVE_TEST_DB_AGE_MS so concurrent jobs' in-flight DBs are preserved. Databases
   * without a parseable timestamp are dropped.
   */
  async dropOrphanedTestDatabases(): Promise<void> {
    const ACTIVE_TEST_DB_AGE_MS = 30 * 60 * 1000 // 30 minutes
    const cutoff = Date.now() - ACTIVE_TEST_DB_AGE_MS

    try {
      const result = await this.adminPool.query(
        `SELECT datname FROM pg_database WHERE datname LIKE 'sovrium_test_%' AND datname <> $1`,
        [this.templateDbName]
      )
      for (const row of result.rows) {
        const datname = row.datname as string
        // Name format: sovrium_test_${workerIdx}_${timestampMs}_${random}
        const match = datname.match(/^sovrium_test_\d+_(\d+)_/)
        if (match) {
          const ts = Number(match[1])
          if (Number.isFinite(ts) && ts > cutoff) {
            // Young DB — likely in use by a concurrent job
            continue
          }
        }
        await this.dropDatabaseWithPool(this.adminPool, datname)
      }
    } catch {
      // Best-effort cleanup — don't fail if this doesn't work
    }
  }

  /**
   * Drop every test database this Playwright run created, whatever its age.
   *
   * A test drops its own database in its fixture teardown, but a worker that
   * crashes or is SIGINTed mid-test leaves its clone behind, and on the CI
   * shared container the orphan sweep only reaps clones older than
   * `ACTIVE_TEST_DB_AGE_MS`. The run tag in the name (see
   * {@link E2E_RUN_TAG_ENV}) makes "ours" exact, so a concurrent job's
   * databases are never touched. Best-effort; returns how many it dropped.
   */
  async dropRunDatabases(runTag: string): Promise<number> {
    if (!RUN_TAG_PATTERN.test(runTag)) return 0
    try {
      const result = await this.adminPool.query(
        `SELECT datname FROM pg_database WHERE datname LIKE 'sovrium_test_%' AND datname <> $1`,
        [this.templateDbName]
      )
      const own = result.rows
        .map((row) => row.datname as string)
        .filter((datname) => datname.endsWith(`_${runTag}`))
      for (const datname of own) {
        await this.dropDatabaseWithPool(this.adminPool, datname)
      }
      return own.length
    } catch (error) {
      console.warn(`[e2e-fixture] dropRunDatabases failed: ${summarizeError(error)}`)
      return 0
    }
  }

  /**
   * Close the persistent admin pool without touching any database. The CI
   * shared-container teardown uses it: the template belongs to every job on
   * the runner, so only {@link dropRunDatabases} runs there.
   */
  async close(): Promise<void> {
    await this.adminPool.end()
  }

  /**
   * Cleanup template database and close the persistent admin pool
   * Called during global teardown
   */
  async cleanup(): Promise<void> {
    await this.dropDatabaseWithPool(this.adminPool, this.templateDbName)
    await this.adminPool.end()
  }

  /**
   * Get template database URL
   */
  private getTemplateUrl(): string {
    return this.getTestDatabaseUrl(this.templateDbName)
  }

  /**
   * Get test database URL
   */
  private getTestDatabaseUrl(dbName: string): string {
    const url = new URL(this.containerConnectionUrl)
    url.pathname = `/${dbName}`
    return url.toString()
  }

  /**
   * Terminate every backend connected to `dbName` except our own.
   */
  private async terminateBackends(pool: Pool, dbName: string): Promise<void> {
    await pool.query(
      `SELECT pg_terminate_backend(pid)
       FROM pg_stat_activity
       WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [dbName]
    )
  }

  /**
   * Drop the database roles the engine created for `dbName`, once that database
   * is gone.
   *
   * An app whose `postgres` block declares functions that roles call, or SQL
   * triggers, makes `sovrium_<16 hex>` roles that cannot log in: one per calling
   * app role, one for the triggers. A role is cluster-wide, so it outlives the
   * per-test database, and the CI container is shared and long-lived: every
   * booting test would leave about two behind for good.
   *
   * "Ours" is read from the role's COMMENT, which ends `in the database
   * "<dbName>"` for both kinds (`Sovrium: runs the database functions of the
   * role "<role>" in the database "<db>"`, `Sovrium: runs the database triggers
   * in the database "<db>"`). The name alone cannot say it: the hash input is
   * the database name AND the app role (or the trigger marker), which the
   * fixture does not know. Never a sweep over every `sovrium_%` role, which
   * would take a concurrent test's or another worktree's roles.
   *
   * Best-effort: a role already gone, or one a peer dropped meanwhile, is fine
   * (`IF EXISTS`), and a refusal is logged, never thrown into a teardown. The
   * fixture's connection created the roles through the app (same user), so it
   * needs no privilege it does not already hold.
   */
  private async dropRolesOfDatabase(pool: Pool, dbName: string): Promise<void> {
    try {
      const { rows } = await pool.query<{ rolname: string }>(
        `SELECT rolname FROM pg_roles
          WHERE rolname ~ '^sovrium_[0-9a-f]{16}$'
            AND starts_with(shobj_description(oid, 'pg_authid'), 'Sovrium: runs the database ')
            AND right(shobj_description(oid, 'pg_authid'), char_length($1)) = $1`,
        [`in the database "${dbName}"`]
      )
      for (const { rolname } of rows) {
        await pool.query(`DROP ROLE IF EXISTS "${rolname}"`).catch((error: unknown) => {
          console.warn(
            `[e2e-fixture] dropRole failed role=${rolname} db=${dbName} reason=${summarizeError(error)}`
          )
        })
      }
    } catch (error) {
      console.warn(`[e2e-fixture] dropRoles failed db=${dbName} reason=${summarizeError(error)}`)
    }
  }

  /**
   * Drop database if exists (uses provided pool)
   *
   * The first attempt goes straight to `DROP DATABASE ... WITH (FORCE)`, which
   * terminates the remaining backends server-side and waits for them. Only a
   * RETRY pays for the belt-and-braces sequence — two explicit termination
   * passes with sleeps between them.
   *
   * The pre-emptive passes are not needed on the happy path: the CLI server exits
   * cleanly on SIGTERM, `stopServer` runs before this drop so the connections are
   * already gone, and FORCE does the termination itself without a round trip.
   * `idle_session_timeout=30000` on the container is the backstop for anything that
   * still slips through.
   *
   * Keep an eye on the retry line below: if more than ~1 % of tests emit
   * `dropDatabase retry`, FORCE alone is not sufficient after all and one
   * termination pass belongs back on attempt 1.
   */
  private async dropDatabaseWithPool(pool: Pool, dbName: string): Promise<void> {
    // Use retry logic to handle transient connection issues
    const maxRetries = 3

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        // First, check if database exists
        const checkResult = await pool.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [
          dbName,
        ])

        // If database doesn't exist, we're done (its roles may not be: a
        // crashed teardown drops the database and dies before the roles)
        if (checkResult.rows.length === 0) {
          await this.dropRolesOfDatabase(pool, dbName)
          return
        }

        // Attempt 1 trusts FORCE. A retry means FORCE alone did not clear the
        // backends, so fall back to draining them explicitly, twice, with a
        // pause for connections that reconnect between passes.
        if (attempt > 1) {
          await this.terminateBackends(pool, dbName)
          await new Promise((resolve) => setTimeout(resolve, 500))
          await this.terminateBackends(pool, dbName)
          await new Promise((resolve) => setTimeout(resolve, 200))
        }

        // Use DROP DATABASE with FORCE (PostgreSQL 13+)
        // This will forcefully terminate remaining connections
        await pool.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`)

        // Only once the database is gone: before, its objects still depend on
        // the roles and `DROP ROLE` refuses. A failed drop leaves both.
        await this.dropRolesOfDatabase(pool, dbName)
        return
      } catch (error) {
        // If this was the last attempt, log warning and continue
        if (attempt === maxRetries) {
          console.warn(
            `Warning dropping database ${dbName} after ${maxRetries} attempts: ${summarizeError(error)}`
          )
          // Don't throw, just continue - database drop is best-effort
          return
        }

        console.warn(
          `[e2e-fixture] dropDatabase retry db=${dbName} attempt=${attempt + 1} reason=${summarizeError(error)}`
        )

        // Wait before retry (exponential backoff with higher base delay)
        await new Promise((resolve) => setTimeout(resolve, attempt * 500))
      }
    }
  }
}

/**
 * Generate unique test database name
 * Uses worker index and timestamp to ensure uniqueness across parallel tests
 *
 * The suffix is a UUID slice rather than a base-36 slice of `Math.random()`. That
 * expression yields a string whose length varies with the draw, so the suffix silently
 * varies too: `(0.5).toString(36)` is `'0.i'`, and `substring(7)` on it returns the
 * EMPTY string, collapsing the name to `sovrium_test_<worker>_<ms>_`. The collision
 * margin between two workers landing on the same millisecond would then be a random
 * variable nobody chose. A UUID slice is always 8 hex characters.
 *
 * When the run carries a tag ({@link E2E_RUN_TAG_ENV}) it is appended as a
 * last `_<tag>` segment, which the global teardown keys on. The leading
 * `sovrium_test_<worker>_<ms>_` shape the orphan sweep parses is unchanged.
 */
export function generateTestDatabaseName(testInfo: { workerIndex: number }): string {
  const timestamp = Date.now()
  const random = randomUUID().slice(0, 8)
  const runTag = currentE2eRunTag()
  const base = `sovrium_test_${testInfo.workerIndex}_${timestamp}_${random}`
  return runTag === undefined ? base : `${base}_${runTag}`
}

// =============================================================================
// SQLite Test Manager
// =============================================================================

/**
 * Generate a unique per-test SQLite database file path.
 *
 * The file lives under the OS temp dir and is named with the worker index, a
 * millisecond timestamp, and a random suffix — the same uniqueness recipe as
 * {@link generateTestDatabaseName} — so parallel workers never collide and
 * orphans are trivially identifiable.
 *
 * A real on-disk file is used (never `:memory:`) because the spawned CLI
 * server runs in a separate process from the in-fixture `executeQuery`
 * connection: both must open the *same* database file to observe each other's
 * writes.
 */
export function generateSqliteFilePath(testInfo: { workerIndex: number }): string {
  const timestamp = Date.now()
  const random = randomUUID().slice(0, 8)
  return join(tmpdir(), `sovrium_test_${testInfo.workerIndex}_${timestamp}_${random}.db`)
}

/**
 * Apply the shipped SQLite migrations to a new file, for a test that queries
 * its database before any server has started: the counterpart of the PostgreSQL
 * template's migrations, through the engine's own migrator and folder, so the
 * later boot finds nothing left to apply.
 */
export async function migrateSqliteFile(path: string): Promise<void> {
  const { Database } = await import('bun:sqlite')
  const { drizzle: drizzleSqlite } = await import('drizzle-orm/bun-sqlite')
  const { migrate: migrateSqlite } = await import('drizzle-orm/bun-sqlite/migrator')
  const client = new Database(path, { create: true })
  try {
    client.run('PRAGMA journal_mode = WAL')
    migrateSqlite(drizzleSqlite({ client }), { migrationsFolder: './drizzle/sqlite' })
  } finally {
    client.close()
  }
}

/**
 * SQLite Test Manager — sibling of {@link DatabaseTemplateManager} for the
 * SQLite test engine.
 *
 * Strategy:
 * 1. Each test gets a unique on-disk `.db` file (allocated by the fixture via
 *    {@link generateSqliteFilePath}).
 * 2. The spawned CLI server runs in SQLite mode against that file
 *    (`DATABASE_URL=file:<path>`); migrations + schema init apply on first boot.
 * 3. `executeQuery` opens its own short-lived `bun:sqlite` connection to the
 *    same file, returning the SAME `{ rows, rowCount }` shape as the Postgres
 *    `ExecuteQueryFn` so cross-engine specs read identically.
 * 4. Teardown deletes the file plus its WAL/SHM sidecars.
 *
 * Unlike the Postgres manager there is no template to clone — SQLite databases
 * are cheap to create and the server's own startup applies migrations.
 */
export class SqliteTestManager {
  constructor(private readonly dbPath: string) {}

  /** Absolute path of the per-test SQLite database file. */
  get path(): string {
    return this.dbPath
  }

  /**
   * Execute a SQL statement (or sequence of statements) against the test's
   * SQLite file and return a Postgres-`ExecuteQueryFn`-compatible result.
   *
   * - `SELECT`-style statements report their result rows and `rowCount`.
   * - `INSERT`/`UPDATE`/`DELETE` report `rows: []` and `rowCount` = affected
   *   row count (`bun:sqlite` `changes`); a `RETURNING` clause surfaces rows.
   * - Single-row results are spread onto the top-level object, matching the
   *   Postgres fixture's convenience shape.
   *
   * Note: `bun:sqlite` uses positional `?` placeholders (not Postgres `$1`).
   * Cross-engine specs that need parameters should use `?` and rely on the
   * SQLite-portable SQL the dialect-aware layer emits.
   */
  async executeQuery(
    sql: string | string[],
    params?: unknown[]
  ): Promise<{ rows: any[]; rowCount: number; [key: string]: any }> {
    // `node:sqlite` rather than `bun:sqlite`, and NOT because the `bun:` scheme
    // is unreachable here — it is reachable. `scripts/dev/e2e-run.ts` spawns the
    // Playwright CLI as `bun --bun <cli> test`, so this fixture runs under Bun
    // and could import either. The reason is the SURFACE: `DatabaseSync` is the
    // synchronous `.exec()` / `.prepare().run()|.all()` shape this fixture is
    // written against, and it is the spelling that keeps working if the runner
    // is ever executed under Node again.
    //
    // The two are not different engines. Bun implements `node:sqlite` on its own
    // SQLite bindings (`vendor/bun/src/jsc/bindings/sqlite/NodeSqlite.cpp`),
    // so both modules reach one library per platform — which on macOS is
    // the SYSTEM `libsqlite3.dylib`, `dlopen`ed lazily (`LAZY_LOAD_SQLITE=1`,
    // `lazy_sqlite3.h`), and elsewhere is the build Bun ships.
    //
    // So the library VERSION differs by platform while the file format does not: macOS
    // reports the system's from both `node:sqlite` and `bun:sqlite`, while Linux gets
    // the one Bun bundles. That is the only axis along which a SQLite behaviour can
    // differ between a local run and CI, so a divergence that survives every other
    // explanation is worth checking against it:
    //
    //   bun -e 'console.log((await import("node:sqlite")).DatabaseSync)' # surface
    //   bun -e 'const {DatabaseSync}=await import("node:sqlite");
    //           console.log(new DatabaseSync(":memory:")
    //             .prepare("select sqlite_version() as v").get())'
    //
    // Imported dynamically so the Postgres-only test path never loads it.
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(this.dbPath)
    try {
      // Driver-level connection setup. WAL journaling lets this short-lived
      // in-fixture connection observe the spawned server's writes; busy_timeout
      // waits for the server's lock instead of failing with SQLITE_BUSY.
      db.exec('PRAGMA foreign_keys = ON')
      db.exec('PRAGMA journal_mode = WAL')
      db.exec('PRAGMA busy_timeout = 5000')

      const statements = Array.isArray(sql) ? sql : [sql]
      const bindParams = (params ?? []) as never[]
      let last: { rows: any[]; rowCount: number } = { rows: [], rowCount: 0 }
      for (const statement of statements) {
        last = runSqliteStatement(db, statement, bindParams)
      }

      if (last.rows.length === 1) {
        return { ...last.rows[0], rows: last.rows, rowCount: last.rowCount }
      }
      return last
    } finally {
      // Close the short-lived connection so the file is unlocked for the next query.
      db.close()
    }
  }

  /**
   * Delete the test's SQLite database file and its WAL/SHM sidecars.
   * Best-effort — never throws (a missing file is a no-op).
   */
  async dropTestDatabase(): Promise<void> {
    await Promise.all(
      [this.dbPath, `${this.dbPath}-wal`, `${this.dbPath}-shm`].map((file) =>
        rm(file, { force: true }).catch(() => {})
      )
    )
  }
}

/**
 * Run a single statement against an open `node:sqlite` database, normalizing
 * the result into the `{ rows, rowCount }` shape the Postgres fixture returns.
 *
 * A statement is treated as row-returning when `.all()` yields rows; otherwise
 * `.run()` is used and the affected-row `changes` count becomes `rowCount`.
 * Pure DML must not go through `.all()`, so DML is detected up front by its
 * leading keyword and a `RETURNING` clause is honored via `.all()`.
 *
 * `node:sqlite`'s `.run()` returns `{ changes, lastInsertRowid }` where
 * `changes` is a `bigint` — it is coerced to `number` for the `rowCount`
 * contract.
 */
function runSqliteStatement(
  // node:sqlite DatabaseSync type is only available at runtime via the dynamic import
  db: any,
  statement: string,
  params: never[]
): { rows: any[]; rowCount: number } {
  const trimmed = statement.trim()
  const leading = trimmed.slice(0, 6).toUpperCase()
  const isDml =
    leading.startsWith('INSERT') ||
    leading.startsWith('UPDATE') ||
    leading.startsWith('DELETE') ||
    leading.startsWith('CREATE') ||
    leading.startsWith('DROP') ||
    leading.startsWith('ALTER')
  const hasReturning = /\breturning\b/i.test(trimmed)

  if (isDml && !hasReturning) {
    const result = db.prepare(statement).run(...params) as {
      changes?: number | bigint
    }
    return { rows: [], rowCount: Number(result.changes ?? 0) }
  }

  const rows = db.prepare(statement).all(...params) as any[]
  return { rows, rowCount: rows.length }
}

// =============================================================================
// SQL Statement Utilities
// =============================================================================

/**
 * Split SQL query into multiple statements, respecting string literals
 * Handles PostgreSQL string escaping ('')  within quotes
 * @public
 */
export function splitSQLStatements(query: string): string[] {
  const statements: string[] = []
  let current = ''
  let inString = false
  let i = 0

  while (i < query.length) {
    const char = query[i]

    if (char === "'" && !inString) {
      // Start of string literal
      inString = true
      current += char
      i++
    } else if (char === "'" && inString) {
      // Check if this is an escaped quote ('')
      if (i + 1 < query.length && query[i + 1] === "'") {
        // Escaped quote - add both quotes and continue
        current += "''"
        i += 2
      } else {
        // End of string literal
        inString = false
        current += char
        i++
      }
    } else if (char === ';' && !inString) {
      // Statement separator (not inside string)
      const stmt = current.trim()
      if (stmt.length > 0) {
        statements.push(stmt)
      }
      current = ''
      i++
    } else {
      current += char
      i++
    }
  }

  // Add final statement
  const stmt = current.trim()
  if (stmt.length > 0) {
    statements.push(stmt)
  }

  return statements
}

/**
 * Helper function to execute multiple SQL statements in a transaction
 * @public
 */
export async function executeStatementsInTransaction(
  client: any,
  statements: string[]
): Promise<{ rows: any[]; rowCount: number; [key: string]: any }> {
  await client.query('BEGIN')
  try {
    let lastResult: any = { rows: [], rowCount: 0 }
    for (const sql of statements) {
      const result = await client.query(sql)
      const rows = result.rows
      const rowCount = result.rowCount || 0
      lastResult = rows.length === 1 ? { rows, rowCount, ...rows[0] } : { rows, rowCount }
    }
    await client.query('COMMIT')
    return lastResult
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  }
}

// =============================================================================
// Record Verification Utilities
// =============================================================================

/**
 * Verify that a record exists in the database
 *
 * @example
 * ```ts
 * // Check if record exists
 * const exists = await verifyRecordExists(
 *   executeQuery,
 *   'employees',
 *   { id: 1, name: 'John Doe' }
 * )
 * expect(exists).toBe(true)
 * ```
 */
export async function verifyRecordExists(
  executeQuery: ExecuteQueryFn,
  table: string,
  conditions: Record<string, unknown>
): Promise<boolean> {
  const keys = Object.keys(conditions)
  const whereClause = keys.map((key, i) => `"${key}" = $${i + 1}`).join(' AND ')
  const values = keys.map((key) => conditions[key])

  const result = await executeQuery(
    `SELECT COUNT(*) as count FROM "${table}" WHERE ${whereClause}`,
    values
  )
  return result.rows[0]?.count > 0
}

/**
 * Verify that a record does NOT exist in the database
 *
 * @example
 * ```ts
 * // Check if record was deleted
 * const notExists = await verifyRecordNotExists(
 *   executeQuery,
 *   'employees',
 *   { id: 1 }
 * )
 * expect(notExists).toBe(true)
 * ```
 * @public
 */
export async function verifyRecordNotExists(
  executeQuery: ExecuteQueryFn,
  table: string,
  conditions: Record<string, unknown>
): Promise<boolean> {
  const exists = await verifyRecordExists(executeQuery, table, conditions)
  return !exists
}

// Re-export types from types.ts for convenience
export type { ExecuteQueryFn } from './types'
