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
import { copyExpression } from './column-copies'
import { buildTablePrimaryKeyTypesMap } from './column-generators'
import { emptyCopyRefusal, recreateTableWithDataEffect } from './migration-utils'
import { settledColumns } from './rebuild-columns'
import type { Table } from '@/domain/models/app/tables'

describe('copyExpression', () => {
  test('a required column with a default takes it where the old row held NULL', () => {
    expect(
      copyExpression('status', { columnDefault: "'pending'", dataType: 'TEXT', notNull: true })
    ).toBe("COALESCE(status, 'pending')")
  })

  test('a required column without a default copies its value as is (and is refused)', () => {
    expect(copyExpression('status', { columnDefault: null, dataType: 'TEXT', notNull: true })).toBe(
      'status'
    )
  })

  test('an optional column keeps its NULLs even when it has a default', () => {
    expect(
      copyExpression('status', { columnDefault: "'pending'", dataType: 'TEXT', notNull: false })
    ).toBe('status')
  })

  test('a sequence default is never a fill', () => {
    expect(
      copyExpression('id', {
        columnDefault: "nextval('orders_id_seq'::regclass)",
        dataType: 'integer',
        notNull: true,
      })
    ).toBe('id')
  })

  test('a column the catalog did not describe is copied as is', () => {
    expect(copyExpression('status', undefined)).toBe('status')
  })
})

describe('emptyCopyRefusal', () => {
  test('a rebuild that would copy no column of a populated table is refused', () => {
    expect(emptyCopyRefusal('Open Tasks', 'open_tasks', 3)).toBe(
      'Refusing to rebuild table Open Tasks: none of the columns of open_tasks carry over to the rebuilt table, so its 3 rows would be deleted. The rebuild stopped before the original table was dropped.'
    )
  })

  test('one row is counted in the singular', () => {
    expect(emptyCopyRefusal('notes', 'notes', 1)).toContain('its 1 row would be deleted')
  })

  test('an empty table has nothing to lose and rebuilds', () => {
    expect(emptyCopyRefusal('notes', 'notes', 0)).toBeUndefined()
  })
})

const columnsOf = (db: Database) =>
  new Map(
    (
      db.query("SELECT name, type FROM pragma_table_info('budgets')").all() as {
        name: string
        type: string
      }[]
    ).map((column) => [
      column.name,
      { dataType: column.type, isNullable: 'YES', columnDefault: null },
    ])
  )

const rebuild = (db: Database, table: Table) =>
  Effect.runPromise(
    recreateTableWithDataEffect({
      tx: sqliteTransactionLike(db),
      table,
      columns: settledColumns({
        live: columnsOf(db),
        removed: new Set(),
        translatableBefore: new Set(),
      }),
      tablePrimaryKeyTypes: buildTablePrimaryKeyTypesMap([table]),
    })
  )

const seeded = () => {
  const db = new Database(':memory:')
  db.run(`CREATE TABLE budgets (id INTEGER PRIMARY KEY, line TEXT, spent INTEGER,
    created_at TEXT, updated_at TEXT, _cell_colors TEXT)`)
  db.run(`INSERT INTO budgets (id, line, spent, _cell_colors)
    VALUES (1, 'Rent', 1200, '{"line":"#fde68a"}')`)
  return db
}

const colours = (db: Database) =>
  (db.query('SELECT _cell_colors AS c FROM budgets WHERE id = 1').get() as { c: string | null }).c

describe('recreateTableWithDataEffect — hand colours on SQLite', () => {
  test('carries the colours of a table that keeps them through a rebuild', async () => {
    const db = seeded()
    await rebuild(db, {
      id: 1,
      name: 'budgets',
      cellColors: true,
      fields: [
        { id: 1, name: 'line', type: 'single-line-text' },
        { id: 2, name: 'spent', type: 'long-text' },
      ],
    } as unknown as Table)
    expect(colours(db)).toBe('{"line":"#fde68a"}')
    db.close()
  })

  test('keeps the column, unread, on a table that stopped keeping them', async () => {
    const db = seeded()
    await rebuild(db, {
      id: 1,
      name: 'budgets',
      fields: [
        { id: 1, name: 'line', type: 'single-line-text' },
        { id: 2, name: 'spent', type: 'long-text' },
      ],
    } as unknown as Table)
    expect(colours(db)).toBe('{"line":"#fde68a"}')
    db.close()
  })
})
