/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The Postgres side of the CHECK-constraint re-sync that the existing-table migration path
 * runs when evolving a table that carries a `single-select` field.
 *
 * UNIT UNDER TEST — `syncCheckConstraints` (`../schema-migration/constraint-sync`),
 * exercised DIRECTLY against an explicit Postgres connection (like
 * `../drizzle/migrate-upgrade-path.test.ts`), NOT via full `initializeSchema`.
 *
 * WHY NOT drive full `initializeSchema` here:
 * ------------------------------------------------------------------------------
 * The checksum-table name is a MODULE-LOAD-FROZEN const —
 * `SCHEMA_CHECKSUM_TABLE` (`./migration-audit-trail.ts`) =
 * `qualifiedSystemTable(getTableName(sovriumSchemaChecksum))`, where the schema
 * comes from `resolveDialectSchema`, which memoizes the dialect at import. A test
 * process imports the schema modules while `DATABASE_URL` is unset (the zero-config
 * SQLite default), so that const freezes to the FLAT SQLite name
 * `system_schema_checksum`. Setting `DATABASE_URL=postgres…` later and resetting
 * the `getDb()` memo cannot change an already-evaluated const, so `initializeSchema`
 * against a Postgres testcontainer dies with `relation "system_schema_checksum"
 * does not exist`. (Production is unaffected: it imports the modules AFTER
 * `DATABASE_URL` is set.)
 *
 * `syncCheckConstraints` has NO such frozen dependency — its only dialect gate is
 * the dialect → `parseDatabaseDialectConfig()`, which reads `DATABASE_URL`
 * LIVE on every call (not memoized). Setting `process.env.DATABASE_URL` to the
 * container URL before the call therefore selects the Postgres arm, and the unit
 * emits its real `ALTER TABLE … DROP/ADD CONSTRAINT` DDL against the container.
 * This is the same explicit-connection strategy `migrate-upgrade-path.test.ts`
 * uses — never the memoized global `db` / `initializeSchema`.
 *
 * Two scenarios pin the BEHAVIORAL contract:
 *
 *   1. COMPLIANT data (GREEN control). Re-syncing a select-field CHECK on a
 *      populated table whose rows all satisfy the predicate must SUCCEED and keep
 *      the constraint enforced — proving the Postgres constraint-resync path works
 *      (and that the SQLite arm beside it does not disturb it). The SQLite companion for the
 *      same evolve-an-existing-table contract lives in
 *      `schema-initializer.sqlite.smoke.test.ts` — so both dialects are covered.
 *
 *   2. LEGACY row VIOLATES the tightened CHECK: a row holds a value a WIDER CHECK allowed
 *      but the CURRENT (narrowed) CHECK forbids, a removed select option lingering in an old
 *      row. `constraint-sync.ts` adds the Postgres CHECK as `… CHECK (…) NOT VALID`,
 *      grandfathering legacy rows while keeping new/updated writes validated — so the
 *      re-sync must RESOLVE, the legacy row must survive, the constraint must be
 *      present-but-NOT-VALID, and forward out-of-set writes must still be rejected.
 *
 * Every assertion is on OUTCOME (the Effect resolves; the legacy row is preserved; the
 * constraint exists with `convalidated=false`; forward writes are enforced), NEVER on
 * emitted DDL strings.
 *
 * OPT-IN via RUN_PG_MIGRATION_TESTS=1 (needs Docker + testcontainers), mirroring
 * the Postgres block in `../drizzle/migrate-upgrade-path.test.ts`. Docker is
 * found by `postgresContainerGate` (DOCKER_HOST, then the standard, colima and
 * Docker Desktop sockets), which prints why when it skips.
 */

import { SQL } from 'bun'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '../drizzle/postgres-test-container'
import { syncCheckConstraints } from '../schema-migration/constraint-sync'
import { postgresTransactionLike } from '../sql/sql-execution'
import type { Table } from '@/domain/models/app/tables'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'schema-initializer.schema-evolution.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

/**
 * A minimal `Table` carrying a single `single-select` field. `syncCheckConstraints`
 * regenerates the enum CHECK from this — `generateEnumCheckConstraint` names it
 * `check_${field}_enum` and builds `CHECK (<field> IN (<options>))`. Only that
 * CHECK survives the function's constraint filter, so the minimal shape is enough.
 */
const selectTable = (name: string, options: readonly string[]): Table =>
  ({
    name,
    fields: [{ name: 'status', type: 'single-select', options }],
  }) as unknown as Table

/** Whether a named constraint exists on a table, and whether it is VALIDATED. */
const constraintState = async (
  sql: SQL,
  table: string,
  conname: string
): Promise<{ present: boolean; validated: boolean }> => {
  const rows = (await sql.unsafe(
    `SELECT c.convalidated
     FROM pg_constraint c
     JOIN pg_class t ON t.oid = c.conrelid
     WHERE c.conname = $1 AND t.relname = $2`,
    [conname, table]
  )) as { convalidated: boolean }[]
  return { present: rows.length > 0, validated: rows[0]?.convalidated ?? false }
}

describe.skipIf(!dockerReachable)(
  'syncCheckConstraints — CHECK re-sync on an EXISTING Postgres table',
  () => {
    let container: StartedPostgreSqlContainer
    let baseUrl: string
    let priorDatabaseUrl: string | undefined

    beforeAll(async () => {
      container = await startPostgresTestContainer()
      baseUrl = container.getConnectionUri()
      priorDatabaseUrl = process.env.DATABASE_URL
    }, 180_000)

    afterAll(async () => {
      await container?.stop()
    })

    afterEach(() => {
      // `syncCheckConstraints` reads its dialect LIVE from DATABASE_URL
      // (the dialect); restore the env so the per-test Postgres override
      // never leaks into sibling suites (which default to SQLite).
      if (priorDatabaseUrl !== undefined) {
        process.env.DATABASE_URL = priorDatabaseUrl
      } else {
        delete process.env.DATABASE_URL
      }
    })

    // -- Scenario 1: compliant data
    //
    // Re-syncing a select CHECK on a populated-but-compliant table must succeed
    // and leave the constraint enforced.
    test('re-syncing a select CHECK on a populated COMPLIANT Postgres table succeeds and stays enforced', async () => {
      // Postgres arm of the dialect is selected via a live DATABASE_URL.
      process.env.DATABASE_URL = baseUrl
      const tx = new SQL(baseUrl)
      try {
        await tx.unsafe(`
          CREATE TABLE tasks_ok (
            id SERIAL PRIMARY KEY,
            status TEXT,
            CONSTRAINT check_status_enum CHECK (status IN ('todo', 'doing'))
          )
        `)
        await tx.unsafe(`INSERT INTO tasks_ok (status) VALUES ('todo')`)

        // Re-sync the SAME (compliant) constraint through the unit under test.
        await expect(
          Effect.runPromise(
            syncCheckConstraints(
              postgresTransactionLike(tx),
              selectTable('tasks_ok', ['todo', 'doing'])
            )
          )
        ).resolves.toBeUndefined()

        // The compliant row survived and the constraint is still present.
        const rows = (await tx.unsafe(`SELECT status FROM tasks_ok`)) as { status: string }[]
        expect(rows).toHaveLength(1)
        expect(rows[0]!.status).toBe('todo')
        expect((await constraintState(tx, 'tasks_ok', 'check_status_enum')).present).toBe(true)

        // Forward validation is enforced: out-of-set rejected, in-set accepted.
        await expect(
          Promise.resolve(tx.unsafe(`INSERT INTO tasks_ok (status) VALUES ('nope')`))
        ).rejects.toThrow()
        await expect(
          Promise.resolve(tx.unsafe(`INSERT INTO tasks_ok (status) VALUES ('doing')`))
        ).resolves.toBeDefined()
      } finally {
        await tx.close()
      }
    }, 120_000)

    // -- Scenario 2: a legacy row the narrowed CHECK forbids
    //
    // `… NOT VALID` grandfathers the legacy row, so the re-sync must RESOLVE
    // while forward writes stay validated.
    test('re-syncing a NARROWED select CHECK on a LEGACY-violating Postgres row does not crash and grandfathers the row', async () => {
      process.env.DATABASE_URL = baseUrl
      const tx = new SQL(baseUrl)
      try {
        // WIDE CHECK admits 'legacy'; seed a legacy row (accepted here because the
        // current CHECK still permits it).
        await tx.unsafe(`
          CREATE TABLE tasks_legacy (
            id SERIAL PRIMARY KEY,
            status TEXT,
            CONSTRAINT check_status_enum CHECK (status IN ('todo', 'doing', 'legacy'))
          )
        `)
        await tx.unsafe(`INSERT INTO tasks_legacy (status) VALUES ('legacy')`)

        // Re-sync with the NARROWED options (no 'legacy'). This DROPs + re-ADDs
        // `check_status_enum` as `CHECK (status IN ('todo','doing'))`, NOT VALID,
        // so the legacy row is grandfathered and this RESOLVES.
        await expect(
          Effect.runPromise(
            syncCheckConstraints(
              postgresTransactionLike(tx),
              selectTable('tasks_legacy', ['todo', 'doing'])
            )
          )
        ).resolves.toBeUndefined()

        // The legacy row is PRESERVED (grandfathered, never deleted).
        const rows = (await tx.unsafe(`SELECT status FROM tasks_legacy`)) as { status: string }[]
        expect(rows).toHaveLength(1)
        expect(rows[0]!.status).toBe('legacy')

        // The constraint is PRESENT but NOT VALID (`convalidated=false`) — the
        // grandfathering mechanism. Dropping the CHECK altogether would report
        // present=false.
        const state = await constraintState(tx, 'tasks_legacy', 'check_status_enum')
        expect(state.present).toBe(true)
        expect(state.validated).toBe(false)

        // Forward validation is still ENFORCED (NOT VALID constrains new/updated
        // rows): a fresh out-of-set insert is rejected...
        await expect(
          Promise.resolve(tx.unsafe(`INSERT INTO tasks_legacy (status) VALUES ('legacy')`))
        ).rejects.toThrow()
        // ...while an in-set insert is accepted.
        await expect(
          Promise.resolve(tx.unsafe(`INSERT INTO tasks_legacy (status) VALUES ('todo')`))
        ).resolves.toBeDefined()
      } finally {
        await tx.close()
      }
    }, 120_000)
  }
)
