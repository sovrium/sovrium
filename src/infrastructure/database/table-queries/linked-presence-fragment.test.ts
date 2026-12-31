/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { afterAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import {
  LINK_PRESENCE_OPERATOR,
  type LinkPresenceValue,
} from '@/domain/models/app/tables/linked-presence-filter-service'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { buildFilterCondition } from './data-source-filter-condition'
import { buildUserFilterConditions } from './query-helpers/aggregation-helpers'
import { beyondOrganizations } from './statement/tenant-relation'
import type { DataFilter } from '@/domain/models/app/pages/components/data-source'

/**
 * People 1 to 5 and their calls: 1 has none, 2 one open call, 3 one private
 * call, 4 one in the trash, 5 an open and a private one; a call to nobody too.
 */
const database = new Database(':memory:')
database.run('CREATE TABLE people (id INTEGER PRIMARY KEY, scope TEXT)')
database.run(
  "INSERT INTO people (id, scope) VALUES (1, 'x'), (2, 'x'), (3, 'x'), (4, 'x'), (5, 'x')"
)
database.run(
  'CREATE TABLE calls (id INTEGER PRIMARY KEY, person INTEGER, scope TEXT, deleted_at TEXT)'
)
database.run(
  "INSERT INTO calls VALUES (1, 2, 'open', NULL), (2, 3, 'private', NULL), (3, 4, 'open', '2026-01-01'), (4, 5, 'open', NULL), (5, 5, 'private', NULL), (6, NULL, 'open', NULL)"
)
afterAll(() => database.close())

const openOnly = { rule: { and: [{ field: 'scope', operator: 'equals', value: 'open' }] } } as const

type Asked = Omit<LinkPresenceValue, 'relatedTable' | 'key'> & { readonly key?: string }

const leafOf = (value: Asked) => ({
  field: 'calls',
  operator: LINK_PRESENCE_OPERATOR,
  value: { relatedTable: 'calls', key: 'person', ...value },
})

const onSqlite = beyondOrganizations(dialectOf('sqlite'))
const onPostgres = beyondOrganizations(dialectOf('postgres'))

/** The people a records list and a page keep under one condition. */
const kept = (value: Asked) => {
  const leaf = leafOf(value)
  const compiled = [
    buildUserFilterConditions(onSqlite, { and: [leaf] })[0]!,
    buildFilterCondition(onSqlite, leaf as unknown as DataFilter),
  ]
  const [listed, drawn] = compiled.map((condition) => {
    const query = new SQLiteDialect().sqlToQuery(sql`${condition}`)
    return database
      .query<{ id: number }, string[]>(`SELECT id FROM people WHERE ${query.sql} ORDER BY id`)
      .all(...(query.params as string[]))
      .map(({ id }) => id)
  })
  expect(drawn).toEqual(listed!)
  return listed
}

describe('linked records found by the key pointing back', () => {
  test('none, and at least one, a record in the trash counting for none', () => {
    expect(kept({ operator: 'isEmpty', counted: 'every-row' })).toEqual([1, 4])
    expect(kept({ operator: 'isNotEmpty', counted: 'every-row' })).toEqual([2, 3, 5])
  })

  test('only the linked records the reader may read count', () => {
    expect(kept({ operator: 'isEmpty', counted: openOnly })).toEqual([1, 3, 4])
    expect(kept({ operator: 'isNotEmpty', counted: openOnly })).toEqual([2, 5])
  })

  test('no linked record counts for a reader who may read none, or was not judged', () => {
    expect(kept({ operator: 'isEmpty', counted: 'no-row' })).toEqual([1, 2, 3, 4, 5])
    expect(kept({ operator: 'isNotEmpty', counted: 'no-row' })).toEqual([])
    expect(kept({ operator: 'isEmpty' })).toEqual([1, 2, 3, 4, 5])
    expect(kept({ operator: 'isNotEmpty' })).toEqual([])
  })
})

const render = (value: Asked) =>
  new PgDialect().sqlToQuery(
    sql`${buildUserFilterConditions(onPostgres, { and: [leafOf(value)] })[0]}`
  )

describe('on PostgreSQL', () => {
  test('names no column the table lacks, and binds what the rule compares', () => {
    expect(render({ operator: 'isEmpty', counted: openOnly })).toMatchObject({
      sql: '("id" NOT IN (SELECT "person" FROM "calls" WHERE "person" IS NOT NULL AND "deleted_at" IS NULL AND ("scope" = $1)))',
      params: ['open'],
    })
    expect(render({ operator: 'isNotEmpty', counted: 'every-row' }).sql).toBe(
      '("id" IN (SELECT "person" FROM "calls" WHERE "person" IS NOT NULL AND "deleted_at" IS NULL))'
    )
  })

  test('refuses a key that is no column name', () => {
    const asked = { operator: 'isEmpty', counted: 'every-row' } as const
    expect(() => render({ ...asked, key: 'person"; --' })).toThrow()
  })
})
