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
import { getExistingColumns } from '../sql/sql-execution'
import { findEmptyColumnDrops } from './empty-column-drops'
import { generateAlterTableStatements } from './migration-statements'
import type { Table } from '@/domain/models/app/tables'

/** The bookings table as the config now declares it: `engineer` and `room` removed. */
const bookings = (allowDestructive?: boolean): Table =>
  ({
    id: 1,
    name: 'bookings',
    fields: [{ id: 1, name: 'client', type: 'single-line-text' }],
    ...(allowDestructive === undefined ? {} : { allowDestructive }),
  }) as unknown as Table

/** A database holding a booking whose room is filled and whose engineer is not. */
const open = () => {
  const db = new Database(':memory:')
  db.exec(
    'CREATE TABLE bookings (id INTEGER PRIMARY KEY, client TEXT, room TEXT, engineer TEXT, deleted_at TEXT)'
  )
  db.exec(`INSERT INTO bookings (client, room) VALUES ('Ada', 'Studio A')`)
  return sqliteTransactionLike(db)
}

const plan = async (table: Table) => {
  const tx = open()
  const existingColumns = await Effect.runPromise(getExistingColumns(tx, 'bookings'))
  const emptyColumns = await Effect.runPromise(
    findEmptyColumnDrops({ tx, table, existingColumns, source: 'bookings' })
  )
  return { existingColumns, emptyColumns }
}

/** Orders whose `labour` was once a formula SQLite works out itself, and is now `field`. */
const ordersPlan = async (
  field: object,
  previous: readonly object[],
  workedOut?: ReadonlySet<string>
) => {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE orders (id INTEGER PRIMARY KEY, days INTEGER,
    labour INTEGER GENERATED ALWAYS AS (days * 20) STORED, deleted_at TEXT)`)
  db.exec('INSERT INTO orders (days) VALUES (3)')
  const tx = sqliteTransactionLike(db)
  const days = { id: 1, name: 'days', type: 'integer' }
  const table = { id: 1, name: 'orders', fields: [days, field] } as unknown as Table
  const existingColumns = await Effect.runPromise(getExistingColumns(tx, 'orders'))
  const empty = await Effect.runPromise(
    findEmptyColumnDrops({
      ...{ tx, table, existingColumns, source: 'orders', rebuilds: true, workedOut },
      previousSchema: { tables: [{ ...table, fields: [days, ...previous] }] },
    })
  )
  return [...empty]
}

const LOOKUP = {
  ...{ id: 2, name: 'labour', type: 'lookup' },
  ...{ relationshipField: 'days', relatedField: 'rate' },
}
const FORMULA = {
  ...{ id: 2, name: 'labour', type: 'formula' },
  ...{ formula: 'days * 20', resultType: 'integer' },
}

describe('a column SQLite works out by itself', () => {
  test('holds nothing to ask about when a formula takes the place of that field', async () => {
    expect(await ordersPlan(FORMULA, [LOOKUP])).toEqual(['labour'])
  })

  test('holds nothing to ask about when it is left behind by a field the view works out', async () => {
    expect(await ordersPlan(LOOKUP, [LOOKUP])).toEqual(['labour'])
  })

  test('is asked about when a stored field takes its place, unless it was found worked out', async () => {
    const labour = { id: 2, name: 'labour', type: 'integer' }
    expect(await ordersPlan(labour, [FORMULA])).toEqual([])
    expect(await ordersPlan(labour, [FORMULA], new Set(['labour']))).toEqual(['labour'])
  })
})

describe('findEmptyColumnDrops', () => {
  test('names a dropped column no record fills, never one a record fills', async () => {
    const { emptyColumns } = await plan(bookings())
    expect([...emptyColumns]).toEqual(['engineer'])
  })

  test('reads nothing for a table that allows destructive changes', async () => {
    const { emptyColumns } = await plan(bookings(true))
    expect(emptyColumns.size).toBe(0)
  })

  test('lets the migration drop the empty column and still refuse the filled one', async () => {
    const table = bookings()
    const { existingColumns, emptyColumns } = await plan(table)
    const generate = (empty: ReadonlySet<string>) =>
      generateAlterTableStatements({
        dialect: 'sqlite',
        table,
        existingColumns,
        tablePrimaryKeyTypes: new Map(),
        emptyColumns: empty,
      })
    expect(() => generate(emptyColumns)).toThrow(/Dropping column\(s\) \[room\]/)
    expect(() => generate(new Set(['engineer', 'room']))).not.toThrow()
  })

  test('an "added on" detail that only repeats each record\'s own date holds nothing', async () => {
    const db = new Database(':memory:')
    db.exec(
      `CREATE TABLE bookings (id INTEGER PRIMARY KEY, client TEXT, created_at TEXT, added_on TEXT, seen_on TEXT)`
    )
    db.exec(
      `INSERT INTO bookings (client, created_at, added_on, seen_on) VALUES ('Ada', '2026-01-02', '2026-01-02', '2026-03-04')`
    )
    const tx = sqliteTransactionLike(db)
    const existingColumns = await Effect.runPromise(getExistingColumns(tx, 'bookings'))
    const previousSchema = {
      tables: [
        {
          name: 'bookings',
          fields: [
            { id: 1, name: 'client', type: 'single-line-text' },
            { id: 2, name: 'added_on', type: 'created-at' },
            { id: 3, name: 'seen_on', type: 'created-at' },
          ],
        },
      ],
    }
    const empty = await Effect.runPromise(
      findEmptyColumnDrops({
        tx,
        table: bookings(),
        existingColumns,
        previousSchema,
        source: 'bookings',
      })
    )
    expect([...empty]).toEqual(['added_on'])
  })
})
