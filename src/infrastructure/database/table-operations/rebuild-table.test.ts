/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { sqliteTransactionLike } from '../sql/dialect-ddl'
import { buildTablePrimaryKeyTypesMap } from './column-generators'
import { rebuildTable } from './rebuild-table'
import type { Table } from '@/domain/models/app/tables'

const table = (fields: readonly object[], extra: object = {}): Table =>
  ({ id: 1, name: 'invoices', fields, ...extra }) as unknown as Table

const expenses = { id: 1, name: 'expenses', type: 'integer' }
const note = { id: 2, name: 'note', type: 'single-line-text' }
const doubled = (id: number, name: string) => ({
  ...{ id, name, type: 'formula' },
  ...{ formula: 'expenses * 2', resultType: 'number' },
})

const before = table([expenses, note])

const seeded = (value: string | null = 'kept') => {
  const db = new Database(':memory:')
  db.run(`CREATE TABLE invoices (id INTEGER PRIMARY KEY, expenses INTEGER, note TEXT,
    created_at TEXT, updated_at TEXT, deleted_at TEXT)`)
  db.query('INSERT INTO invoices (id, expenses, note) VALUES (1, 40, ?)').run(value)
  return db
}

const liveColumns = (db: Database) =>
  new Map(
    (
      db.query("SELECT name, type FROM pragma_table_info('invoices')").all() as {
        name: string
        type: string
      }[]
    ).map(({ name, type }) => [name, { dataType: type, isNullable: 'YES', columnDefault: null }])
  )

const paramsOf = (db: Database, edited: Table, previous: Table) => ({
  tx: sqliteTransactionLike(db),
  table: edited,
  existingColumns: liveColumns(db),
  previousSchema: { tables: [previous] },
  inputs: { tablePrimaryKeyTypes: buildTablePrimaryKeyTypesMap([edited]) },
})

const rebuild = (db: Database, edited: Table, previous: Table = before) =>
  Effect.runPromise(rebuildTable(paramsOf(db, edited, previous)))

const row = (db: Database) => db.query('SELECT * FROM invoices').get() as Record<string, unknown>

/** The rebuild refuses with `message`, and leaves the table exactly as it was. */
const expectRefused = async (db: Database, edited: Table, message: string, previous?: Table) => {
  const untouched = { schema: db.query('SELECT sql FROM sqlite_master').all(), row: row(db) }
  await expect(rebuild(db, edited, previous)).rejects.toThrow(message)
  expect({ schema: db.query('SELECT sql FROM sqlite_master').all(), row: row(db) }).toEqual(
    untouched
  )
  db.close()
}

describe('rebuildTable', () => {
  test('a renamed field keeps its value', async () => {
    const db = seeded()
    await rebuild(db, table([expenses, { ...note, name: 'remark' }]))
    expect(row(db)).toMatchObject({ expenses: 40, remark: 'kept' })
    expect(Object.keys(row(db))).not.toContain('note')
    db.close()
  })

  test('a rebuild that finds the rename already done copies the value', async () => {
    const db = seeded()
    db.run('ALTER TABLE invoices RENAME COLUMN note TO remark')
    await rebuild(db, table([expenses, { ...note, name: 'remark' }]))
    expect(row(db)).toMatchObject({ remark: 'kept' })
    db.close()
  })

  test('a removed field with a value is refused, and goes with allowDestructive', async () => {
    const edited = table([expenses])
    await expectRefused(seeded(), edited, 'Dropping column(s) [note]')
    const db = seeded()
    await rebuild(db, { ...edited, allowDestructive: true } as Table)
    expect(Object.keys(row(db))).not.toContain('note')
    db.close()
  })

  test('a removed field no record fills goes without asking', async () => {
    const db = seeded(null)
    await rebuild(db, table([expenses]))
    expect(Object.keys(row(db))).not.toContain('note')
    db.close()
  })

  test('two fields exchanging names are refused', async () => {
    await expectRefused(
      seeded(),
      table([
        { ...expenses, name: 'note' },
        { ...note, name: 'expenses' },
      ]),
      'Ambiguous field rename'
    )
  })

  test.each([
    ['of the same name', 'note'],
    ['of another name, under the same id', 'remark'],
  ])('a stored field replaced by a formula %s is a removal', async (_case, name) => {
    const edited = table([expenses, doubled(2, name)])
    await expectRefused(seeded(), edited, '`note` is now worked out')
    const db = seeded()
    await rebuild(db, { ...edited, allowDestructive: true } as Table)
    expect(Number(row(db)[name])).toBe(80)
    db.close()
  })

  test('a renamed field whose type changes too converts, or names the row it cannot', async () => {
    const edited = table([expenses, { id: 2, name: 'remark', type: 'integer' }])
    await expectRefused(seeded('abc'), edited, '`invoices.note`')
    const db = seeded('12')
    await rebuild(db, edited)
    expect(row(db)).toMatchObject({ remark: 12 })
    db.close()
  })
})
