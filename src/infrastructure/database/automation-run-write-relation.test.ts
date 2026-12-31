/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { PgDialect } from 'drizzle-orm/pg-core'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { isRestorableColumn, keyEqualsSql, restoredValueSql } from './automation-run-write-relation'
import type { SQL } from 'drizzle-orm'

const compile = (fragment: Readonly<SQL>) => new PgDialect().sqlToQuery(fragment as SQL)

const postgres = dialectOf('postgres')
const sqlite = dialectOf('sqlite')

describe('restoredValueSql on PostgreSQL', () => {
  test('a JSON column takes its object as JSON, never a quoted string', () => {
    const { sql, params } = compile(
      restoredValueSql(postgres, { type: 'jsonb', generated: false }, { size: 'L' })
    )
    expect(sql).toBe('$1::text::jsonb')
    expect(params).toEqual(['{"size":"L"}'])
  })

  test('a JSON column holding a text keeps it a JSON text', () => {
    const { params } = compile(
      restoredValueSql(postgres, { type: 'jsonb', generated: false }, 'plain')
    )
    expect(params).toEqual(['"plain"'])
  })

  test('a timestamp read as text is cast back to its type', () => {
    const { sql, params } = compile(
      restoredValueSql(
        postgres,
        { type: 'timestamp with time zone', generated: false },
        '2026-11-11 10:00:00.123456+00'
      )
    )
    expect(sql).toBe('CAST(CAST($1 AS text) AS timestamptz)')
    expect(params).toEqual(['2026-11-11 10:00:00.123456+00'])
  })

  test('a numeric read as text keeps its digits', () => {
    const { sql, params } = compile(
      restoredValueSql(postgres, { type: 'numeric', generated: false }, '0.1000000000000000001')
    )
    expect(sql).toBe('CAST(CAST($1 AS text) AS numeric)')
    expect(params).toEqual(['0.1000000000000000001'])
  })

  test('a list column takes a list', () => {
    const { sql } = compile(restoredValueSql(postgres, { type: 'ARRAY', generated: false }, ['a']))
    expect(sql).toBe('$1::text[]')
  })

  test('null is SQL NULL', () => {
    expect(compile(restoredValueSql(postgres, undefined, null)).sql).toBe('NULL')
  })
})

describe('restoredValueSql on SQLite', () => {
  test('a structured value is stored as its JSON text', () => {
    const { params } = compile(
      restoredValueSql(sqlite, { type: 'TEXT', generated: false }, { size: 'L' })
    )
    expect(params).toEqual(['{"size":"L"}'])
  })

  test('a scalar binds as it is', () => {
    expect(
      compile(restoredValueSql(sqlite, { type: 'INTEGER', generated: false }, 1)).params
    ).toEqual([1])
  })
})

describe('isRestorableColumn', () => {
  const relation = {
    tableName: 'stock',
    physical: 'stock',
    readName: 'stock',
    computed: new Set(['summary']),
  }
  const columns = new Map([
    ['reserved', { type: 'numeric', generated: false }],
    ['reserved_pairs', { type: 'numeric', generated: true }],
    ['summary', { type: 'text', generated: false }],
  ])

  test('a stored column the engine does not compute is written', () => {
    expect(isRestorableColumn(relation, columns, 'reserved')).toBe(true)
  })

  test('a generated column, a computed field and a column the relation lacks are not', () => {
    expect(isRestorableColumn(relation, columns, 'reserved_pairs')).toBe(false)
    expect(isRestorableColumn(relation, columns, 'summary')).toBe(false)
    expect(isRestorableColumn(relation, columns, 'activity_count')).toBe(false)
  })
})

describe('keyEqualsSql', () => {
  test('PostgreSQL casts the id to the key’s type, never the column to text', () => {
    const integer = compile(keyEqualsSql(postgres, { name: 'contract', type: 'integer' }, '7'))
    expect(integer.sql).toBe('"contract" = CAST($1 AS bigint)')
    expect(integer.params).toEqual(['7'])
    expect(compile(keyEqualsSql(postgres, { name: 'owner', type: 'text' }, 'u1')).sql).toBe(
      '"owner" = CAST($1 AS text)'
    )
  })

  test('PostgreSQL compares a key of another type as text', () => {
    expect(compile(keyEqualsSql(postgres, { name: 'stamp', type: 'date' }, 'x')).sql).toBe(
      'CAST("stamp" AS TEXT) = $1'
    )
  })

  test('SQLite binds the id as it is: the column’s affinity converts it, and its index answers', () => {
    const db = new SqliteDatabase(':memory:')
    db.run('CREATE TABLE lines (id INTEGER PRIMARY KEY, contract INTEGER, owner TEXT)')
    db.run('CREATE INDEX lines_contract ON lines (contract)')
    db.run("INSERT INTO lines VALUES (1, 7, 'u1')")
    const orm = drizzle({ client: db })
    const contract = keyEqualsSql(sqlite, { name: 'contract', type: 'INTEGER' }, '7') as SQL
    const owner = keyEqualsSql(sqlite, { name: 'owner', type: 'TEXT' }, 'u1') as SQL
    expect(orm.all(sql`SELECT id FROM lines WHERE ${contract}`)).toEqual([{ id: 1 }])
    expect(orm.all(sql`SELECT id FROM lines WHERE ${owner}`)).toEqual([{ id: 1 }])
    const plan = orm.all<{ detail: string }>(
      sql`EXPLAIN QUERY PLAN SELECT id FROM lines WHERE ${contract}`
    )
    expect(plan.map((row) => row.detail).join(' ')).toContain('INDEX lines_contract')
  })
})
