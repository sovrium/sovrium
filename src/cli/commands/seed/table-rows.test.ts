/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { linkTablesTouching } from '@/application/use-cases/seed/reset-app-data'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { clearJunctions, deleteSeededRows } from './table-rows'
import type { SeedTableConfig } from '@/application/use-cases/seed/seed-config'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** Two products, their AI-field statuses and translation memory, and another table's. */
const seeded = (): SqliteDatabase => {
  const sqlite = new SqliteDatabase(':memory:')
  sqlite.run('CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT)')
  sqlite.run(
    'CREATE TABLE system_ai_compute_status (app_id TEXT, table_name TEXT, record_id TEXT, field_name TEXT, status TEXT)'
  )
  sqlite.run(
    'CREATE TABLE system_record_translations (table_name TEXT, record_id TEXT, field_name TEXT, language TEXT, source_hash TEXT, settings_hash TEXT, value_hash TEXT)'
  )
  sqlite.run(
    'CREATE TABLE system_activity_logs (id TEXT PRIMARY KEY, table_name TEXT, record_id TEXT, changes TEXT)'
  )
  sqlite.run('CREATE TABLE system_ai_tool_calls (id TEXT PRIMARY KEY, input TEXT, output TEXT)')
  sqlite.run(
    'CREATE TABLE system_ai_tool_call_records (call_id TEXT NOT NULL, table_name TEXT NOT NULL, record_id TEXT NOT NULL)'
  )
  sqlite.run(
    'CREATE TABLE system_sample_records (kind TEXT, table_name TEXT, record_id TEXT, email TEXT, organization_id TEXT, noted_at INTEGER)'
  )
  sqlite.run(`INSERT INTO system_sample_records VALUES
    ('record', 'products', '1', NULL, NULL, 0),
    ('record', 'orders', '1', NULL, NULL, 0),
    ('account', '', 'u1', 'nora@quillmoor.example', NULL, 0)`)
  sqlite.run("INSERT INTO products VALUES (1, 'Shirt'), (2, 'Apron')")
  sqlite.run(`INSERT INTO system_activity_logs VALUES
    ('a', 'products', '1', '{"before":{"name":"Tee"},"after":{"name":"Shirt"}}'),
    ('b', 'orders', '1', '{"before":{"name":"Tee"},"after":{"name":"Shirt"}}')`)
  sqlite.run(`INSERT INTO system_ai_compute_status VALUES
    ('atelier', 'products', '1', 'summary', 'refined'),
    ('atelier', 'products', '2', 'summary', 'refined'),
    ('atelier', 'orders', '1', 'summary', 'refined')`)
  sqlite.run(`INSERT INTO system_record_translations VALUES
    ('products', '1', 'name', 'fr', 's', 'p', 'v'),
    ('orders', '1', 'name', 'fr', 's', 'p', 'v')`)
  return sqlite
}

const tablesOf = (sqlite: SqliteDatabase, table: string): readonly string[] =>
  sqlite
    .query(`SELECT table_name FROM ${table} ORDER BY 1`)
    .all()
    .map((row) => (row as { readonly table_name: string }).table_name)

describe('deleteSeededRows', () => {
  test("removes the table's rows with their AI-field statuses, translation memory, activity values and sample notes, and nothing of another table", async () => {
    const sqlite = seeded()
    const client = makeSerializedSqliteClient(sqlite, { logQuery: () => undefined })
    await deleteSeededRows(
      { client: client as unknown as PortableDb, dialect: dialectOf('sqlite') },
      { appId: 'atelier', tableName: 'products' }
    )
    expect(sqlite.query('SELECT COUNT(*) AS n FROM products').get()).toEqual({ n: 0 })
    expect(tablesOf(sqlite, 'system_ai_compute_status')).toEqual(['orders'])
    expect(tablesOf(sqlite, 'system_record_translations')).toEqual(['orders'])
    expect(tablesOf(sqlite, 'system_sample_records')).toEqual(['', 'orders'])
    expect(
      sqlite.query('SELECT table_name, changes FROM system_activity_logs ORDER BY 1').all()
    ).toEqual([
      { table_name: 'orders', changes: '{"before":{"name":"Tee"},"after":{"name":"Shirt"}}' },
      { table_name: 'products', changes: '{}' },
    ])
  })
})

describe('clearJunctions', () => {
  test('tells of each junction once its rows are gone, and never of one that does not exist', async () => {
    const tables = [
      {
        name: 'products',
        fields: [
          {
            name: 'tags',
            type: 'relationship',
            relationType: 'many-to-many',
            relatedTable: 'tags',
          },
          {
            name: 'shops',
            type: 'relationship',
            relationType: 'many-to-many',
            relatedTable: 'shops',
          },
        ],
      },
    ] as unknown as readonly SeedTableConfig[]
    const [kept, missing] = linkTablesTouching('products', tables)
    const sqlite = new SqliteDatabase(':memory:')
    sqlite.run(`CREATE TABLE "${String(kept)}" (product_id INTEGER, tag_id INTEGER)`)
    sqlite.run(`INSERT INTO "${String(kept)}" VALUES (1, 1), (2, 1)`)
    const client = makeSerializedSqliteClient(sqlite, { logQuery: () => undefined })
    const told: { readonly junction: string; readonly rowsLeft: unknown }[] = []
    await clearJunctions(
      { client: client as unknown as PortableDb, dialect: dialectOf('sqlite') },
      'products',
      tables,
      async (junction) => {
        told.push({
          junction,
          rowsLeft: sqlite.query(`SELECT COUNT(*) AS n FROM "${junction}"`).get(),
        })
      }
    )
    expect(missing).toBeDefined()
    expect(told).toEqual([{ junction: String(kept), rowsLeft: { n: 0 } }])
  })
})
