/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { sqliteTransactionLike } from '../sql/dialect-ddl'
import { readStoredColumns, storedColumnsClause, type StoredColumns } from './lookup-stored-columns'
import { generateLookupViewSQL } from './lookup-view-generators'
import { windowRelationSql } from './lookup-window-columns'
import type { Table } from '@/domain/models/app/tables'

const ROOMS = {
  id: 1,
  name: 'rooms',
  fields: [{ id: 1, name: 'rate', type: 'integer' }],
} as unknown as Table

/** Stays: the rate comes from the room, the cost from the days and that rate. */
const STAYS = {
  id: 2,
  name: 'stays',
  fields: [
    { id: 1, name: 'days', type: 'integer' },
    { id: 2, name: 'room', type: 'relationship', relatedTable: 'rooms' },
    { id: 3, name: 'rate', type: 'lookup', relationshipField: 'room', relatedField: 'rate' },
    { id: 4, name: 'cost', type: 'formula', formula: 'days * rate', resultType: 'integer' },
  ],
} as unknown as Table

const TABLES = [ROOMS, STAYS]

const columns = (...names: readonly string[]): StoredColumns => new Map([['stays_base', names]])
const ORDINARY = columns('id', 'days', 'room')

/** A stay of three days in a room at 35, over a table that holds a `rate` and a `cost` too. */
const doubled = () => {
  const db = new Database(':memory:')
  db.run('CREATE TABLE rooms (id INTEGER PRIMARY KEY, rate INTEGER, deleted_at TEXT)')
  db.run(`CREATE TABLE stays_base (id INTEGER PRIMARY KEY, days INTEGER, Rate INTEGER,
    room INTEGER, cost INTEGER GENERATED ALWAYS AS (days * 20) STORED, deleted_at TEXT)`)
  db.run('INSERT INTO rooms (id, rate) VALUES (1, 35)')
  db.run('INSERT INTO stays_base (id, days, Rate, room) VALUES (1, 3, 20, 1)')
  return db
}

const storedIn = (db: Database, dialect: 'sqlite' | 'postgres' = 'sqlite') =>
  readStoredColumns(sqliteTransactionLike(db), TABLES, dialect)

describe('storedColumnsClause', () => {
  test('is every column when none is named like a field worked out', () => {
    expect(storedColumnsClause(STAYS, ORDINARY)).toBe('base.*')
    expect(storedColumnsClause(STAYS, new Map())).toBe('base.*')
  })

  test('leaves out the ones named like a lookup or a formula over it, in any case', () => {
    expect(storedColumnsClause(STAYS, columns('id', 'Rate', 'days', 'cost', 'order'))).toBe(
      'base.id, base.days, base."order"'
    )
  })
})

describe('readStoredColumns', () => {
  test('reads the tables under a view, generated columns included, in one statement', async () => {
    const db = doubled()
    const tx = sqliteTransactionLike(db)
    const run: string[] = []
    const counted = {
      ...tx,
      unsafe: (sql: string, params?: readonly unknown[]) => {
        run.push(sql)
        return tx.unsafe(sql, params)
      },
    }
    expect([...(await readStoredColumns(counted, TABLES, 'sqlite'))]).toEqual([
      ['stays_base', ['id', 'days', 'Rate', 'room', 'cost', 'deleted_at']],
    ])
    expect(run).toHaveLength(1)
  })

  test('reads nothing on PostgreSQL, nor for an app with no view', async () => {
    const refusing = { dialect: 'sqlite' as const, unsafe: () => Promise.reject(new Error('read')) }
    expect((await readStoredColumns(refusing, TABLES, 'postgres')).size).toBe(0)
    expect((await readStoredColumns(refusing, [ROOMS], 'sqlite')).size).toBe(0)
  })
})

describe('the view over a table holding a column named like a field it works out', () => {
  test('gives each name once, with the value it works out', async () => {
    const db = doubled()
    db.run(generateLookupViewSQL(STAYS, TABLES, 'sqlite', await storedIn(db)))
    const stay = db.query('SELECT * FROM stays').get() as Record<string, unknown>
    expect(stay).toMatchObject({ id: 1, days: 3, room: 1, rate: 35, cost: 105 })
    const names = Object.keys(stay).map((name) => name.toLowerCase())
    expect(names.filter((name) => name.startsWith('rate') || name.startsWith('cost'))).toEqual([
      'rate',
      'cost',
    ])
    expect(db.query('SELECT Rate, cost FROM stays_base').get()).toEqual({ Rate: 20, cost: 60 })
  })

  test('is written as before for a table that holds none', () => {
    const before = generateLookupViewSQL(STAYS, TABLES, 'sqlite')
    expect(before).toContain('base.*')
    expect(generateLookupViewSQL(STAYS, TABLES, 'sqlite', ORDINARY)).toBe(before)
  })

  test('is answered alike by the relation a page of rows is read from', () => {
    const db = doubled()
    const relation = windowRelationSql(STAYS, TABLES, 'sqlite', ['rate']) ?? ''
    expect(db.query(`SELECT rate FROM ${relation} AS t`).get()).toEqual({ rate: 35 })
  })
})
