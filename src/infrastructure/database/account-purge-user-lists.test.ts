/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { PgDialect } from 'drizzle-orm/pg-core'
import { idsListing, listWithout, removeFromUserLists } from './account-purge-user-lists'
import type { TransactionOn } from './drizzle/layer'
import type { SQL } from 'drizzle-orm'

/** People fields named as `json_each` names its own columns, and a plain one. */
const FIELD_NAMES = ['parent', 'key', 'value', 'Type', 'reviewers']

const peopleTable = (field: string) => {
  const db = new Database(':memory:')
  db.run(`CREATE TABLE tasks (id INTEGER PRIMARY KEY, "${field}" TEXT)`)
  const lists = ['["ada","bob","eve"]', '["bob"]', '["eve","ada"]', '[]', null, 'bob']
  lists.forEach((list) => db.run(`INSERT INTO tasks ("${field}") VALUES (?)`, [list]))
  const on = { tx: drizzle({ client: db }), dialect: { kind: 'sqlite' } }
  return { db, on: on as unknown as TransactionOn }
}

describe('taking a person out of the lists naming her', () => {
  test.each(FIELD_NAMES)('finds and edits the lists of a field named %s', async (field) => {
    const { db, on } = peopleTable(field)
    expect(await idsListing(on, 'tasks', [field], 'bob')).toEqual(['1', '2', '6'])

    await removeFromUserLists(on, 'tasks', [field], 'bob')

    const stored = db.query<{ list: string | null }, []>(
      `SELECT "${field}" AS list FROM tasks ORDER BY id`
    )
    expect(stored.all().map(({ list }) => list)).toEqual([
      '["ada","eve"]',
      '[]',
      '["eve","ada"]',
      '[]',
      null,
      '[]',
    ])
  })

  test('PostgreSQL edits its own array, her id bound', () => {
    const on = { kind: 'postgres' } as Parameters<typeof listWithout>[0]
    expect(new PgDialect().sqlToQuery(listWithout(on, 'parent', 'bob') as SQL)).toEqual({
      sql: 'array_remove("parent", $1)',
      params: ['bob'],
    })
  })
})
