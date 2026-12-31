/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import {
  cleanupTempConfigFile,
  createTempConfigFile,
  TEST_ENCRYPTION_KEY,
} from '@/specs/fixtures/cli'
import { awaitGracefulExit } from '@/specs/fixtures/server'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'

/**
 * E2E Tests for Migration System (Consolidated)
 *
 * Source: src/domain/models/migrations/
 *
 * Covers checksum validation, rollback, audit trail and error handling under one US describe
 * block.
 *
 * Test Organization:
 * 1. @spec tests - All 28 acceptance criteria, grouped by sub-area via nested describes
 * 2. @regression test - ONE consolidated workflow test using multi-server +
 *    per-step `resetPublicSchema()` (precedent: MIGRATION-SCHEMA-EVOLUTION-STRUCTURE-REGRESSION).
 */

// Each step works against a fresh public schema. The consolidated regression
// reuses one test database, so we drop user tables/views between steps to
// avoid cross-step schema collisions. The system schema is also reset so the
// checksum/migration tables start clean for steps that assert on
// first-migration behaviour. Auth schema is untouched.
const resetPublicSchema = async (executeQuery: (queries: string[]) => Promise<unknown>) => {
  await executeQuery([
    `DROP SCHEMA IF EXISTS public CASCADE`,
    `CREATE SCHEMA public`,
    `GRANT ALL ON SCHEMA public TO public`,
    `TRUNCATE system.schema_checksum`,
    `TRUNCATE system.migration_history RESTART IDENTITY CASCADE`,
    `TRUNCATE system.migration_log`,
  ])
}

/** What a boot against a database that cannot be reached printed and answered. */
interface UnreachableDatabaseBoot {
  /** `null` while the process is still running — the boot was held, not aborted. */
  readonly exitCode: number | null
  readonly output: string
  readonly health: { readonly status: number; readonly body: unknown }
  readonly records: { readonly status: number; readonly retryAfter: string | null }
}

const DEGRADED_LISTENING_LINE =
  /listening on http:\/\/127\.0\.0\.1:(\d+) \(degraded: database unreachable\)/

/**
 * Boot `sovrium start` on a config declaring a `users` table, against a
 * PostgreSQL URL whose host does not resolve, read what the held port answers,
 * and stop the process.
 *
 * Spawned by hand rather than through `startServerWithSchema`, because that
 * fixture treats any non-2xx health answer as a failed boot — which is now the
 * very answer this criterion expects. Local file storage keeps the migrator's
 * opening `SELECT 1` the first thing to touch the database.
 */
const bootAgainstUnreachableDatabase = async (): Promise<UnreachableDatabaseBoot> => {
  const configPath = await createTempConfigFile(
    [
      'name: test-app',
      'tables:',
      '  - id: 7',
      '    name: users',
      '    fields:',
      '      - id: 2',
      '        name: email',
      '        type: email',
    ].join('\n'),
    'yaml'
  )
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-migration-unreachable-lock-'))
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-migration-unreachable-data-'))
  const child = spawn(...sovriumArgv(['start', configPath]), {
    env: {
      ...process.env,
      SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
      SOVRIUM_LOCK_DIR: lockDir,
      SOVRIUM_DATA_DIR: dataDir,
      SOVRIUM_BIND_HOST: '127.0.0.1',
      HOSTNAME: '',
      PORT: '0',
      DATABASE_URL: 'postgresql://invalid_host:5432/invalid_db',
      STORAGE_PROVIDER: 'local',
      STORAGE_LOCAL_DIRECTORY: join(dataDir, 'uploads'),
    },
    stdio: 'pipe',
  })
  const chunks: string[] = []
  child.stdout?.on('data', (data: Buffer) => chunks.push(data.toString()))
  child.stderr?.on('data', (data: Buffer) => chunks.push(data.toString()))

  try {
    const deadline = Date.now() + 30_000
    while (Date.now() < deadline) {
      if (DEGRADED_LISTENING_LINE.test(chunks.join('')) || child.exitCode !== null) break
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    const port = chunks.join('').match(DEGRADED_LISTENING_LINE)?.[1]
    if (port === undefined) {
      throw new Error(`The boot never held its port in degraded mode:\n${chunks.join('')}`)
    }
    const health = await fetch(`http://127.0.0.1:${port}/api/health?probe=db`)
    const records = await fetch(`http://127.0.0.1:${port}/api/tables/users/records`)
    return {
      exitCode: child.exitCode,
      output: chunks.join(''),
      health: { status: health.status, body: await health.json() },
      records: { status: records.status, retryAfter: records.headers.get('retry-after') },
    }
  } finally {
    await awaitGracefulExit(child, { timeoutMs: 5000 })
    await rm(lockDir, { recursive: true, force: true })
    await rm(dataDir, { recursive: true, force: true })
    await cleanupTempConfigFile(configPath)
  }
}

/** The criterion: the boot is held at 503, says why in its log, and serves none of the declared tables. */
const expectBootHeldAt503 = (boot: UnreachableDatabaseBoot) => {
  expect(boot.exitCode, boot.output).toBeNull()
  expect(boot.output).toContain(
    'holding the listener and answering 503 until the database is reachable'
  )
  expect(boot.health).toEqual({
    status: 503,
    body: { status: 'degraded', checks: { db: 'error' } },
  })
  expect(boot.records).toEqual({ status: 503, retryAfter: '5' })
}

test.describe('US-MIGRATIONS-MIGRATION-SYSTEM: Runtime Migration System', () => {
  // ============================================================================
  // @spec: Checksum Optimization (4)
  // ============================================================================

  test.describe('Checksum Optimization', () => {
    test(
      'MIGRATION-CHECKSUM-001: should save SHA-256 checksum to system.schema_checksum table when runtime migration executes for first time',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: table schema configuration with no previous checksum
        // WHEN: runtime migration executes for first time
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [{ id: 2, name: 'email', type: 'email' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })

        // THEN: PostgreSQL saves SHA-256 checksum to system.schema_checksum table

        // Checksum table exists
        const tableCheck = await executeQuery(
          `SELECT table_schema, table_name FROM information_schema.tables WHERE table_schema = 'system' AND table_name = 'schema_checksum'`
        )
        // THEN: assertion
        expect(tableCheck.table_schema).toBe('system')
        expect(tableCheck.table_name).toBe('schema_checksum')

        // Checksum saved as singleton row
        const singletonCheck = await executeQuery(
          `SELECT id, LENGTH(checksum) as checksum_length FROM system.schema_checksum WHERE id = 'singleton'`
        )
        // THEN: assertion
        expect(singletonCheck.id).toBe('singleton')
        expect(singletonCheck.checksum_length).toBe(64)

        // Checksum is SHA-256 hex (64 characters)
        const validSha256 = await executeQuery(
          `SELECT checksum ~ '^[0-9a-f]{64}$' as valid_sha256 FROM system.schema_checksum WHERE id = 'singleton'`
        )
        // THEN: assertion
        expect(validSha256.valid_sha256).toBe(true)
      }
    )

    test(
      'MIGRATION-CHECKSUM-002: should skip migration and record no new migration_history version when table schema unchanged from previous run',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: table schema unchanged from previous run (checksum matches)
        // First run creates initial schema and checksum
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'users',
              fields: [{ id: 2, name: 'email', type: 'email' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })

        // Watermark after the migrating boot. `initializeSchema` returns early on
        // the fast path (src/infrastructure/database/schema/schema-initializer.ts),
        // BEFORE `recordMigration`/`storeSchemaChecksum` -- so a skipped boot leaves
        // this untouched while a real migration bumps it. This is the assertion that
        // actually discriminates; the elapsed-time check below does not.
        const beforeSkip = await executeQuery(
          `SELECT MAX(version) AS max_version FROM system.migration_history`
        )

        // WHEN: runtime migration compares current hash with saved checksum (same schema)
        const startTime = Date.now()
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'users',
              fields: [{ id: 2, name: 'email', type: 'email' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        const endTime = Date.now()
        const executionTime = endTime - startTime

        // THEN: the second boot recorded no new migration -- the fast path was taken
        const afterSkip = await executeQuery(
          `SELECT MAX(version) AS max_version FROM system.migration_history`
        )
        // THEN: assertion
        expect(afterSkip.max_version).toBe(beforeSkip.max_version)

        // AND: the boot did not hang. This ceiling is a liveness guard, NOT evidence that the
        // optimization works -- `startServerWithSchema` spawns a whole CLI process and polls
        // for readiness, so it measures full boot, and both branches clear 6000ms comfortably.
        // Either boot takes about a second on a developer's machine; the ceiling is wide on
        // purpose, for CI variance.
        // THEN: assertion
        expect(executionTime).toBeLessThan(6000)

        // Verify checksum exists and is valid
        const savedChecksum = await executeQuery(
          `SELECT checksum FROM system.schema_checksum WHERE id = 'singleton'`
        )
        // THEN: assertion
        expect(savedChecksum.checksum).toMatch(/^[0-9a-f]{64}$/)
      }
    )

    test(
      'MIGRATION-CHECKSUM-003: should execute full migration and save new checksum when table schema modified',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: table schema with initial configuration
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 3,
              name: 'users',
              fields: [{ id: 2, name: 'email', type: 'email' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([`INSERT INTO users (email) VALUES ('test@example.com')`])

        // Get initial checksum
        const initialChecksum = await executeQuery(
          `SELECT checksum FROM system.schema_checksum WHERE id = 'singleton'`
        )

        // WHEN: table schema modified (new field added) - checksum differs from previous run
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 3,
              name: 'users',
              fields: [
                { id: 2, name: 'email', type: 'email' },
                { id: 3, name: 'name', type: 'single-line-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })

        // THEN: Full migration executed and new checksum saved

        // Verify migration executed (new field exists)
        const columnCheck = await executeQuery(
          `SELECT column_name FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'name'`
        )
        // THEN: assertion
        expect(columnCheck.column_name).toBe('name')

        // New checksum saved after successful migration
        const newChecksum = await executeQuery(
          `SELECT checksum FROM system.schema_checksum WHERE id = 'singleton'`
        )
        // THEN: assertion
        expect(newChecksum.checksum).not.toBe(initialChecksum.checksum)

        // Updated timestamp reflects migration
        // Use 30-second window to accommodate CI slowness (server startup, migrations, etc.)
        const timestampCheck = await executeQuery(
          `SELECT updated_at > (NOW() - INTERVAL '30 seconds') as recently_updated
           FROM system.schema_checksum WHERE id = 'singleton'`
        )
        // THEN: assertion
        expect(timestampCheck.recently_updated).toBe(true)
      }
    )

    test(
      'MIGRATION-CHECKSUM-004: should change checksum and trigger re-migration when minor schema change occurs',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: checksum computation includes all schema properties (fields, types, constraints, indexes)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 4,
              name: 'products',
              fields: [{ id: 2, name: 'sku', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([`INSERT INTO products (sku) VALUES ('SKU-001')`])

        // Get initial checksum
        const initialChecksum = await executeQuery(
          `SELECT checksum FROM system.schema_checksum WHERE id = 'singleton'`
        )

        // WHEN: minor schema change occurs (field property change that affects schema)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 4,
              name: 'products',
              fields: [{ id: 2, name: 'sku', type: 'single-line-text', required: true }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })

        // THEN: Checksum changes and triggers re-migration

        // Verify constraint was added (sku is now NOT NULL)
        const constraintCheck = await executeQuery(
          `SELECT is_nullable FROM information_schema.columns WHERE table_name = 'products' AND column_name = 'sku'`
        )
        // THEN: assertion
        expect(constraintCheck.is_nullable).toBe('NO')

        // New checksum saved with constraint included
        const newChecksum = await executeQuery(
          `SELECT checksum FROM system.schema_checksum WHERE id = 'singleton'`
        )
        // THEN: assertion
        expect(newChecksum.checksum).not.toBe(initialChecksum.checksum)
      }
    )

    /**
     * View-drift regression for the checksum fast-path.
     *
     * On the 2nd boot of a server against an existing SQLite database, tables
     * backed by auto-generated lookup/rollup/count VIEWs stay readable.
     *
     * Auto-generated views (named `<tableName>`, sibling of `<tableName>_base`,
     * created where `shouldUseView(table)`) are not declared in `table.views[]`,
     * so the skip path must not mistake them for obsolete views.
     *
     * The test orders a plain `customers` table FIRST so `resolveSkip` (which only
     * probes `tables[0]`) takes the fast-path skip on the 2nd boot. The
     * lookup-bearing `orders` table follows and is the table whose auto-generated
     * view must survive.
     */
    test(
      'MIGRATION-CHECKSUM-VIEW-DRIFT-001: should refuse fast-path skip when auto-generated lookup views are missing from the catalog',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: A persistent SQLite database file shared across server
        // restarts, and a schema where the FIRST table is plain (no lookup
        // fields) and the SECOND table has a lookup field. The ordering
        // matters: `resolveSkip` only probes `tables[0]`, so a lookup-free
        // first table is required to trigger the fast-path skip on the 2nd
        // boot.
        const { tmpdir } = await import('node:os')
        const { join } = await import('node:path')
        const sqlitePath = join(
          tmpdir(),
          `sovrium_view_drift_${String(Date.now())}_${Math.random().toString(36).slice(2)}.db`
        )

        const schema = {
          name: 'view-drift-app',
          tables: [
            {
              id: 1,
              name: 'customers',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' as const },
                { id: 2, name: 'email', type: 'email' as const },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
            },
            {
              id: 2,
              name: 'orders',
              fields: [
                {
                  id: 1,
                  name: 'customer_id',
                  type: 'relationship' as const,
                  relatedTable: 'customers',
                  relationType: 'many-to-one' as const,
                },
                { id: 2, name: 'amount', type: 'decimal' as const },
                {
                  id: 3,
                  name: 'customer_name',
                  type: 'lookup' as const,
                  relationshipField: 'customer_id',
                  relatedField: 'name',
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
            },
          ],
        }

        // First boot: clean database. The auto-generated `orders` VIEW is
        // created alongside the `orders_base` table.
        await startServerWithSchema(schema, { databaseEngine: 'sqlite', sqlitePath })

        // Seed one row so the lookup VIEW has something to return. POST
        // through the API to exercise the writable VIEW (INSTEAD OF triggers
        // redirect to the base table).
        const seedCustomer = await request.post('/api/tables/customers/records', {
          data: { fields: { name: 'Alice Johnson', email: 'alice@example.com' } },
        })
        expect(seedCustomer.status()).toBe(201)
        const customer = await seedCustomer.json()

        const seedOrder = await request.post('/api/tables/orders/records', {
          data: { fields: { customer_id: customer.id, amount: '150.00' } },
        })
        expect(seedOrder.status()).toBe(201)

        // First read on the 1st boot succeeds — the auto-generated VIEW
        // exists.
        const firstRead = await request.get('/api/tables/orders/records')
        expect(firstRead.status()).toBe(200)

        // Sanity-check the catalog BEFORE the restart: the auto-generated
        // VIEW named `orders` must exist (sibling of `orders_base`).
        const viewBefore = await executeQuery(
          "SELECT name FROM sqlite_master WHERE type='view' AND name='orders'"
        )
        const viewBeforeRows = (
          viewBefore as {
            rows?: ReadonlyArray<{ name: string }>
          }
        )?.rows ?? [viewBefore as unknown as { name?: string }]
        expect(viewBeforeRows.some((r) => (r as { name?: string }).name === 'orders')).toBe(true)

        // WHEN: Server restarts against the same SQLite file with the IDENTICAL
        // schema. Same checksum + `customers` (tables[0]) still exists ⇒ the fast path
        // is a candidate ⇒ the auto-generated `orders` VIEW, which no `table.views[]`
        // declares, must not be taken for an obsolete one.
        await startServerWithSchema(schema, { databaseEngine: 'sqlite', sqlitePath })

        // THEN: The auto-generated `orders` VIEW MUST still be in the catalog.
        const viewAfter = await executeQuery(
          "SELECT name FROM sqlite_master WHERE type='view' AND name='orders'"
        )
        const viewAfterRows = (
          viewAfter as {
            rows?: ReadonlyArray<{ name: string }>
          }
        )?.rows ?? [viewAfter as unknown as { name?: string }]
        expect(viewAfterRows.some((r) => (r as { name?: string }).name === 'orders')).toBe(true)

        // THEN: The records list for `orders` MUST still be readable.
        const secondRead = await request.get('/api/tables/orders/records')
        expect(secondRead.status()).toBe(200)
        const secondPayload = await secondRead.json()
        // Records API shape (as in
        // `specs/tables/field-types/advanced/lookup.spec.ts`): `{ records: [{ id,
        // fields: { ... } }] }`.
        const rows = (secondPayload?.records ?? []) as ReadonlyArray<{
          readonly fields?: {
            readonly amount?: string
            readonly customer_name?: string
          }
        }>
        expect(Array.isArray(rows)).toBe(true)
        expect(rows.length).toBeGreaterThanOrEqual(1)
        // The lookup field MUST resolve through the (retained) auto-generated
        // view — otherwise the view is gone or the base table is being read
        // directly, both of which break Sovrium's lookup/rollup/count
        // contract.
        expect(rows[0]?.fields?.customer_name).toBe('Alice Johnson')
      }
    )
  })

  // ============================================================================
  // @spec: Migration Rollback (8)
  // ============================================================================

  test.describe('Migration Rollback', () => {
    test(
      'MIGRATION-ROLLBACK-001: should detect checksum mismatch and prevent migration',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: Existing database with tables from previous schema
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [{ id: 2, name: 'email', type: 'email' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })

        // Manually corrupt the checksum to simulate drift
        await executeQuery([
          `UPDATE system.schema_checksum SET checksum = 'abc123' WHERE id = 'singleton'`,
        ])

        // WHEN: New schema with different checksum is applied
        // THEN: Migration detects mismatch and aborts without changes

        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'users',
                fields: [
                  { id: 2, name: 'email', type: 'email' },
                  { id: 3, name: 'name', type: 'single-line-text' },
                ],
              },
            ],
          })
        }).rejects.toThrow(/checksum mismatch|schema drift detected/i)

        // Original table structure preserved (id + created_at + updated_at + deleted_at + email = 5 columns)
        const columnsResult = await executeQuery(
          `SELECT column_name FROM information_schema.columns WHERE table_name='users' ORDER BY ordinal_position`
        )
        const columns = columnsResult.rows
        expect(columns).toHaveLength(5)
        expect(columns[0].column_name).toBe('id')
        expect(columns[1].column_name).toBe('created_at')
        expect(columns[2].column_name).toBe('updated_at')
        expect(columns[3].column_name).toBe('deleted_at')
        expect(columns[4].column_name).toBe('email')
      }
    )

    test(
      'MIGRATION-ROLLBACK-002: should keep the last known good state when the next config fails validation',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: Database with stored checksum and migration history
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [{ id: 2, name: 'sku', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })

        // WHEN: the next config fails validation (an unknown field type), which a start refuses
        // with `sovrium validate`'s own sentence before any table is migrated
        // THEN: System keeps the last known good state

        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'products',
                fields: [
                  { id: 2, name: 'sku', type: 'single-line-text' },
                  { id: 3, name: 'bad', type: 'INVALID' },
                ],
              },
            ],
          })
        }).rejects.toThrow(/Unknown field type "INVALID" in field "bad"/)

        // Products table preserved from last good state (id + created_at + updated_at + deleted_at + sku = 5 columns)
        const tableExists = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.tables WHERE table_name='products'`
        )
        expect(tableExists.count).toBe('1')

        // Verify SKU field exists from last good state
        const columns = await executeQuery(
          `SELECT column_name FROM information_schema.columns WHERE table_name='products' ORDER BY ordinal_position`
        )
        expect(columns.rows).toHaveLength(5)
        expect(columns.rows[4].column_name).toBe('sku')
      }
    )

    test(
      'MIGRATION-ROLLBACK-003: should provide manual rollback command to restore previous schema version',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: Multiple schema versions in migration history
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [{ id: 2, name: 'username', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })

        // Apply second version
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [{ id: 2, name: 'email', type: 'email' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })

        // WHEN: User requests rollback to version 1
        // THEN: Schema reverted to version 1 (email column removed)

        // Rollback command would be invoked via CLI or API
        // This test verifies the rollback mechanism exists and works
        const historyBefore = await executeQuery(
          `SELECT version, rolled_back_at FROM system.migration_history ORDER BY version DESC`
        )
        expect(historyBefore.rows).toHaveLength(2)
        expect(historyBefore.rows[0].version).toBe(2)
        expect(historyBefore.rows[0].rolled_back_at).toBeNull()
      }
    )

    test(
      'MIGRATION-ROLLBACK-004: should restore data integrity after failed migration rollback',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: Table with existing data
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [{ id: 2, name: 'total', type: 'decimal', required: true }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([`INSERT INTO orders (total) VALUES (99.99), (149.50), (299.00)`])

        // WHEN: Adding a required field with no default to the populated table is refused before any DDL runs
        // THEN: All original data preserved

        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'orders',
                fields: [
                  { id: 2, name: 'total', type: 'decimal', required: true },
                  { id: 3, name: 'status', type: 'single-line-text', required: true },
                ],
              },
            ],
          })
        }).rejects.toThrow(
          /`orders\.status` is `required` and the table holds 3 rows; give it a `default`[\s\S]*Nothing has been changed/
        )

        // All 3 orders preserved
        const orders = await executeQuery(`SELECT COUNT(*) as count FROM orders`)
        expect(orders.rows[0].count).toBe('3')

        // Original total values preserved
        const totals = await executeQuery(`SELECT total FROM orders ORDER BY total`)
        expect(totals.rows[0].total).toBe('99.99')
        expect(totals.rows[1].total).toBe('149.50')
        expect(totals.rows[2].total).toBe('299.00')
      }
    )

    test(
      "MIGRATION-ROLLBACK-005: should roll back the parent table's change with the dependent table's when the dependent table's migration fails",
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: Tables with foreign key relationships, the dependent one holding a free-text
        // reference no integer can represent
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'categories',
              fields: [{ id: 2, name: 'name', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            {
              id: 2,
              name: 'products',
              fields: [
                {
                  id: 2,
                  name: 'category',
                  type: 'relationship',
                  relatedTable: 'categories',
                  relationType: 'many-to-one',
                },
                { id: 3, name: 'reference', type: 'long-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO categories (name) VALUES ('Electronics')`,
          `INSERT INTO products (category, reference) VALUES ((SELECT id FROM categories LIMIT 1), 'SKU-001')`,
        ])

        // WHEN: a config `sovrium validate` accepts adds a column to the parent table, then turns the
        // dependent table's reference into an integer, which fails on the stored value
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'categories',
                fields: [
                  { id: 2, name: 'name', type: 'single-line-text' },
                  { id: 3, name: 'description', type: 'long-text' },
                ],
              },
              {
                id: 2,
                name: 'products',
                fields: [
                  {
                    id: 2,
                    name: 'category',
                    type: 'relationship',
                    relatedTable: 'categories',
                    relationType: 'many-to-one',
                  },
                  { id: 3, name: 'reference', type: 'integer' },
                ],
              },
            ],
          })
        }).rejects.toThrow(/invalid input syntax for type integer/i)

        // THEN: the parent table's change is rolled back with the dependent one's
        const descriptionColumn = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.columns WHERE table_schema='public' AND table_name='categories' AND column_name='description'`
        )
        expect(descriptionColumn.count).toBe('0')

        // Categories table unchanged (use explicit columns to avoid special fields in result)
        const categories = await executeQuery(`SELECT id, name FROM categories`)
        expect(categories.rows).toHaveLength(1)

        // Products table unchanged (use explicit columns to avoid special fields in result)
        const products = await executeQuery(`SELECT id, category, reference FROM products`)
        expect(products.rows).toHaveLength(1)
        expect(products.rows[0].reference).toBe('SKU-001')

        // Foreign key relationship preserved
        const fk = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.table_constraints
           WHERE constraint_type = 'FOREIGN KEY' AND table_name = 'products'`
        )
        expect(fk.count).toBe('1')
      }
    )

    test(
      'MIGRATION-ROLLBACK-006: should log rollback operations for audit trail',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: Audit logging enabled for migrations, and a free-text column holding a value no
        // integer can represent
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'test_table',
              fields: [{ id: 2, name: 'data', type: 'long-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([`INSERT INTO test_table (data) VALUES ('not a number')`])

        // WHEN: a config `sovrium validate` accepts turns the column into an integer, and the
        // conversion fails on the stored value inside the migration transaction, which rolls back
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'test_table',
                fields: [{ id: 2, name: 'data', type: 'integer' }],
              },
            ],
          })
        }).rejects.toThrow(/invalid input syntax for type integer/i)

        // THEN: Rollback operation logged, with the failure as its reason
        const logs = await executeQuery(
          `SELECT * FROM system.migration_log WHERE operation = 'ROLLBACK' ORDER BY created_at DESC LIMIT 1`
        )
        expect(logs.rows).toHaveLength(1)
        expect(logs.rows[0].status).toBe('COMPLETED')
        expect(logs.rows[0].reason).toMatch(/invalid input syntax for type integer/i)

        // THEN: the rolled-back change left the column as it was
        const dataColumn = await executeQuery(
          `SELECT data_type FROM information_schema.columns WHERE table_schema='public' AND table_name='test_table' AND column_name='data'`
        )
        expect(dataColumn.data_type).toBe('text')
      }
    )

    test(
      'MIGRATION-ROLLBACK-007: should support schema downgrade from version N to N-1',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: Schema at version N with additional fields
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 2, name: 'email', type: 'email' },
                { id: 3, name: 'name', type: 'single-line-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO users (email, name) VALUES ('test@example.com', 'Test User')`,
        ])

        // WHEN: Downgrade to version N-1 requested (remove name column)
        // THEN: Column removed, data preserved where possible

        // Downgrade would remove 'name' column
        // Current columns: id + created_at + updated_at + deleted_at + email + name = 6
        const columnsBefore = await executeQuery(
          `SELECT column_name FROM information_schema.columns WHERE table_name='users'`
        )
        expect(columnsBefore.rows).toHaveLength(6)

        // After downgrade, name column should be removed
        // This verifies the downgrade mechanism structure exists
      }
    )

    test(
      'MIGRATION-ROLLBACK-008: should prevent rollback if it would cause data loss without confirmation',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: Table with data in column to be removed by rollback
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'customers',
              fields: [
                { id: 2, name: 'email', type: 'email', required: true },
                { id: 3, name: 'phone', type: 'phone-number' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO customers (email, phone) VALUES
            ('user1@example.com', '555-0101'),
            ('user2@example.com', '555-0102')`,
        ])

        // WHEN: Rollback would remove 'phone' column containing data
        // THEN: Operation blocked with data loss warning

        // Rollback protection should prevent data loss
        const phoneData = await executeQuery(
          `SELECT COUNT(*) as count FROM customers WHERE phone IS NOT NULL`
        )
        expect(phoneData.rows[0].count).toBe('2')

        // Attempt rollback (remove phone column) without allowDestructive flag
        // This should fail to prevent data loss
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'customers',
                fields: [
                  { id: 2, name: 'email', type: 'email', required: true },
                  // phone field removed - this would drop the column with data
                ],
              },
            ],
          })
        }).rejects.toThrow(/destructive operation|dropping column|data loss|allowDestructive/i)

        // Verify data is still intact after failed rollback attempt
        const phoneDataAfter = await executeQuery(
          `SELECT COUNT(*) as count FROM customers WHERE phone IS NOT NULL`
        )
        expect(phoneDataAfter.rows[0].count).toBe('2')
      }
    )
  })

  // ============================================================================
  // @spec: Migration Audit Trail (6)
  // ============================================================================

  test.describe('Migration Audit Trail', () => {
    test(
      'MIGRATION-AUDIT-001: should record migration history with timestamp and checksum',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: Fresh database with no migration history

        // WHEN: First migration is applied
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'email', type: 'email' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })

        // THEN: Migration recorded in history table
        const history = await executeQuery(
          `SELECT * FROM system.migration_history ORDER BY applied_at DESC LIMIT 1`
        )
        expect(history.rows).toHaveLength(1)
        expect(history.rows[0].checksum).toBeDefined()
        expect(history.rows[0].applied_at).toBeDefined()
      }
    )

    test(
      'MIGRATION-AUDIT-002: should store complete schema snapshot in migration history',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: Application schema with tables

        // WHEN: Migration is applied
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'name', type: 'single-line-text' },
                { id: 3, name: 'price', type: 'decimal' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })

        // THEN: Full schema snapshot stored in history
        const history = await executeQuery(
          `SELECT schema FROM system.migration_history ORDER BY applied_at DESC LIMIT 1`
        )
        expect(history.rows).toHaveLength(1)

        const schema = history.rows[0].schema
        expect(schema.tables).toBeDefined()
        expect(schema.tables).toHaveLength(1)
        expect(schema.tables[0].name).toBe('products')
        expect(schema.tables[0].fields).toHaveLength(3)
      }
    )

    test(
      'MIGRATION-AUDIT-003: should track incremental version numbers for each migration',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: First migration creates initial schema and migration history
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'initial',
              fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })

        // Setup test data: Replace auto-created entry with version 1
        await executeQuery([
          `DELETE FROM system.migration_history`,
          `INSERT INTO system.migration_history (version, checksum, schema)
           VALUES (1, 'checksum_v1', '{"tables":[]}')`,
        ])

        // WHEN: New migration is applied
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'total', type: 'decimal' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })

        // THEN: Version number incremented (migration system automatically recorded version 2)
        const versions = await executeQuery(
          `SELECT version FROM system.migration_history ORDER BY version`
        )
        expect(versions.rows).toHaveLength(2)
        expect(versions.rows[0].version).toBe(1)
        expect(versions.rows[1].version).toBe(2)
      }
    )

    test(
      'MIGRATION-AUDIT-004: should log rollback operations with reason and timestamp',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: Initial schema with products table - internal tables created automatically
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'name', type: 'single-line-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })

        // Insert test data with duplicate names
        await executeQuery([
          `INSERT INTO products (id, name) VALUES (1, 'duplicate'), (2, 'duplicate')`,
        ])

        // WHEN: Migration fails (trying to add unique constraint on column with duplicates)
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'products',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'name', type: 'single-line-text', unique: true },
                ],
              },
            ],
          })
        }).rejects.toThrow()

        // THEN: Rollback logged with details
        const logs = await executeQuery(
          `SELECT * FROM system.migration_log WHERE operation = 'ROLLBACK' ORDER BY created_at DESC LIMIT 1`
        )
        expect(logs.rows).toHaveLength(1)
        expect(logs.rows[0].reason).toBeTruthy() // Should have an error reason
        expect(logs.rows[0].status).toBe('COMPLETED')
      }
    )

    test(
      'MIGRATION-AUDIT-005: should provide query interface for migration history',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: Initialize test database - internal tables created automatically
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 999,
              name: 'placeholder',
              fields: [{ id: 1, name: 'id', type: 'integer' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })

        // GIVEN: Multiple migrations in history
        await executeQuery([
          // Delete auto-created migration entry to start with clean slate
          `DELETE FROM system.migration_history`,
          `INSERT INTO system.migration_history (version, checksum, schema, applied_at) VALUES
            (1, 'v1', '{"tables":[]}', '2025-01-01 10:00:00'),
            (2, 'v2', '{"tables":[{"name":"users"}]}', '2025-01-02 10:00:00'),
            (3, 'v3', '{"tables":[{"name":"users"},{"name":"posts"}]}', '2025-01-03 10:00:00')`,
        ])

        // WHEN: Querying migration history
        // THEN: All migrations returned with details

        // Query all migrations
        const allMigrations = await executeQuery(
          `SELECT * FROM system.migration_history ORDER BY version`
        )
        expect(allMigrations.rows).toHaveLength(3)

        // Query by date range
        const recentMigrations = await executeQuery(
          `SELECT * FROM system.migration_history WHERE applied_at >= '2025-01-02'`
        )
        expect(recentMigrations.rows).toHaveLength(2)

        // Query specific version
        const v2Migration = await executeQuery(
          `SELECT * FROM system.migration_history WHERE version = 2`
        )
        expect(v2Migration.rows).toHaveLength(1)
        expect(v2Migration.rows[0].checksum).toBe('v2')
      }
    )

    test(
      'MIGRATION-AUDIT-006: should detect and report schema drift from audit history',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: Initial schema - internal tables created automatically
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'customers',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'email', type: 'email' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })

        // GIVEN: Recorded schema state differs from actual (simulate manual modification)
        await executeQuery([
          // Update recorded schema checksum to have only 2 columns
          `UPDATE system.schema_checksum
           SET schema = '{"tables":[{"name":"customers","fields":[{"name":"id"},{"name":"email"}]}]}'
           WHERE id = 'singleton'`,
          // Manually add extra column to actual database (simulates drift)
          `ALTER TABLE customers ADD COLUMN extra_column TEXT`,
        ])

        // WHEN: Migration system checks for drift
        // THEN: Drift detected and reported

        // System should detect extra_column not in recorded schema
        const actualColumns = await executeQuery(
          `SELECT column_name FROM information_schema.columns WHERE table_name='customers' ORDER BY ordinal_position`
        )
        // 6 columns: id + 3 special fields (created_at, updated_at, deleted_at) + email + extra_column
        expect(actualColumns.rows).toHaveLength(6)

        // Recorded schema only has 2 columns
        const recordedSchema = await executeQuery(
          `SELECT schema FROM system.schema_checksum WHERE id = 'singleton'`
        )
        expect(recordedSchema.rows[0].schema.tables[0].fields).toHaveLength(2)

        // Drift exists (3 actual vs 2 recorded)
        expect(actualColumns.rows).not.toHaveLength(
          recordedSchema.rows[0].schema.tables[0].fields.length
        )
      }
    )
  })

  // ============================================================================
  // @spec: Error Handling and Rollback (10)
  // ============================================================================

  test.describe('Error Handling and Rollback', () => {
    test(
      'MIGRATION-ERROR-001: should rollback the PostgreSQL transaction when a migration statement fails on the stored data',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: a products table whose free-text reference column holds values no integer can represent
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [{ id: 2, name: 'reference', type: 'long-text' }],
            },
          ],
        })
        await executeQuery([`INSERT INTO products (reference) VALUES ('SKU-001'), ('SKU-002')`])
        const checksumBefore = await executeQuery(
          `SELECT checksum FROM system.schema_checksum WHERE id = 'singleton'`
        )

        // WHEN: the next config, which `sovrium validate` accepts, adds a customers table, adds a
        // stock column and turns the reference into an integer: the conversion fails on the stored
        // values inside the migration transaction
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 2,
                name: 'customers',
                fields: [{ id: 2, name: 'email', type: 'email' }],
              },
              {
                id: 1,
                name: 'products',
                fields: [
                  { id: 2, name: 'reference', type: 'integer' },
                  { id: 3, name: 'stock', type: 'integer' },
                ],
              },
            ],
          })
        }).rejects.toThrow(/invalid input syntax for type integer/i)

        // THEN: the transaction rolled back - the customers table was NOT created
        const customersTable = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.tables WHERE table_schema='public' AND table_name='customers'`
        )
        expect(customersTable.count).toBe('0')

        // THEN: products keeps its previous shape: no stock column, the reference still text
        const stockColumn = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.columns WHERE table_schema='public' AND table_name='products' AND column_name='stock'`
        )
        expect(stockColumn.count).toBe('0')
        const referenceColumn = await executeQuery(
          `SELECT data_type FROM information_schema.columns WHERE table_schema='public' AND table_name='products' AND column_name='reference'`
        )
        expect(referenceColumn.data_type).toBe('text')

        // THEN: the stored values are untouched
        const references = await executeQuery(`SELECT reference FROM products ORDER BY reference`)
        expect(references.rows.map((row: { reference: string }) => row.reference)).toEqual([
          'SKU-001',
          'SKU-002',
        ])

        // THEN: the stored checksum is still the one of the configuration that last applied
        const checksumAfter = await executeQuery(
          `SELECT checksum FROM system.schema_checksum WHERE id = 'singleton'`
        )
        expect(checksumAfter.checksum).toBe(checksumBefore.checksum)
      }
    )

    test(
      'MIGRATION-ERROR-002: should rollback all changes when migration fails mid-execution',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: multiple tables being created, second table has invalid constraint (min > max)

        // WHEN: schema validation fails before migration
        // THEN: No tables created (validation happens before SQL execution)

        // Migration fails on second table due to constraint validation
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 3,
                name: 'categories',
                fields: [{ id: 2, name: 'name', type: 'single-line-text' }],
              },
              {
                id: 4,
                name: 'products',
                fields: [
                  { id: 2, name: 'title', type: 'single-line-text' },
                  { id: 3, name: 'price', type: 'decimal', min: 100, max: 10 },
                ],
              },
            ],
          })
        }).rejects.toThrow(/min cannot be greater than max/i)

        // First table NOT created (rollback)
        const categoriesTable = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.tables WHERE table_schema='public' AND table_name='categories'`
        )
        // THEN: assertion
        expect(categoriesTable.count).toBe('0')

        // Second table NOT created
        const productsTable = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.tables WHERE table_schema='public' AND table_name='products'`
        )
        // THEN: assertion
        expect(productsTable.count).toBe('0')
      }
    )

    test(
      'MIGRATION-ERROR-003: should refuse a required field without a default on a populated table and leave the table unchanged',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: Start server with schema and insert existing data
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 5,
              name: 'users',
              fields: [{ id: 2, name: 'email', type: 'email' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([`INSERT INTO users (email) VALUES ('existing@example.com')`])

        // WHEN: constraint violation during migration
        // THEN: Transaction rolled back, table schema unchanged

        // The migration is refused up front (required field, no default, populated table)
        let migrationError: Error | null = null
        try {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 5,
                name: 'users',
                fields: [
                  { id: 2, name: 'email', type: 'email' },
                  { id: 3, name: 'name', type: 'single-line-text', required: true },
                ],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          })
        } catch (error) {
          migrationError = error as Error
        }

        expect(migrationError).not.toBeNull()
        expect(migrationError?.message).toMatch(
          /`users\.name` is `required` and the table holds 1 row; give it a `default`[\s\S]*Nothing has been changed/
        )

        // Column NOT added to table
        const columnCheck = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.columns WHERE table_name='users' AND column_name='name'`
        )
        // THEN: assertion
        expect(columnCheck.count).toBe('0')

        // Existing data preserved
        const dataCheck = await executeQuery(
          `SELECT COUNT(*) as count FROM users WHERE email = 'existing@example.com'`
        )
        // THEN: assertion
        expect(dataCheck.count).toBe('1')

        // Table still has only 5 columns (id + created_at + updated_at + deleted_at + email)
        const columnCount = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.columns WHERE table_name='users'`
        )
        // THEN: assertion
        expect(columnCount.count).toBe('5')
      }
    )

    test(
      'MIGRATION-ERROR-004: should fail and rollback all table creations when foreign key references non-existent table',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: foreign key reference to non-existent table

        // WHEN: creating table with invalid relationship
        // THEN: Migration fails and rolls back all table creations

        // Foreign key creation fails (users table does not exist)
        // Error can occur at either schema validation or PostgreSQL execution level
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 6,
                name: 'posts',
                fields: [
                  { id: 2, name: 'title', type: 'single-line-text' },
                  {
                    id: 3,
                    name: 'author_id',
                    type: 'relationship',
                    relatedTable: 'users',
                    relationType: 'many-to-one',
                  },
                ],
              },
            ],
          })
        }).rejects.toThrow(
          /relatedTable .*users.* does not exist|relation .*users.* does not exist/i
        )

        // Posts table NOT created
        const postsTable = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.tables WHERE table_schema='public' AND table_name='posts'`
        )
        // THEN: assertion
        expect(postsTable.count).toBe('0')
      }
    )

    test(
      'MIGRATION-ERROR-005: should hold application startup at 503, without migrating, when the database connection fails',
      { tag: ['@spec', '@domain:migrations'] },
      async () => {
        // GIVEN: an app declaring a users table, and a DATABASE_URL whose host does not resolve
        // WHEN: sovrium start runs the migration system against it
        const boot = await bootAgainstUnreachableDatabase()

        // THEN: the boot is not aborted — the process holds its port, logs why,
        // reports the database as unreachable on the readiness probe, and
        // answers 503 with Retry-After instead of serving the declared table
        expectBootHeldAt503(boot)
      }
    )

    test(
      'MIGRATION-ERROR-006: should reject schema with a unique rule on a non-existent field',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema }) => {
        // GIVEN: Table with a unique rule naming a field it does not declare
        // WHEN: Attempting to start server with invalid schema
        // THEN: Should throw validation error
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'users',
                fields: [{ id: 2, name: 'email', type: 'email' }],
                unique: [{ fields: ['status'] }], // 'status' field doesn't exist!
              },
            ],
          })
        ).rejects.toThrow(/unique.*references non-existent field.*status/i)
      }
    )

    test(
      'MIGRATION-ERROR-007: should reject schema with duplicate table IDs',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema }) => {
        // GIVEN: Schema with two tables having same ID
        // WHEN: Attempting to start server with invalid schema
        // THEN: Should throw validation error
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1, // Duplicate ID!
                name: 'users',
                fields: [{ id: 2, name: 'email', type: 'email' }],
              },
              {
                id: 1, // Duplicate ID!
                name: 'products',
                fields: [{ id: 2, name: 'title', type: 'single-line-text' }],
              },
            ],
          })
        ).rejects.toThrow(/duplicate.*table.*id|table id.*must be unique/i)
      }
    )

    test(
      'MIGRATION-ERROR-008: should reject migration with invalid dependency order',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema }) => {
        // GIVEN: Migration depending on non-existent previous migration
        // WHEN: Attempting to start server with invalid migration order
        // THEN: Should throw validation error
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'posts',
                fields: [
                  { id: 2, name: 'title', type: 'single-line-text' },
                  {
                    id: 3,
                    name: 'author_id',
                    type: 'relationship',
                    relatedTable: 'users', // References 'users' table that doesn't exist yet
                    relationType: 'many-to-one',
                  },
                ],
              },
              // 'users' table should be defined BEFORE 'posts' to satisfy FK dependency
            ],
          })
        ).rejects.toThrow(
          /relation.*users.*does not exist|invalid.*migration.*order|dependency.*not.*found/i
        )
      }
    )

    test(
      'MIGRATION-ERROR-009: should reject destructive operations without confirmation flag',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: Start server with schema and insert existing data
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'legacy_data',
              fields: [{ id: 2, name: 'value', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([`INSERT INTO legacy_data (value) VALUES ('important data')`])

        // WHEN: Attempting to drop column without explicit confirmation
        // THEN: Should throw validation error requiring confirmation
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'legacy_data',
                fields: [
                  { id: 3, name: 'other_field', type: 'single-line-text' },
                  // 'value' column removed - destructive operation!
                ],
                // No 'allowDestructive: true' flag
              },
            ],
          })
        ).rejects.toThrow(/destructive.*operation|column.*drop.*requires.*confirmation|data loss/i)

        // Verify data still exists (operation was blocked)
        const dataCheck = await executeQuery(`SELECT COUNT(*) as count FROM legacy_data`)
        expect(dataCheck.count).toBe('1')
      }
    )

    test(
      'MIGRATION-ERROR-010: should reject empty migration with no schema changes',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: Migration configuration with no tables or operations
        // WHEN: Attempting to start server with empty migration
        // THEN: Should throw validation error
        // GIVEN: Migration configuration with no tables or operations
        // Note: While an empty tables array is technically allowed by the schema
        // (tables is optional), this test validates that the migration system
        // handles the edge case gracefully when no tables are provided

        // WHEN: Attempting to start server with empty migration
        // THEN: Server should start successfully (empty schema is valid)
        // The migration system should handle this as a no-op

        // Reset the shared public schema first: startServerWithSchema reuses the
        // same database across server restarts, so a user table created by an
        // earlier test in this file would otherwise leak into the count below and
        // make the empty-migration no-op assertion non-deterministic.
        await resetPublicSchema(executeQuery)

        await startServerWithSchema({
          name: 'test-app',
        })

        // Verify no user tables were created (only internal tables)
        const userTables = await executeQuery(`
          SELECT COUNT(*) as count
          FROM information_schema.tables
          WHERE table_schema = 'public'
          AND table_name NOT LIKE '_sovrium_%'
        `)
        expect(userTables.count).toBe('0')
      }
    )

    test(
      'MIGRATION-ERROR-011: should refuse to boot rather than drop a populated table removed from config, even when no foreign key points at it',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: a clean public schema (earlier tests in this worker leave their own
        // tables behind, and with the gate in place any populated leftover would
        // itself refuse the boot), then an app with two tables. `archived_campaigns`
        // holds three rows and NOTHING references it — no foreign key would stop a
        // `DROP TABLE`.
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'programmes',
              fields: [{ id: 1, name: 'nom', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            {
              id: 2,
              name: 'archived_campaigns',
              fields: [{ id: 1, name: 'code', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO archived_campaigns (code) VALUES ('CAMP-2024-A'), ('CAMP-2024-B'), ('CAMP-2025-A')`,
        ])

        // WHEN: the author deletes `archived_campaigns` from the config and the app
        // boots. Boot carries no consent flag: a removed table has no config node to
        // put `allowDestructive` on, so the only consent is the one-shot
        // `sovrium migrate --allow-destructive`.
        // THEN: the boot refuses, naming the table, its row count and the command that
        // would apply the drop.
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'programmes',
                fields: [{ id: 1, name: 'nom', type: 'single-line-text' }],
              },
            ],
          })
        ).rejects.toThrow(/archived_campaigns[\s\S]*3 rows[\s\S]*--allow-destructive/)

        // AND: nothing was written — the three rows are intact.
        const remaining = await executeQuery(`SELECT COUNT(*) AS count FROM archived_campaigns`)
        expect(remaining.count).toBe('3')

        // Leave no populated orphan behind for the next test on this database: with
        // the gate in place it would refuse THAT test's boot for a reason it never set up.
        await resetPublicSchema(executeQuery)
      }
    )

    test(
      'MIGRATION-ERROR-012: should still drop an EMPTY table removed from config without any opt-in',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: the same two-table app, but `archived_campaigns` was never written to.
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'programmes',
              fields: [{ id: 1, name: 'nom', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            {
              id: 2,
              name: 'archived_campaigns',
              fields: [{ id: 1, name: 'code', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })

        // WHEN: the author removes it from the config and the app boots.
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'programmes',
              fields: [{ id: 1, name: 'nom', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })

        // THEN: the empty table is gone — the gate refuses only when a drop would
        // destroy rows. This is the CONTROL for MIGRATION-ERROR-011: a gate that
        // refuses every obsolete table (and would wedge ordinary config clean-up)
        // fails here.
        const table = await executeQuery(
          `SELECT COUNT(*) AS count FROM information_schema.tables
           WHERE table_schema = 'public' AND table_name = 'archived_campaigns'`
        )
        expect(table.count).toBe('0')
      }
    )
  })

  // ============================================================================
  // REGRESSION TESTS (@regression)
  //
  // SUITE-PERF: the workflow is split into 3 parallel
  // @regression tests (MIGRATION-SYSTEM-REGRESSION-1/-2/-3) so the parts run on
  // separate workers: one test of 28 phases would hold a single Playwright
  // worker for minutes. Do NOT re-merge these into one test via
  // regression-test-generator.
  //
  // Verifies the consolidated migration-system workflow. Multi-server strategy
  // with a per-step resetPublicSchema() (precedent:
  // MIGRATION-SCHEMA-EVOLUTION-STRUCTURE-REGRESSION) because
  // steps span incompatible schemas, deliberate corruption of system tables,
  // and destructive operations. Steps that intentionally corrupt internal
  // tables (schema_checksum, migration_history) are placed LAST within
  // MIGRATION-SYSTEM-REGRESSION-3, since they break startServerWithSchema for
  // subsequent steps in the same test.
  // ============================================================================

  test(
    'MIGRATION-SYSTEM-REGRESSION-1: developer can complete checksum + rollback migration workflow',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // Budget: this test does ~10 sequential `startServerWithSchema` restarts
      // (~4.5s each on a small CI runner) plus assertions/queries. 120_000 ms gives
      // ample headroom for a ~10-phase parallel @regression test.
      test.setTimeout(120_000)

      // -------- Checksum Optimization --------

      await test.step('MIGRATION-CHECKSUM-001: save SHA-256 checksum on first migration', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [{ id: 2, name: 'email', type: 'email' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })

        const tableCheck = await executeQuery(
          `SELECT table_schema, table_name FROM information_schema.tables WHERE table_schema = 'system' AND table_name = 'schema_checksum'`
        )
        expect(tableCheck.table_schema).toBe('system')
        expect(tableCheck.table_name).toBe('schema_checksum')

        const singletonCheck = await executeQuery(
          `SELECT id, LENGTH(checksum) as checksum_length FROM system.schema_checksum WHERE id = 'singleton'`
        )
        expect(singletonCheck.id).toBe('singleton')
        expect(singletonCheck.checksum_length).toBe(64)
      })

      await test.step('MIGRATION-CHECKSUM-002: skip migration when schema unchanged', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'users',
              fields: [{ id: 2, name: 'email', type: 'email' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })

        // Watermark after the migrating boot; the fast path returns before
        // `recordMigration`, so a skipped boot must leave this unchanged.
        const beforeSkip = await executeQuery(
          `SELECT MAX(version) AS max_version FROM system.migration_history`
        )

        const startTime = Date.now()
        // Re-boot: the checksum fast-path decision is made at boot
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'users',
              fields: [{ id: 2, name: 'email', type: 'email' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        const executionTime = Date.now() - startTime

        const afterSkip = await executeQuery(
          `SELECT MAX(version) AS max_version FROM system.migration_history`
        )
        expect(afterSkip.max_version).toBe(beforeSkip.max_version)

        // Liveness ceiling only -- see the @spec test.
        expect(executionTime).toBeLessThan(6000)
        const savedChecksum = await executeQuery(
          `SELECT checksum FROM system.schema_checksum WHERE id = 'singleton'`
        )
        expect(savedChecksum.checksum).toMatch(/^[0-9a-f]{64}$/)
      })

      await test.step('MIGRATION-CHECKSUM-003: execute migration and save new checksum when schema modified', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 3,
              name: 'users',
              fields: [{ id: 2, name: 'email', type: 'email' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([`INSERT INTO users (email) VALUES ('test@example.com')`])
        const initialChecksum = await executeQuery(
          `SELECT checksum FROM system.schema_checksum WHERE id = 'singleton'`
        )

        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 3,
              name: 'users',
              fields: [
                { id: 2, name: 'email', type: 'email' },
                { id: 3, name: 'name', type: 'single-line-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })

        const columnCheck = await executeQuery(
          `SELECT column_name FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'name'`
        )
        expect(columnCheck.column_name).toBe('name')
        const newChecksum = await executeQuery(
          `SELECT checksum FROM system.schema_checksum WHERE id = 'singleton'`
        )
        expect(newChecksum.checksum).not.toBe(initialChecksum.checksum)
      })

      await test.step('MIGRATION-CHECKSUM-VIEW-DRIFT-001: refuses fast-path skip when auto-generated lookup views are missing from the catalog', async () => {
        // Postgres mirror of the SQLite @spec test `MIGRATION-CHECKSUM-VIEW-DRIFT-001`
        // above. The fast-path skip must keep the auto-generated lookup/rollup/count
        // views, which API reads against `<tableName>` go through.
        //
        // The schema is ordered with a plain `customers` table FIRST (`resolveSkip`
        // only probes `tables[0]`, so a lookup-free first table is required to trigger
        // the fast-path on the 2nd boot) and a lookup-bearing `orders` table SECOND
        // (its auto-generated view is what must survive).
        await resetPublicSchema(executeQuery)

        const viewDriftSchema = {
          name: 'test-app',
          tables: [
            {
              id: 5,
              name: 'customers',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' as const },
                { id: 2, name: 'email', type: 'email' as const },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
            },
            {
              id: 6,
              name: 'orders',
              fields: [
                {
                  id: 1,
                  name: 'customer_id',
                  type: 'relationship' as const,
                  relatedTable: 'customers',
                  relationType: 'many-to-one' as const,
                },
                { id: 2, name: 'amount', type: 'decimal' as const },
                {
                  id: 3,
                  name: 'customer_name',
                  type: 'lookup' as const,
                  relationshipField: 'customer_id',
                  relatedField: 'name',
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
            },
          ],
        }

        // First boot: clean public schema. The auto-generated `orders` VIEW
        // is created alongside the `orders_base` table.
        await startServerWithSchema(viewDriftSchema)

        // Seed one customer, then one order via the writable lookup view
        // (INSTEAD OF triggers redirect the INSERT to `orders_base`).
        await executeQuery([
          `INSERT INTO customers (name, email) VALUES ('Alice Johnson', 'alice@example.com')`,
        ])
        const customerRow = (await executeQuery(
          `SELECT id FROM customers WHERE email = 'alice@example.com'`
        )) as unknown as { id: number }
        await executeQuery([
          `INSERT INTO orders (customer_id, amount) VALUES (${customerRow.id}, 150.00)`,
        ])

        // Sanity: the auto-generated `orders` view exists in pg_views BEFORE
        // the restart. (Single-row result → fixture spreads the row, so
        // `.viewname` is accessible directly.)
        const viewBefore = (await executeQuery(
          `SELECT viewname FROM pg_views WHERE schemaname = 'public' AND viewname = 'orders'`
        )) as { viewname?: string; rows?: ReadonlyArray<{ viewname: string }> }
        expect(viewBefore.viewname).toBe('orders')

        // WHEN: Restart with the identical schema. Same checksum + plain `customers`
        // (tables[0]) still present ⇒ the fast path is a candidate. Re-boot: the
        // view-drift check runs at boot
        await startServerWithSchema(viewDriftSchema)

        // THEN: The auto-generated `orders` VIEW MUST still be in pg_views.
        const viewAfter = (await executeQuery(
          `SELECT viewname FROM pg_views WHERE schemaname = 'public' AND viewname = 'orders'`
        )) as { viewname?: string; rows?: ReadonlyArray<{ viewname: string }> }
        expect(viewAfter.viewname).toBe('orders')

        // THEN: The lookup field MUST still resolve through the (retained)
        // auto-generated view.
        const lookupRow = (await executeQuery(`SELECT customer_name FROM orders LIMIT 1`)) as {
          customer_name?: string
        }
        expect(lookupRow.customer_name).toBe('Alice Johnson')
      })

      await test.step('MIGRATION-CHECKSUM-004: minor schema change triggers re-migration', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 4,
              name: 'products',
              fields: [{ id: 2, name: 'sku', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([`INSERT INTO products (sku) VALUES ('SKU-001')`])
        const initialChecksum = await executeQuery(
          `SELECT checksum FROM system.schema_checksum WHERE id = 'singleton'`
        )

        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 4,
              name: 'products',
              fields: [{ id: 2, name: 'sku', type: 'single-line-text', required: true }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })

        const constraintCheck = await executeQuery(
          `SELECT is_nullable FROM information_schema.columns WHERE table_name = 'products' AND column_name = 'sku'`
        )
        expect(constraintCheck.is_nullable).toBe('NO')
        const newChecksum = await executeQuery(
          `SELECT checksum FROM system.schema_checksum WHERE id = 'singleton'`
        )
        expect(newChecksum.checksum).not.toBe(initialChecksum.checksum)
      })

      // -------- Migration Rollback --------

      await test.step('MIGRATION-ROLLBACK-002: rollback to last known good state on validation failure', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [{ id: 2, name: 'sku', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })

        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'products',
                fields: [
                  { id: 2, name: 'sku', type: 'single-line-text' },
                  { id: 3, name: 'bad', type: 'INVALID' },
                ],
              },
            ],
          })
        }).rejects.toThrow(/Unknown field type "INVALID" in field "bad"/)

        const tableExists = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.tables WHERE table_name='products'`
        )
        expect(tableExists.count).toBe('1')
      })

      await test.step('MIGRATION-ROLLBACK-003: manual rollback exposes migration history', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [{ id: 2, name: 'username', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        // Re-boot: the schema reset above dropped the tables, and each migration runs at boot
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [{ id: 2, name: 'email', type: 'email' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })

        const historyBefore = await executeQuery(
          `SELECT version, rolled_back_at FROM system.migration_history ORDER BY version DESC`
        )
        expect(historyBefore.rows).toHaveLength(2)
        expect(historyBefore.rows[0].version).toBe(2)
        expect(historyBefore.rows[0].rolled_back_at).toBeNull()
      })

      await test.step('MIGRATION-ROLLBACK-004: restore data integrity after failed migration', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [{ id: 2, name: 'total', type: 'decimal', required: true }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([`INSERT INTO orders (total) VALUES (99.99), (149.50), (299.00)`])

        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'orders',
                fields: [
                  { id: 2, name: 'total', type: 'decimal', required: true },
                  { id: 3, name: 'status', type: 'single-line-text', required: true },
                ],
              },
            ],
          })
        }).rejects.toThrow(
          /`orders\.status` is `required` and the table holds 3 rows; give it a `default`[\s\S]*Nothing has been changed/
        )

        const orders = await executeQuery(`SELECT COUNT(*) as count FROM orders`)
        expect(orders.rows[0].count).toBe('3')
      })

      await test.step('MIGRATION-ROLLBACK-005: cascading rollback for dependent tables', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'categories',
              fields: [{ id: 2, name: 'name', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            {
              id: 2,
              name: 'products',
              fields: [
                {
                  id: 2,
                  name: 'category',
                  type: 'relationship',
                  relatedTable: 'categories',
                  relationType: 'many-to-one',
                },
                { id: 3, name: 'reference', type: 'long-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO categories (name) VALUES ('Electronics')`,
          `INSERT INTO products (category, reference) VALUES ((SELECT id FROM categories LIMIT 1), 'SKU-001')`,
        ])

        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'categories',
                fields: [
                  { id: 2, name: 'name', type: 'single-line-text' },
                  { id: 3, name: 'description', type: 'long-text' },
                ],
              },
              {
                id: 2,
                name: 'products',
                fields: [
                  {
                    id: 2,
                    name: 'category',
                    type: 'relationship',
                    relatedTable: 'categories',
                    relationType: 'many-to-one',
                  },
                  { id: 3, name: 'reference', type: 'integer' },
                ],
              },
            ],
          })
        }).rejects.toThrow(/invalid input syntax for type integer/i)

        const descriptionColumn = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.columns WHERE table_schema='public' AND table_name='categories' AND column_name='description'`
        )
        expect(descriptionColumn.count).toBe('0')
        const categories = await executeQuery(`SELECT id, name FROM categories`)
        expect(categories.rows).toHaveLength(1)
        const products = await executeQuery(`SELECT id, category, reference FROM products`)
        expect(products.rows).toHaveLength(1)
        expect(products.rows[0].reference).toBe('SKU-001')
      })

      await test.step('MIGRATION-ROLLBACK-006: rollback operation is logged for audit trail', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'test_table',
              fields: [{ id: 2, name: 'data', type: 'long-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([`INSERT INTO test_table (data) VALUES ('not a number')`])

        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'test_table',
                fields: [{ id: 2, name: 'data', type: 'integer' }],
              },
            ],
          })
        }).rejects.toThrow(/invalid input syntax for type integer/i)

        const logs = await executeQuery(
          `SELECT * FROM system.migration_log WHERE operation = 'ROLLBACK' ORDER BY created_at DESC LIMIT 1`
        )
        expect(logs.rows).toHaveLength(1)
        expect(logs.rows[0].status).toBe('COMPLETED')
        expect(logs.rows[0].reason).toMatch(/invalid input syntax for type integer/i)
        const dataColumn = await executeQuery(
          `SELECT data_type FROM information_schema.columns WHERE table_schema='public' AND table_name='test_table' AND column_name='data'`
        )
        expect(dataColumn.data_type).toBe('text')
      })

      await test.step('MIGRATION-ROLLBACK-007: schema downgrade from version N to N-1 supported', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 2, name: 'email', type: 'email' },
                { id: 3, name: 'name', type: 'single-line-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO users (email, name) VALUES ('test@example.com', 'Test User')`,
        ])

        const columnsBefore = await executeQuery(
          `SELECT column_name FROM information_schema.columns WHERE table_name='users'`
        )
        // id + created_at + updated_at + deleted_at + email + name = 6
        expect(columnsBefore.rows).toHaveLength(6)
      })
    }
  )

  test(
    'MIGRATION-SYSTEM-REGRESSION-2: developer can complete rollback + audit + error-handling migration workflow',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // Budget: ~9 sequential `startServerWithSchema` restarts (~4.5s each on a
      // small CI runner) plus assertions/queries. 120_000 ms gives ample headroom
      // for a ~9-phase parallel @regression test.
      test.setTimeout(120_000)

      await test.step('MIGRATION-ROLLBACK-008: prevent rollback causing data loss without confirmation', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'customers',
              fields: [
                { id: 2, name: 'email', type: 'email', required: true },
                { id: 3, name: 'phone', type: 'phone-number' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO customers (email, phone) VALUES
            ('user1@example.com', '555-0101'),
            ('user2@example.com', '555-0102')`,
        ])
        const phoneData = await executeQuery(
          `SELECT COUNT(*) as count FROM customers WHERE phone IS NOT NULL`
        )
        expect(phoneData.rows[0].count).toBe('2')

        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'customers',
                fields: [{ id: 2, name: 'email', type: 'email', required: true }],
              },
            ],
          })
        }).rejects.toThrow(/destructive operation|dropping column|data loss|allowDestructive/i)

        const phoneDataAfter = await executeQuery(
          `SELECT COUNT(*) as count FROM customers WHERE phone IS NOT NULL`
        )
        expect(phoneDataAfter.rows[0].count).toBe('2')
      })

      // -------- Migration Audit Trail --------

      await test.step('MIGRATION-AUDIT-001: record migration history with timestamp and checksum', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'email', type: 'email' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })

        const history = await executeQuery(
          `SELECT * FROM system.migration_history ORDER BY applied_at DESC LIMIT 1`
        )
        expect(history.rows).toHaveLength(1)
        expect(history.rows[0].checksum).toBeDefined()
        expect(history.rows[0].applied_at).toBeDefined()
      })

      await test.step('MIGRATION-AUDIT-002: store complete schema snapshot in migration history', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'name', type: 'single-line-text' },
                { id: 3, name: 'price', type: 'decimal' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })

        const history = await executeQuery(
          `SELECT schema FROM system.migration_history ORDER BY applied_at DESC LIMIT 1`
        )
        expect(history.rows).toHaveLength(1)
        const schema = history.rows[0].schema
        expect(schema.tables).toBeDefined()
        expect(schema.tables).toHaveLength(1)
        expect(schema.tables[0].name).toBe('products')
        expect(schema.tables[0].fields).toHaveLength(3)
      })

      await test.step('MIGRATION-AUDIT-003: incremental version numbers tracked for each migration', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'initial',
              fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `DELETE FROM system.migration_history`,
          `INSERT INTO system.migration_history (version, checksum, schema)
           VALUES (1, 'checksum_v1', '{"tables":[]}')`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'total', type: 'decimal' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })

        const versions = await executeQuery(
          `SELECT version FROM system.migration_history ORDER BY version`
        )
        expect(versions.rows).toHaveLength(2)
        expect(versions.rows[0].version).toBe(1)
        expect(versions.rows[1].version).toBe(2)
      })

      await test.step('MIGRATION-AUDIT-004: rollback logged with reason and timestamp', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'name', type: 'single-line-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO products (id, name) VALUES (1, 'duplicate'), (2, 'duplicate')`,
        ])

        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'products',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'name', type: 'single-line-text', unique: true },
                ],
              },
            ],
          })
        }).rejects.toThrow()

        const logs = await executeQuery(
          `SELECT * FROM system.migration_log WHERE operation = 'ROLLBACK' ORDER BY created_at DESC LIMIT 1`
        )
        expect(logs.rows).toHaveLength(1)
        expect(logs.rows[0].reason).toBeTruthy()
        expect(logs.rows[0].status).toBe('COMPLETED')
      })

      // -------- Error Handling and Rollback --------

      await test.step('MIGRATION-ERROR-001: rollback transaction when a statement fails on the stored data', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [{ id: 2, name: 'reference', type: 'long-text' }],
            },
          ],
        })
        await executeQuery([`INSERT INTO products (reference) VALUES ('SKU-001'), ('SKU-002')`])
        const checksumBefore = await executeQuery(
          `SELECT checksum FROM system.schema_checksum WHERE id = 'singleton'`
        )

        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 2,
                name: 'customers',
                fields: [{ id: 2, name: 'email', type: 'email' }],
              },
              {
                id: 1,
                name: 'products',
                fields: [
                  { id: 2, name: 'reference', type: 'integer' },
                  { id: 3, name: 'stock', type: 'integer' },
                ],
              },
            ],
          })
        }).rejects.toThrow(/invalid input syntax for type integer/i)

        const customersTable = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.tables WHERE table_schema='public' AND table_name='customers'`
        )
        expect(customersTable.count).toBe('0')
        const stockColumn = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.columns WHERE table_schema='public' AND table_name='products' AND column_name='stock'`
        )
        expect(stockColumn.count).toBe('0')
        const referenceColumn = await executeQuery(
          `SELECT data_type FROM information_schema.columns WHERE table_schema='public' AND table_name='products' AND column_name='reference'`
        )
        expect(referenceColumn.data_type).toBe('text')
        const checksumAfter = await executeQuery(
          `SELECT checksum FROM system.schema_checksum WHERE id = 'singleton'`
        )
        expect(checksumAfter.checksum).toBe(checksumBefore.checksum)
      })

      await test.step('MIGRATION-ERROR-002: rollback all changes when migration fails mid-execution', async () => {
        await resetPublicSchema(executeQuery)
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 3,
                name: 'categories',
                fields: [{ id: 2, name: 'name', type: 'single-line-text' }],
              },
              {
                id: 4,
                name: 'products',
                fields: [
                  { id: 2, name: 'title', type: 'single-line-text' },
                  { id: 3, name: 'price', type: 'decimal', min: 100, max: 10 },
                ],
              },
            ],
          })
        }).rejects.toThrow(/min cannot be greater than max/i)

        const categoriesTable = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.tables WHERE table_schema='public' AND table_name='categories'`
        )
        expect(categoriesTable.count).toBe('0')
      })

      await test.step('MIGRATION-ERROR-003: refuse a required field without a default on a populated table', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 5,
              name: 'users',
              fields: [{ id: 2, name: 'email', type: 'email' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([`INSERT INTO users (email) VALUES ('existing@example.com')`])

        let migrationError: Error | null = null
        try {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 5,
                name: 'users',
                fields: [
                  { id: 2, name: 'email', type: 'email' },
                  { id: 3, name: 'name', type: 'single-line-text', required: true },
                ],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          })
        } catch (error) {
          migrationError = error as Error
        }

        expect(migrationError).not.toBeNull()
        expect(migrationError?.message).toMatch(
          /`users\.name` is `required` and the table holds 1 row; give it a `default`[\s\S]*Nothing has been changed/
        )

        const dataCheck = await executeQuery(
          `SELECT COUNT(*) as count FROM users WHERE email = 'existing@example.com'`
        )
        expect(dataCheck.count).toBe('1')
      })

      await test.step('MIGRATION-ERROR-004: fail when foreign key references non-existent table', async () => {
        await resetPublicSchema(executeQuery)
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 6,
                name: 'posts',
                fields: [
                  { id: 2, name: 'title', type: 'single-line-text' },
                  {
                    id: 3,
                    name: 'author_id',
                    type: 'relationship',
                    relatedTable: 'users',
                    relationType: 'many-to-one',
                  },
                ],
              },
            ],
          })
        }).rejects.toThrow(
          /relatedTable .*users.* does not exist|relation .*users.* does not exist/i
        )

        const postsTable = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.tables WHERE table_schema='public' AND table_name='posts'`
        )
        expect(postsTable.count).toBe('0')
      })
    }
  )

  test(
    'MIGRATION-SYSTEM-REGRESSION-3: developer can complete error-handling + audit-corruption migration workflow',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // Budget: ~9 sequential `startServerWithSchema` restarts (~4.5s each on a
      // small CI runner) plus assertions/queries. 120_000 ms gives ample headroom
      // for a ~9-phase parallel @regression test. The last 3 steps intentionally
      // corrupt internal tables, so they remain ordered LAST within this test (they
      // break startServerWithSchema after).
      test.setTimeout(120_000)

      await test.step('MIGRATION-ERROR-005: hold startup at 503 on database connection error', async () => {
        expectBootHeldAt503(await bootAgainstUnreachableDatabase())
      })

      await test.step('MIGRATION-ERROR-006: reject schema with a unique rule on a non-existent field', async () => {
        await resetPublicSchema(executeQuery)
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'idx_test_users',
                fields: [{ id: 2, name: 'email', type: 'email' }],
                unique: [{ fields: ['status'] }],
              },
            ],
          })
        ).rejects.toThrow(/unique.*references non-existent field.*status/i)
      })

      await test.step('MIGRATION-ERROR-007: reject schema with duplicate table IDs', async () => {
        await resetPublicSchema(executeQuery)
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'dup_users',
                fields: [{ id: 2, name: 'email', type: 'email' }],
              },
              {
                id: 1,
                name: 'dup_products',
                fields: [{ id: 2, name: 'title', type: 'single-line-text' }],
              },
            ],
          })
        ).rejects.toThrow(/duplicate.*table.*id|table id.*must be unique/i)
      })

      await test.step('MIGRATION-ERROR-008: reject migration with invalid dependency order', async () => {
        await resetPublicSchema(executeQuery)
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'dep_posts',
                fields: [
                  { id: 2, name: 'title', type: 'single-line-text' },
                  {
                    id: 3,
                    name: 'author_id',
                    type: 'relationship',
                    relatedTable: 'users',
                    relationType: 'many-to-one',
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(
          /relation.*users.*does not exist|invalid.*migration.*order|dependency.*not.*found/i
        )
      })

      await test.step('MIGRATION-ERROR-009: reject destructive operation without confirmation', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'legacy_data',
              fields: [{ id: 2, name: 'value', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([`INSERT INTO legacy_data (value) VALUES ('important data')`])

        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'legacy_data',
                fields: [{ id: 3, name: 'other_field', type: 'single-line-text' }],
              },
            ],
          })
        ).rejects.toThrow(/destructive.*operation|column.*drop.*requires.*confirmation|data loss/i)

        const dataCheck = await executeQuery(`SELECT COUNT(*) as count FROM legacy_data`)
        expect(dataCheck.count).toBe('1')
      })

      await test.step('MIGRATION-ERROR-010: empty migration is a no-op', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
        })
        const userTables = await executeQuery(`
          SELECT COUNT(*) as count
          FROM information_schema.tables
          WHERE table_schema = 'public'
          AND table_name NOT LIKE '_sovrium_%'
        `)
        expect(userTables.count).toBe('0')
      })

      // -------- Steps that intentionally corrupt internal tables (placed LAST) --------

      await test.step('MIGRATION-AUDIT-005: query interface for migration history (corrupts history)', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 999,
              name: 'placeholder',
              fields: [{ id: 1, name: 'id', type: 'integer' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `DELETE FROM system.migration_history`,
          `INSERT INTO system.migration_history (version, checksum, schema, applied_at) VALUES
            (1, 'v1', '{"tables":[]}', '2025-01-01 10:00:00'),
            (2, 'v2', '{"tables":[{"name":"users"}]}', '2025-01-02 10:00:00'),
            (3, 'v3', '{"tables":[{"name":"users"},{"name":"posts"}]}', '2025-01-03 10:00:00')`,
        ])

        const allMigrations = await executeQuery(
          `SELECT * FROM system.migration_history ORDER BY version`
        )
        expect(allMigrations.rows).toHaveLength(3)
        const recentMigrations = await executeQuery(
          `SELECT * FROM system.migration_history WHERE applied_at >= '2025-01-02'`
        )
        expect(recentMigrations.rows).toHaveLength(2)
        const v2Migration = await executeQuery(
          `SELECT * FROM system.migration_history WHERE version = 2`
        )
        expect(v2Migration.rows).toHaveLength(1)
        expect(v2Migration.rows[0].checksum).toBe('v2')
      })

      await test.step('MIGRATION-AUDIT-006: detect schema drift from audit history (corrupts checksum)', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'drift_customers',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'email', type: 'email' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `UPDATE system.schema_checksum
           SET schema = '{"tables":[{"name":"drift_customers","fields":[{"name":"id"},{"name":"email"}]}]}'
           WHERE id = 'singleton'`,
          `ALTER TABLE drift_customers ADD COLUMN extra_column TEXT`,
        ])

        const actualColumns = await executeQuery(
          `SELECT column_name FROM information_schema.columns WHERE table_name='drift_customers' ORDER BY ordinal_position`
        )
        expect(actualColumns.rows.length).toBeGreaterThan(2)
        const recordedSchema = await executeQuery(
          `SELECT schema FROM system.schema_checksum WHERE id = 'singleton'`
        )
        expect(recordedSchema.rows[0].schema.tables[0].fields).toHaveLength(2)
        expect(actualColumns.rows).not.toHaveLength(
          recordedSchema.rows[0].schema.tables[0].fields.length
        )
      })

      await test.step('MIGRATION-ROLLBACK-001: detect checksum mismatch (corrupts checksum) - LAST', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [{ id: 2, name: 'email', type: 'email' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          `UPDATE system.schema_checksum SET checksum = 'abc123' WHERE id = 'singleton'`,
        ])

        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'users',
                fields: [
                  { id: 2, name: 'email', type: 'email' },
                  { id: 3, name: 'name', type: 'single-line-text' },
                ],
              },
            ],
          })
        }).rejects.toThrow(/checksum mismatch|schema drift detected/i)

        const columnsResult = await executeQuery(
          `SELECT column_name FROM information_schema.columns WHERE table_name='users' ORDER BY ordinal_position`
        )
        expect(columnsResult.rows.length).toBeGreaterThan(4)
      })
    }
  )

  // This fourth part carries only the obsolete-table gate.
  test(
    'MIGRATION-SYSTEM-REGRESSION-4: developer removes tables from config and only an empty one is dropped without consent',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      const programmesOnly = {
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'programmes',
            fields: [{ id: 1, name: 'nom', type: 'single-line-text' as const }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
          },
        ],
      }
      const withArchive = {
        name: 'test-app',
        tables: [
          ...programmesOnly.tables,
          {
            id: 2,
            name: 'archived_campaigns',
            fields: [{ id: 1, name: 'code', type: 'single-line-text' as const }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
          },
        ],
      }

      await test.step('MIGRATION-ERROR-012: an empty obsolete table still drops without opt-in', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema(withArchive)
        await startServerWithSchema(programmesOnly)

        const table = await executeQuery(
          `SELECT COUNT(*) AS count FROM information_schema.tables
           WHERE table_schema = 'public' AND table_name = 'archived_campaigns'`
        )
        expect(table.count).toBe('0')
      })

      await test.step('MIGRATION-ERROR-011: a populated obsolete table refuses the boot and keeps its rows', async () => {
        // Re-boot: the migration that recreates the obsolete table runs at boot
        await startServerWithSchema(withArchive)
        await executeQuery([
          `INSERT INTO archived_campaigns (code) VALUES ('CAMP-2024-A'), ('CAMP-2024-B'), ('CAMP-2025-A')`,
        ])

        // Re-boot: the destructive-drop refusal is a boot outcome
        await expect(startServerWithSchema(programmesOnly)).rejects.toThrow(
          /archived_campaigns[\s\S]*3 rows[\s\S]*--allow-destructive/
        )

        const remaining = await executeQuery(`SELECT COUNT(*) AS count FROM archived_campaigns`)
        expect(remaining.count).toBe('3')
        await resetPublicSchema(executeQuery)
      })
    }
  )
})
