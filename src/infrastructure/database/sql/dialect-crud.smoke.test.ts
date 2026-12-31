/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, test, expect, beforeAll, afterAll } from 'bun:test'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { buildTablePrimaryKeyTypesMap } from '../table-operations/column-generators'
import { generateCreateTableSQL } from '../table-operations/create-table-sql'
import { executeRawOn } from './dialect-execute'
import { columnExists, listTableColumns } from './dialect-introspection'
import { dialectSqlStrategyFor } from './dialect-sql-strategy'
import { bindJsonbOn } from './sql-utils'
import type { Table } from '@/domain/models/app/tables'

/**
 * End-to-end SQLite smoke test for the dialect-aware dynamic SQL layer.
 *
 * It proves that the dynamic records-CRUD path works on SQLite: it opens a
 * genuine in-memory `bun:sqlite` database, generates the `CREATE TABLE` DDL
 * through the dialect-aware generator, applies it, then drives a full create →
 * read → update → soft-delete → restore cycle of a record through the same
 * dialect-aware primitives the CRUD layer uses (`executeRawOn`, `columnExists`,
 * `listTableColumns`, the strategy's `nowExpr`, `bindJsonb`).
 *
 * With no `DATABASE_URL` set, `parseDatabaseDialectConfig()` resolves to the
 * SQLite dialect, so the DDL generator and every helper exercise their SQLite
 * branches.
 */

let priorDatabaseUrl: string | undefined

beforeAll(() => {
  priorDatabaseUrl = process.env.DATABASE_URL
  // Ensure the SQLite dialect: the resolver selects SQLite when DATABASE_URL is unset.
  delete process.env.DATABASE_URL
})

afterAll(() => {
  if (priorDatabaseUrl !== undefined) {
    process.env.DATABASE_URL = priorDatabaseUrl
  }
})

/**
 * A representative user-defined table: an auto id, the soft-delete timestamp,
 * a required text field, a numeric field, a boolean, and a JSON field — a
 * cross-section of the column types the records CRUD path handles.
 */
const tasksTable: Table = {
  name: 'tasks',
  fields: [
    { name: 'title', type: 'single-line-text', required: true },
    { name: 'priority', type: 'integer' },
    { name: 'done', type: 'checkbox' },
    { name: 'meta', type: 'json' },
  ],
} as unknown as Table

describe('dialect-aware dynamic SQL layer — SQLite CRUD smoke test', () => {
  test('generates SQLite DDL, then runs create/read/update/delete on a real database', async () => {
    // --- table creation via the DDL generator
    const ddl = generateCreateTableSQL(tasksTable, {
      dialect: 'sqlite',
      tablePrimaryKeyTypes: buildTablePrimaryKeyTypesMap([tasksTable]),
      hasAuthConfig: false,
    })

    // The generator must emit SQLite-shaped DDL, not PostgreSQL. Per ADR-016,
    // the default automatic-id column is `INTEGER PRIMARY KEY AUTOINCREMENT`
    // (matching Postgres SERIAL semantics), not a `TEXT` id drawn from
    // `randomblob`. The `SQLITE_UUID_DEFAULT` constant remains in use only for
    // explicit `primaryKeyType: 'uuid' | 'text'` opt-ins (see
    // column-generators.ts).
    expect(ddl).toContain('CREATE TABLE IF NOT EXISTS tasks')
    expect(ddl).toContain('INTEGER PRIMARY KEY AUTOINCREMENT') // ADR-016 default
    expect(ddl).not.toContain('gen_random_uuid()')
    expect(ddl).not.toContain('TIMESTAMPTZ')
    // SERIAL is the Postgres syntax; SQLite uses AUTOINCREMENT instead.
    expect(ddl).not.toContain('SERIAL')
    expect(ddl).not.toContain('JSONB')
    // The default automatic-id path draws no random TEXT id; that path is
    // reserved for `primaryKeyType: 'uuid' | 'text'` opt-ins.
    expect(ddl).not.toContain('randomblob')

    const client = new Database(':memory:')
    client.exec('PRAGMA foreign_keys = ON')
    const db = drizzle({ client })

    // Apply the generated DDL — proves the generator output is valid SQLite.
    db.run(sql.raw(ddl))

    // --- introspection -----------------------------------------------------
    const columns = await listTableColumns('sqlite', db, 'tasks')
    const columnNames = columns.map((c) => c.name)
    expect(columnNames).toContain('id')
    expect(columnNames).toContain('title')
    expect(columnNames).toContain('created_at')
    expect(columnNames).toContain('updated_at')
    expect(columnNames).toContain('deleted_at')
    expect(columnNames).toContain('meta')
    expect(await columnExists('sqlite', db, 'tasks', 'deleted_at')).toBe(true)
    expect(await columnExists('sqlite', db, 'tasks', 'nonexistent')).toBe(false)

    // --- CREATE ------------------------------------------------------------
    // Mirror the CRUD INSERT path: omit `id` (relies on the DB-side default),
    // bind a JSON value via bindJsonb, RETURNING * for the created row.
    const created = await executeRawOn(
      'sqlite',
      db,
      sql`INSERT INTO tasks (title, priority, done, meta)
          VALUES (${'Write smoke test'}, ${3}, ${1}, ${bindJsonbOn('sqlite', { tag: 'qa' })})
          RETURNING *`
    )
    expect(created).toHaveLength(1)
    const record = created[0]!
    expect(record.title).toBe('Write smoke test')
    expect(record.priority).toBe(3)
    // Per ADR-016, the SQLite default-id is `INTEGER PRIMARY KEY AUTOINCREMENT` —
    // the first INSERT produces id = 1 (monotonic, matching Postgres SERIAL).
    expect(record.id).toBe(1)
    expect(typeof record.id).toBe('number')
    // JSON field round-trips as text.
    expect(record.meta).toBe('{"tag":"qa"}')

    // Subsequent DML uses the integer id directly (SQLite duck-types `WHERE id = ?`
    // for both number and string parameters, but we pass through what the row
    // returned to model real consumer code).
    const recordId = record.id

    // --- READ --------------------------------------------------------------
    const read = await executeRawOn(
      'sqlite',
      db,
      sql`SELECT * FROM tasks WHERE id = ${recordId} AND deleted_at IS NULL LIMIT 1`
    )
    expect(read).toHaveLength(1)
    expect(read[0]!.title).toBe('Write smoke test')

    // --- UPDATE ------------------------------------------------------------
    const updated = await executeRawOn(
      'sqlite',
      db,
      sql`UPDATE tasks SET priority = ${9} WHERE id = ${recordId} RETURNING *`
    )
    expect(updated).toHaveLength(1)
    expect(updated[0]!.priority).toBe(9)

    // --- SOFT DELETE (deleted_at = CURRENT_TIMESTAMP via the strategy's nowExpr) ----------
    const softDeleted = await executeRawOn(
      'sqlite',
      db,
      sql`UPDATE tasks SET deleted_at = ${dialectSqlStrategyFor('sqlite').nowExpr()} WHERE id = ${recordId} AND deleted_at IS NULL RETURNING id`
    )
    expect(softDeleted).toHaveLength(1)

    // The STORED value must be strict ISO-8601, matching the `created_at` /
    // `updated_at` columns in the same table — those are written with
    // `SQLITE_ISO_NOW`, whose whole reason for existing is that SQLite's bare
    // `CURRENT_TIMESTAMP` yields `'YYYY-MM-DD HH:MM:SS'`: no `T`, no `Z`, no
    // milliseconds. Two consequences if `deleted_at` diverges: the records-API
    // response validator (`z.iso.datetime()`) rejects it the moment the column
    // is ever surfaced, and it sorts BEFORE its own `created_at` because
    // `' '` < `'T'` lexicographically.
    const stamps = await executeRawOn(
      'sqlite',
      db,
      sql`SELECT created_at, deleted_at FROM tasks WHERE id = ${recordId}`
    )
    expect(stamps).toHaveLength(1)
    const deletedAt = String(stamps[0]!.deleted_at)
    const createdAt = String(stamps[0]!.created_at)
    expect(deletedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    // Same format family as its sibling timestamps, so ordering is meaningful.
    expect(deletedAt >= createdAt).toBe(true)

    // The record is now filtered out by the soft-delete predicate.
    const afterSoftDelete = await executeRawOn(
      'sqlite',
      db,
      sql`SELECT * FROM tasks WHERE id = ${recordId} AND deleted_at IS NULL`
    )
    expect(afterSoftDelete).toHaveLength(0)

    // --- RESTORE -----------------------------------------------------------
    await executeRawOn('sqlite', db, sql`UPDATE tasks SET deleted_at = NULL WHERE id = ${recordId}`)
    const restored = await executeRawOn(
      'sqlite',
      db,
      sql`SELECT * FROM tasks WHERE id = ${recordId} AND deleted_at IS NULL`
    )
    expect(restored).toHaveLength(1)

    // --- HARD DELETE -------------------------------------------------------
    const hardDeleted = await executeRawOn(
      'sqlite',
      db,
      sql`DELETE FROM tasks WHERE id = ${recordId} RETURNING id`
    )
    expect(hardDeleted).toHaveLength(1)
    const afterHardDelete = await executeRawOn(
      'sqlite',
      db,
      sql`SELECT * FROM tasks WHERE id = ${recordId}`
    )
    expect(afterHardDelete).toHaveLength(0)

    client.close()
  })
})
