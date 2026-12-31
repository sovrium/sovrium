/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import { LIST_MEMBERSHIP_TESTS } from '@/domain/kernel/matching/held-values'
import { dialectSqlStrategyFor } from '@/infrastructure/database/sql/dialect-sql-strategy'
import {
  listMemberFragmentOn,
  serverOperatorDdlCondition,
  serverOperatorFragment,
} from './server-operator-fragment'
import { beyondOrganizations } from './statement/tenant-relation'
import type { SQL } from 'drizzle-orm'

const on = (kind: 'postgres' | 'sqlite') =>
  beyondOrganizations({ kind, sql: dialectSqlStrategyFor(kind) })

describe('listMemberFragmentOn', () => {
  test('tests membership of a text array on PostgreSQL, with the member bound', () => {
    const query = new PgDialect().sqlToQuery(
      listMemberFragmentOn('postgres', sql.identifier('owners'), 'user-7') as SQL
    )
    expect(query).toEqual({ sql: '($1 = ANY("owners"))', params: ['user-7'] })
  })

  test('tests membership of a JSON array on SQLite, with the member bound', () => {
    const query = new SQLiteDialect().sqlToQuery(
      listMemberFragmentOn('sqlite', sql.identifier('owners'), 'user-7') as SQL
    )
    expect(query).toEqual({
      sql: `EXISTS (SELECT 1 FROM (SELECT "owners" AS held) AS l, json_each(CASE WHEN l.held = '' THEN '[]' WHEN NOT json_valid(l.held) THEN json_array(l.held) WHEN json_type(l.held) = 'array' THEN l.held ELSE json_array(l.held) END) AS e WHERE CAST(e.value AS TEXT) = ?)`,
      params: ['user-7'],
    })
  })
})

const pg = (operator: string, value: unknown) =>
  new PgDialect().sqlToQuery(
    serverOperatorFragment(on('postgres'), 'topics', operator, value) as SQL
  )

const ddl = (operator: string, value: unknown) =>
  serverOperatorDdlCondition('postgres', 'topics', operator, value)

describe('a condition on a list column', () => {
  test('holding one member is the one membership test, byte for byte', () => {
    expect(pg('holdsListMember', 'law')).toEqual({
      sql: '($1 = ANY("topics"))',
      params: ['law'],
    })
    expect(pg('holdsListMember', ['law'])).toEqual(pg('holdsListMember', 'law'))
  })

  test('holding one of several, every member bound', () => {
    expect(pg('holdsListMember', ['law', 'tax'])).toEqual({
      sql: '(($1 = ANY("topics")) OR ($2 = ANY("topics")))',
      params: ['law', 'tax'],
    })
  })

  test('holding something and none of them, never a list holding nothing', () => {
    expect(pg('holdsNoListMember', ['law'])).toEqual({
      sql: `(("topics" IS NOT NULL AND CAST("topics" AS TEXT) NOT IN ('', '[]', '{}')) AND ($1 = ANY("topics")) IS NOT TRUE)`,
      params: ['law'],
    })
  })

  test('compared with no value: one of nothing keeps no row, none of nothing any list holding something', () => {
    expect(pg('holdsListMember', []).sql).toBe('(1 = 0)')
    expect(pg('holdsNoListMember', []).sql).toBe(
      `("topics" IS NOT NULL AND CAST("topics" AS TEXT) NOT IN ('', '[]', '{}'))`
    )
  })

  test('a view definition says the same, its members escaped literals', () => {
    expect(ddl('holdsListMember', ["l'été", 'tax'])).toBe(
      `(('l''été' = ANY(topics)) OR ('tax' = ANY(topics)))`
    )
    expect(ddl('holdsNoListMember', 'tax')).toBe(
      `((topics IS NOT NULL AND CAST(topics AS TEXT) NOT IN ('', '[]', '{}')) AND ('tax' = ANY(topics)) IS NOT TRUE)`
    )
    expect(ddl('equals', 'tax')).toBeUndefined()
  })
})

/** What a SQLite list column may hold: a list, or the plain text a single-select left behind. */
const STORED = [
  '["law","tax"]',
  '["other"]',
  '[]',
  '',
  null,
  'law',
  '2026',
  'true',
  'null',
  '["2026"]',
  '{"law":1}',
  '"law"',
  '[law',
] as const

/** The names `json_each` gives its own columns, two the fragment uses, and a plain one. */
const FIELD_NAMES = [
  ...['type', 'value', 'key', 'atom', 'parent', 'fullkey', 'path', 'json', 'root'],
  ...['Type', 'VALUE', 'Parent'],
  ...['held', 'l', 'e', 'topics'],
]

const CONDITIONS = [
  ['holdsListMember', 'law'],
  ['holdsListMember', ['2026', 'true', 'null']],
  ['holdsListMember', ''],
  ['holdsNoListMember', ['law']],
  ['holdsNoListMember', ['2026', 'null']],
] as const

/** The rows of `STORED` each spelling keeps on a SQLite table whose list is named `field`. */
const keptOn = (field: string, operator: string, value: unknown) => {
  const db = new Database(':memory:')
  db.run(`CREATE TABLE l (id INTEGER PRIMARY KEY, "${field}" TEXT)`)
  STORED.forEach((stored) => db.run(`INSERT INTO l ("${field}") VALUES (?)`, [stored]))
  const bound = new SQLiteDialect().sqlToQuery(
    serverOperatorFragment(on('sqlite'), field, operator, value) as SQL
  )
  const written = serverOperatorDdlCondition('sqlite', `"${field}"`, operator, value) ?? ''
  const read = (where: string, params: readonly string[]) =>
    db
      .query<{ id: number }, string[]>(`SELECT id FROM l WHERE ${where} ORDER BY id`)
      .all(...params)
      .map(({ id }) => STORED[id - 1])
  return { bound: read(bound.sql, bound.params as string[]), written: read(written, []) }
}

describe('a list column read by SQLite', () => {
  test.each(FIELD_NAMES)("is the record's own when the field is named %s", (field) => {
    expect(keptOn(field, 'holdsListMember', 'law')).toEqual({
      bound: ['["law","tax"]', 'law'],
      written: ['["law","tax"]', 'law'],
    })
  })

  test.each(CONDITIONS)('%s %j keeps what the reading of one record keeps', (operator, value) => {
    const inMemory = STORED.filter((stored) => LIST_MEMBERSHIP_TESTS[operator]?.(stored, value))
    expect(keptOn('type', operator, value)).toEqual({ bound: inMemory, written: inMemory })
  })

  test('a plain text that reads as JSON is the value it spells', () => {
    expect(keptOn('topics', 'holdsListMember', '2026').bound).toEqual(['2026', '["2026"]'])
    expect(keptOn('topics', 'holdsListMember', 'true').bound).toEqual(['true'])
    expect(keptOn('topics', 'holdsListMember', 'null').bound).toEqual(['null'])
  })
})
