/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle as drizzlePg } from 'drizzle-orm/bun-sql/postgres'
import { drizzle as drizzleSqlite } from 'drizzle-orm/bun-sqlite'
import { integer as pgInteger, pgTable } from 'drizzle-orm/pg-core'
import { integer, sqliteTable } from 'drizzle-orm/sqlite-core'
import { emittedLimit, emittedOffset, paginate } from './pagination-bounds'

const rows = sqliteTable('rows', { id: integer('id').primaryKey() })
const pgRows = pgTable('rows', { id: pgInteger('id').primaryKey() })

const sqliteDb = () => {
  const client = new Database(':memory:')
  client.run('create table rows (id integer primary key)')
  client.run('insert into rows (id) values (1), (2), (3), (4)')
  return drizzleSqlite({ client })
}

describe('emittedLimit / emittedOffset', () => {
  test('keep what drizzle rc.5 emitted, drop what it dropped', () => {
    expect(emittedLimit(10)).toBe(10)
    expect(emittedLimit(0)).toBe(0)
    expect(emittedLimit(-1)).toBeUndefined()
    expect(emittedLimit(Number.NaN)).toBeUndefined()
    expect(emittedLimit(undefined)).toBeUndefined()
    expect(emittedOffset(5)).toBe(5)
    expect(emittedOffset(0)).toBeUndefined()
    expect(emittedOffset(Number.NaN)).toBeUndefined()
    expect(emittedOffset(undefined)).toBeUndefined()
  })
})

const ids = async (limit: number | undefined, offset: number | undefined) => {
  const db = sqliteDb()
  const query = db.select().from(rows).orderBy(rows.id).$dynamic()
  return (await paginate(query, limit, offset)).map((row) => row.id)
}

describe('paginate on SQLite', () => {
  test('a valid page is applied', async () => {
    expect(await ids(2, 1)).toEqual([2, 3])
  })

  test('a negative limit reads every row, as before drizzle rc.6', async () => {
    expect(await ids(-1, undefined)).toEqual([1, 2, 3, 4])
  })

  test('a NaN limit or offset is ignored instead of being bound', async () => {
    expect(await ids(Number.NaN, undefined)).toEqual([1, 2, 3, 4])
    expect(await ids(2, Number.NaN)).toEqual([1, 2])
  })
})

describe('paginate on PostgreSQL (SQL text only)', () => {
  const db = drizzlePg.mock()
  const sqlOf = (limit: number | undefined, offset: number | undefined) =>
    paginate(db.select().from(pgRows).$dynamic(), limit, offset).toSQL().sql

  test('emits no LIMIT for a negative or NaN limit, which PostgreSQL would reject', () => {
    expect(sqlOf(-1, undefined)).not.toContain('limit')
    expect(sqlOf(Number.NaN, undefined)).not.toContain('limit')
  })

  test('emits no OFFSET for 0 or NaN', () => {
    expect(sqlOf(10, 0)).not.toContain('offset')
    expect(sqlOf(10, Number.NaN)).not.toContain('offset')
    expect(sqlOf(10, 20)).toContain('offset')
  })
})
