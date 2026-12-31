/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { describe, test, expect, beforeAll, afterAll } from 'bun:test'
import { Effect } from 'effect'
import { runMigrations } from '../drizzle/migrate'
import { initializeSchema } from './schema-initializer'
import type { App } from '@/domain/models/app'

/**
 * End-to-end SQLite smoke test for the **schema-initializer DDL executor**.
 *
 * `schema-initializer.ts` runs the dynamic `CREATE TABLE` DDL at server boot.
 * An executor that speaks bun:sql alone (`new SQL()`, `db.begin()`,
 * `tx.unsafe()`) cannot create a dynamic table on SQLite. This test is the
 * proof the executor works on both: it
 *
 *   1. opens a real temp-file SQLite database,
 *   2. applies the Drizzle SQLite migration set (creating the `system_*`
 *      migration-audit tables the executor records into),
 *   3. runs `initializeSchema()` against a small two-table app schema,
 *   4. asserts both dynamic tables — and their intrinsic columns — exist
 *      afterward (via `pragma_table_info`).
 *
 * With `DATABASE_URL=file:<temp file>`, `parseDatabaseDialectConfig()`
 * resolves to the SQLite dialect, so the executor, the DDL generator, and every
 * dialect helper exercise their SQLite branches against one shared file.
 */

let priorDatabaseUrl: string | undefined
let tempDir: string
let dbPath: string

beforeAll(() => {
  priorDatabaseUrl = process.env.DATABASE_URL
  // Force the SQLite dialect via a file: DATABASE_URL at a dedicated temp file.
  tempDir = mkdtempSync(join(tmpdir(), 'sovrium-schema-init-'))
  dbPath = join(tempDir, 'smoke.db')
  process.env.DATABASE_URL = `file:${dbPath}`
})

afterAll(() => {
  if (priorDatabaseUrl !== undefined) {
    process.env.DATABASE_URL = priorDatabaseUrl
  } else {
    delete process.env.DATABASE_URL
  }
  rmSync(tempDir, { recursive: true, force: true })
})

/**
 * A minimal two-table app schema: one record table with a representative
 * cross-section of column types, and a second table to prove multiple tables
 * are created in one boot.
 */
const app: App = {
  name: 'schema-init-smoke',
  tables: [
    {
      name: 'tasks',
      fields: [
        { name: 'title', type: 'single-line-text', required: true },
        { name: 'priority', type: 'integer' },
        { name: 'done', type: 'checkbox' },
      ],
    },
    {
      name: 'notes',
      fields: [{ name: 'body', type: 'long-text' }],
    },
  ],
} as unknown as App

/** Column names of a SQLite table via `pragma_table_info`. */
const columnNames = (db: Readonly<Database>, table: string): readonly string[] =>
  (db.query(`SELECT name FROM pragma_table_info('${table}')`).all() as { name: string }[]).map(
    (row) => row.name
  )

/** Whether `table` exists in `sqlite_master`. */
const tableExists = (db: Readonly<Database>, table: string): boolean =>
  (
    db
      .query(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`)
      .all(table) as unknown[]
  ).length > 0

describe('schema-initializer — SQLite dynamic-table DDL executor (Part A)', () => {
  test('creates dynamic tables on a fresh SQLite database at boot', async () => {
    // 1. Apply the Drizzle SQLite migration set — creates the system_* tables
    //    (migration_history / migration_log / schema_checksum) the executor
    //    records into. This mirrors `runDatabaseStartup`: migrations → schema.
    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path: dbPath }))

    // 2. Run the schema-initializer against the app schema.
    await Effect.runPromise(initializeSchema(app))

    // 3. Inspect the resulting database directly.
    const db = new Database(dbPath, { readonly: true })
    try {
      // Both dynamic tables exist.
      expect(tableExists(db, 'tasks')).toBe(true)
      expect(tableExists(db, 'notes')).toBe(true)

      // The `tasks` table carries its declared columns plus the intrinsic
      // id / created_at / updated_at / deleted_at columns.
      const taskColumns = columnNames(db, 'tasks')
      expect(taskColumns).toContain('id')
      expect(taskColumns).toContain('title')
      expect(taskColumns).toContain('priority')
      expect(taskColumns).toContain('done')
      expect(taskColumns).toContain('created_at')
      expect(taskColumns).toContain('updated_at')
      expect(taskColumns).toContain('deleted_at')

      // The `notes` table carries its declared column.
      expect(columnNames(db, 'notes')).toContain('body')

      // The executor recorded the migration into the system_* audit tables.
      const checksumRows = db
        .query(`SELECT checksum FROM system_schema_checksum WHERE id = 'singleton'`)
        .all() as { checksum: string }[]
      expect(checksumRows).toHaveLength(1)
      expect(checksumRows[0]!.checksum).toMatch(/^[0-9a-f]{64}$/)
    } finally {
      db.close()
    }
  })

  test('is idempotent — a second boot against the same database is a no-op', async () => {
    // Re-running with an unchanged schema must hit the checksum fast-path and
    // leave the dynamic tables intact.
    await Effect.runPromise(initializeSchema(app))

    const db = new Database(dbPath, { readonly: true })
    try {
      expect(tableExists(db, 'tasks')).toBe(true)
      expect(tableExists(db, 'notes')).toBe(true)
    } finally {
      db.close()
    }
  })

  /**
   * An app may declare the parent → child side of a one-to-many via
   * `reciprocalField` (pointing at the FK column on the child) rather than via
   * the `foreignKey` property. The rollup view has to join on that column: `…
   * WHERE <child>_for_<rollup>.<parent-rel-field-name> = base.id` would name a
   * column that doesn't exist on the child.
   *
   * Postgres rejects such DDL at `CREATE VIEW` time so boot fails loud. SQLite
   * **silently accepts** the view definition and only fails when the view is
   * queried at runtime. This test pins the contract on SQLite at unit-test
   * speed:
   *
   * 1. The rollup view must exist after boot (not silently dropped).
   *
   * 2. `SELECT * FROM <parent>` must succeed (the view's SELECT body must
   * reference a column that actually exists on the child).
   */
  test('rollup with reciprocalField — view exists and is queryable', async () => {
    // Use a fresh DB file so we don't collide with the smoke tests above
    //   (the prior describe-level beforeAll cleans up the temp dir).
    const localTempDir = mkdtempSync(join(tmpdir(), 'sovrium-rollup-recip-'))
    const localDbPath = join(localTempDir, 'rollup-reciprocal.db')
    const savedUrl = process.env.DATABASE_URL
    process.env.DATABASE_URL = `file:${localDbPath}`

    try {
      const rollupApp: App = {
        name: 'rollup-reciprocal-smoke',
        tables: [
          {
            name: 'demandes',
            fields: [
              { name: 'titre', type: 'single-line-text' },
              {
                name: 'temps',
                type: 'relationship',
                relatedTable: 'temps_entries',
                relationType: 'one-to-many',
                // The FK lives on the child as `demande`, NOT `temps`.
                reciprocalField: 'demande',
              },
              {
                name: 'sum_heures',
                type: 'rollup',
                relationshipField: 'temps',
                relatedField: 'heures',
                aggregation: 'sum',
              },
            ],
          },
          {
            name: 'temps_entries',
            fields: [
              { name: 'heures', type: 'decimal' },
              {
                name: 'demande',
                type: 'relationship',
                relatedTable: 'demandes',
                relationType: 'many-to-one',
              },
            ],
          },
        ],
      } as unknown as App

      await Effect.runPromise(runMigrations({ dialect: 'sqlite', path: localDbPath }))
      await Effect.runPromise(initializeSchema(rollupApp))

      const db = new Database(localDbPath, { readonly: true })
      try {
        // 1. The `demandes` rollup view exists in sqlite_master.
        const viewRows = db
          .query(`SELECT name FROM sqlite_master WHERE type = 'view' AND name = 'demandes'`)
          .all() as { name: string }[]
        expect(viewRows).toHaveLength(1)

        // 2. The view is queryable — its body must reference a real column on
        // the child.
        const rows = db.query(`SELECT * FROM demandes`).all() as unknown[]
        expect(Array.isArray(rows)).toBe(true)
      } finally {
        db.close()
      }
    } finally {
      if (savedUrl !== undefined) {
        process.env.DATABASE_URL = savedUrl
      } else {
        delete process.env.DATABASE_URL
      }
      rmSync(localTempDir, { recursive: true, force: true })
    }
  })

  /**
   * ADR-016 contract: SQLite dynamic-table default `id` is INTEGER.
   *
   * The default is `INTEGER PRIMARY KEY AUTOINCREMENT` (inline) so that:
   *   1. The id column type matches the schema-wide `relationship: 'INTEGER'`
   *      assumption, and
   *   2. An `INSERT INTO <table> (col) VALUES (?)` omitting `id` produces the
   *      same monotonic integer sequence Postgres SERIAL produces.
   *
   * Schema-author opt-ins (`primaryKeyType: 'uuid' | 'text'`) remain TEXT
   * and are exercised in separate tests.
   */
  test('ADR-016: default-id SQLite dynamic-table id column is INTEGER PRIMARY KEY', async () => {
    const localTempDir = mkdtempSync(join(tmpdir(), 'sovrium-id-shape-'))
    const localDbPath = join(localTempDir, 'id-shape.db')
    const savedUrl = process.env.DATABASE_URL
    process.env.DATABASE_URL = `file:${localDbPath}`

    try {
      const idShapeApp: App = {
        name: 'id-shape-smoke',
        tables: [
          {
            name: 'tasks',
            fields: [{ name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      } as unknown as App

      await Effect.runPromise(runMigrations({ dialect: 'sqlite', path: localDbPath }))
      await Effect.runPromise(initializeSchema(idShapeApp))

      // Open writable so we can verify the INSERT autoincrement behavior.
      const db = new Database(localDbPath)
      try {
        // 1. The `id` column reports type INTEGER and is the primary key
        //    (pragma_table_info exposes `type` and `pk`).
        const idCol = db
          .query(`SELECT type, pk FROM pragma_table_info('tasks') WHERE name = 'id'`)
          .all() as { type: string; pk: number }[]
        expect(idCol).toHaveLength(1)
        expect(idCol[0]!.type.toUpperCase()).toBe('INTEGER')
        expect(idCol[0]!.pk).toBe(1)

        // 2. The dynamic-table DDL must NOT emit a separate `PRIMARY KEY (id)`
        //    table-level constraint when the inline form is used — the SQLite
        //    AUTOINCREMENT contract requires the PK to be inline.
        //    sqlite_master.sql is the canonical CREATE TABLE text.
        const createSql = db
          .query(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tasks'`)
          .all() as { sql: string }[]
        expect(createSql).toHaveLength(1)
        const ddl = createSql[0]!.sql.toUpperCase()
        // Inline form is present:
        expect(ddl).toContain('INTEGER PRIMARY KEY AUTOINCREMENT')
        // Separate table-level constraint is absent:
        expect(ddl).not.toMatch(/PRIMARY\s+KEY\s*\(\s*ID\s*\)/)

        // 3. An INSERT omitting `id` produces monotonic integer ids 1, 2, 3 —
        //    matching Postgres SERIAL semantics that the @regression suite
        //    encodes as `WHERE id = 1`, `WHERE id = 2`.
        db.run(`INSERT INTO tasks (title) VALUES ('first')`)
        db.run(`INSERT INTO tasks (title) VALUES ('second')`)
        const rows = db.query(`SELECT id, title FROM tasks ORDER BY id`).all() as {
          id: number | string
          title: string
        }[]
        expect(rows).toHaveLength(2)
        expect(rows[0]!.id).toBe(1)
        expect(rows[1]!.id).toBe(2)
        expect(typeof rows[0]!.id).toBe('number')
      } finally {
        db.close()
      }
    } finally {
      if (savedUrl !== undefined) {
        process.env.DATABASE_URL = savedUrl
      } else {
        delete process.env.DATABASE_URL
      }
      rmSync(localTempDir, { recursive: true, force: true })
    }
  })
})

/**
 * Schema evolution against a PRE-EXISTING SQLite database whose table carries a
 * `single-select` field.
 *
 * When a table already exists and the app-config checksum differs, the
 * schema-initializer runs the existing-table migration path
 * (`migrateExistingTableEffect`), which re-syncs the select field's CHECK
 * through `syncCheckConstraints`. On SQLite that must emit no `ALTER TABLE …
 * ADD CONSTRAINT`: SQLite's `ALTER TABLE` grammar has only RENAME / ADD COLUMN
 * / RENAME COLUMN / DROP COLUMN, and the boot would abort with a
 * `SchemaInitializationError`.
 *
 * 1. Boot #1 creates `tasks` with a `single-select` field — CREATE TABLE
 * carries the CHECK inline (SQLite accepts inline CHECK), checksum stored.
 *
 * 2. Boot #2 adds an unrelated column to the SAME table. The changed config
 * bypasses the checksum fast-path → full migration → the EXISTING `tasks` table
 * → `migrateExistingTableEffect` → `syncCheckConstraints`.
 *
 * BEHAVIORAL assertion (not a DDL-string match): boot #2 must resolve without a
 * `SchemaInitializationError`, and the evolved column must be present afterward
 * (proving the migration genuinely applied rather than being swallowed).
 *
 * The Postgres side of the same contract lives in
 * `schema-initializer.schema-evolution.pg.test.ts` (gated).
 */
describe('schema-initializer — CHECK-constraint re-sync on an EXISTING SQLite table', () => {
  /** App v1: a `tasks` table with a single-select field (creates the CHECK). */
  const appV1: App = {
    name: 'constraint-evolution-smoke',
    tables: [
      {
        name: 'tasks',
        fields: [
          { name: 'title', type: 'single-line-text', required: true },
          { name: 'status', type: 'single-select', options: ['todo', 'doing'] },
        ],
      },
    ],
  } as unknown as App

  /**
   * App v2: SAME table + one added column. The extra column changes the config
   * checksum (so the migration is NOT skipped) and forces the existing-table
   * ALTER path, which then re-syncs the unchanged select-field CHECK.
   */
  const appV2: App = {
    name: 'constraint-evolution-smoke',
    tables: [
      {
        name: 'tasks',
        fields: [
          { name: 'title', type: 'single-line-text', required: true },
          { name: 'status', type: 'single-select', options: ['todo', 'doing'] },
          { name: 'notes', type: 'long-text' },
        ],
      },
    ],
  } as unknown as App

  test('booting against an existing DB with a select-field CHECK does not crash on re-init', async () => {
    const localTempDir = mkdtempSync(join(tmpdir(), 'sovrium-constraint-evo-'))
    const localDbPath = join(localTempDir, 'constraint-evolution.db')
    const savedUrl = process.env.DATABASE_URL
    process.env.DATABASE_URL = `file:${localDbPath}`

    try {
      // Boot #1: create the table + inline single-select CHECK, store checksum.
      await Effect.runPromise(runMigrations({ dialect: 'sqlite', path: localDbPath }))
      await Effect.runPromise(initializeSchema(appV1))

      // Sanity: the table and its select column exist after the first boot.
      const afterV1 = new Database(localDbPath, { readonly: true })
      try {
        expect(tableExists(afterV1, 'tasks')).toBe(true)
        expect(columnNames(afterV1, 'tasks')).toContain('status')
        expect(columnNames(afterV1, 'tasks')).not.toContain('notes')
      } finally {
        afterV1.close()
      }

      // Boot #2 against the SAME (now pre-existing) database. Assert the
      // OUTCOME: schema init must succeed (resolve), not reject with a
      // SchemaInitializationError.
      await expect(Effect.runPromise(initializeSchema(appV2))).resolves.toBeUndefined()

      // And the evolution genuinely applied (the added column is present),
      // proving the boot didn't merely swallow the error.
      const afterV2 = new Database(localDbPath, { readonly: true })
      try {
        expect(tableExists(afterV2, 'tasks')).toBe(true)
        expect(columnNames(afterV2, 'tasks')).toContain('notes')
        expect(columnNames(afterV2, 'tasks')).toContain('status')
      } finally {
        afterV2.close()
      }
    } finally {
      if (savedUrl !== undefined) {
        process.env.DATABASE_URL = savedUrl
      } else {
        delete process.env.DATABASE_URL
      }
      rmSync(localTempDir, { recursive: true, force: true })
    }
  })

  /**
   * The checksum fast path probes the config's first table by name. When that
   * table is view-backed, the name holds a VIEW: asking `sqlite_master` for a
   * TABLE only would send every boot of such an app down the full migration. A
   * boot with an unchanged config must record no new migration.
   */
  test('an unchanged boot whose first table is view-backed takes the fast path', async () => {
    const localTempDir = mkdtempSync(join(tmpdir(), 'sovrium-first-view-'))
    const localDbPath = join(localTempDir, 'first-view.db')
    const savedUrl = process.env.DATABASE_URL
    process.env.DATABASE_URL = `file:${localDbPath}`
    const viewFirstApp = {
      name: 'first-view-smoke',
      tables: [
        {
          id: 1,
          name: 'projects',
          fields: [
            { id: 1, name: 'title', type: 'single-line-text' },
            {
              id: 2,
              name: 'lead',
              type: 'relationship',
              relatedTable: 'people',
              relationType: 'many-to-one',
            },
            {
              id: 3,
              name: 'lead_name',
              type: 'lookup',
              relationshipField: 'lead',
              relatedField: 'name',
            },
          ],
        },
        { id: 2, name: 'people', fields: [{ id: 1, name: 'name', type: 'single-line-text' }] },
      ],
    } as unknown as App
    const migrationsRecorded = (): number => {
      const db = new Database(localDbPath, { readonly: true })
      try {
        return (
          db.query('SELECT COUNT(*) AS n FROM system_migration_history').get() as { n: number }
        ).n
      } finally {
        db.close()
      }
    }
    try {
      await Effect.runPromise(runMigrations({ dialect: 'sqlite', path: localDbPath }))
      await Effect.runPromise(initializeSchema(viewFirstApp))
      const afterFirstBoot = migrationsRecorded()
      expect(afterFirstBoot).toBeGreaterThan(0)

      await Effect.runPromise(initializeSchema(viewFirstApp))
      expect(migrationsRecorded()).toBe(afterFirstBoot)
    } finally {
      if (savedUrl !== undefined) process.env.DATABASE_URL = savedUrl
      else delete process.env.DATABASE_URL
      rmSync(localTempDir, { recursive: true, force: true })
    }
  })

  test('accepts an appointment question reading a calendar whose variable is unset', async () => {
    // Only a serving boot judges a calendar's address; the schema step needs no variable set.
    const withCalendar = {
      ...app,
      env: [{ key: 'SMOKE_HOST_CALENDAR', required: false }],
      forms: [
        {
          name: 'consultation',
          submitTo: { table: 'tasks' },
          fields: [
            {
              kind: 'appointment',
              name: 'slot',
              busyTimes: { sources: [{ name: 'work', url: '$env.SMOKE_HOST_CALENDAR' }] },
            },
          ],
        },
      ],
    } as unknown as App
    delete process.env['SMOKE_HOST_CALENDAR']
    const exit = await Effect.runPromiseExit(initializeSchema(withCalendar))
    expect(exit._tag).toBe('Success')
  })
})
