/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { NO_ENCRYPTED_COLUMNS } from '@/domain/models/app/tables/write-only-field-service'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { insertBatchRows } from './batch-insert'
import type { PortableTx } from '@/infrastructure/database/drizzle/db'

/**
 * The statement contract of a batch insert, on a real SQLite database: one
 * multi-row INSERT and one read of the rows it wrote, however many rows, on a
 * plain table (whose formula an `AFTER` trigger writes) and on a view-backed
 * table (whose `INSTEAD OF` trigger returns no id) — the rows answered in the
 * order given, with their computed values.
 */

const SCHEMA = [
  // A plain table: an AFTER trigger computes `doubled`, as a formula is on SQLite.
  `CREATE TABLE notes (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, qty INTEGER, doubled INTEGER, deleted_at TEXT)`,
  `CREATE TRIGGER notes_doubled AFTER INSERT ON notes BEGIN UPDATE notes SET doubled = NEW.qty * 2 WHERE id = NEW.id; END`,
  // A view-backed table: a lookup read through the view, written through its trigger.
  `CREATE TABLE customers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT)`,
  `CREATE TABLE lines_base (id INTEGER PRIMARY KEY AUTOINCREMENT, item TEXT NOT NULL UNIQUE, customer INTEGER, deleted_at TEXT)`,
  `CREATE VIEW lines AS SELECT b.id, b.item, b.customer, b.deleted_at, (SELECT c.name FROM customers c WHERE c.id = b.customer) AS customer_name FROM lines_base b`,
  `CREATE TRIGGER lines_insert INSTEAD OF INSERT ON lines BEGIN INSERT INTO lines_base (id, item, customer) VALUES (NEW.id, NEW.item, NEW.customer); END`,
  `INSERT INTO customers (name) VALUES ('Harbour Chandlery'), ('Lena Varga')`,
  // A table a trigger adds rows to while a row is inserted into it.
  `CREATE TABLE tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL)`,
  `CREATE TRIGGER tasks_follow_up AFTER INSERT ON tasks WHEN NEW.title LIKE 'order %' BEGIN INSERT INTO tasks (title) VALUES ('follow up ' || NEW.title); END`,
  // A view-backed table whose view, unlike the engine's, does not show every stored row.
  `CREATE TABLE parcels_base (id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT NOT NULL, held INTEGER)`,
  `CREATE VIEW parcels AS SELECT id, label, held FROM parcels_base WHERE held IS NULL`,
  `CREATE TRIGGER parcels_insert INSTEAD OF INSERT ON parcels BEGIN INSERT INTO parcels_base (id, label, held) VALUES (NEW.id, NEW.label, NEW.held); END`,
]

const openDatabase = () => {
  const client = new Database(':memory:')
  SCHEMA.forEach((statement) => client.run(statement))
  const statements: string[] = []
  const db = drizzle({
    client,
    logger: { logQuery: (query) => void statements.push(query) },
  })
  const on = { tx: db as unknown as PortableTx, dialect: beyondOrganizations(dialectOf('sqlite')) }
  return { on, statements }
}

const encoding = { arrayColumnTypes: {}, encrypted: NO_ENCRYPTED_COLUMNS }

describe('insertBatchRows on SQLite', () => {
  test('a plain table: 100 rows in one INSERT and one read, in order, with their computed values', async () => {
    const { on, statements } = openDatabase()
    // A row seeded first, so the batch's rows are not the table's only ones.
    await insertBatchRows(on, 'notes', [{ title: 'seed', qty: 0 }], encoding)
    statements.splice(0)

    const rows = Array.from({ length: 100 }, (_, i) => ({ title: `note ${i}`, qty: i }))
    const written = await insertBatchRows(on, 'notes', rows, encoding)

    expect(statements).toHaveLength(2)
    expect(written.map((row) => row?.['title'])).toEqual(rows.map((row) => row.title))
    expect(written.map((row) => row?.['doubled'])).toEqual(rows.map((row) => row.qty * 2))
  })

  test('a view-backed table: the rows come back with their ids and lookups, in order', async () => {
    const { on, statements } = openDatabase()
    await insertBatchRows(on, 'lines', [{ item: 'seed', customer: 1 }], encoding)
    statements.splice(0)

    const rows = Array.from({ length: 100 }, (_, i) => ({
      item: `lantern ${i}`,
      customer: i < 50 ? 1 : 2,
    }))
    const written = await insertBatchRows(on, 'lines', rows, encoding)

    expect(statements).toHaveLength(2)
    expect(written.map((row) => row?.['item'])).toEqual(rows.map((row) => row.item))
    expect(written[0]?.['customer_name']).toBe('Harbour Chandlery')
    expect(written[99]?.['customer_name']).toBe('Lena Varga')
    expect(written.every((row) => typeof row?.['id'] === 'number')).toBe(true)
    expect(new Set(written.map((row) => row?.['id'])).size).toBe(100)
  })

  test('rows writing different columns keep their defaults and the batch order', async () => {
    const { on } = openDatabase()
    const written = await insertBatchRows(
      on,
      'notes',
      [{ title: 'a', qty: 1 }, { title: 'b' }, { title: 'c', qty: 3 }],
      encoding
    )
    expect(written.map((row) => [row?.['title'], row?.['qty']])).toEqual([
      ['a', 1],
      ['b', null],
      ['c', 3],
    ])
  })

  test('rows a trigger adds to the same table are never answered in place of the batch rows', async () => {
    const { on, statements } = openDatabase()
    const rows = [{ title: 'order 1' }, { title: 'note' }, { title: 'order 2' }]
    const written = await insertBatchRows(on, 'tasks', rows, encoding)
    expect(statements).toHaveLength(2)
    expect(written.map((row) => row?.['title'])).toEqual(['order 1', 'note', 'order 2'])
  })

  test('a stored row the view does not show leaves its own position empty', async () => {
    const { on } = openDatabase()
    const rows = [
      { label: 'a', held: null },
      { label: 'b', held: 1 },
      { label: 'c', held: null },
    ]
    const written = await insertBatchRows(on, 'parcels', rows, encoding)
    expect(written.map((row) => row?.['label'])).toEqual(['a', undefined, 'c'])
  })

  test('a row that cannot be written fails the whole statement', async () => {
    const { on } = openDatabase()
    const rows = [{ item: 'twin' }, { item: 'other' }, { item: 'twin' }]
    await expect(insertBatchRows(on, 'lines', rows, encoding)).rejects.toThrow()
  })
})
