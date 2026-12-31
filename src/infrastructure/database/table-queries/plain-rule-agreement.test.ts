/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import { readerContextOf } from '@/domain/models/app/tables/reader-row-rule-service'
import {
  evaluateRecordAgainstPredicate,
  projectPredicateToFilter,
} from '@/domain/models/app/tables/row-level-evaluator-service'
import { withHeldFields } from '@/domain/models/app/tables/row-rule-held-fields-service'
import { readStoredValues } from '@/domain/models/app/tables/stored-value-service'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { buildUserFilterConditions } from '@/infrastructure/database/table-queries/query-helpers/aggregation-helpers'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import type { RowLevelPredicate } from '@/domain/models/app/tables/permissions'
import type { SQL } from 'drizzle-orm'

/**
 * A rule on a plain field is answered twice: by the database for a list, and in
 * memory for one record. Each field below holds the values the app writes and
 * those a hand writes with SQL, each rule value is asked of both on a real
 * SQLite, and the two must name the same rows.
 */

type Row = Readonly<Record<string, unknown>>

interface Kept {
  readonly type: string
  /** The table a link names. */
  readonly relatedTable?: string
  readonly column: string
  readonly stored: readonly (string | number | null)[]
}

const FIELDS: ReadonlyArray<readonly [string, Kept]> = [
  ['a whole number', { type: 'integer', column: 'INTEGER', stored: [4, 2, 0, null] }],
  ['a decimal', { type: 'decimal', column: 'NUMERIC', stored: [4, 0.1, '4.50', null] }],
  ['a duration', { type: 'duration', column: 'INTEGER', stored: [4, 7200, null] }],
  ['a yes or no', { type: 'checkbox', column: 'INTEGER', stored: [1, 0, 'true', 'FALSE', null] }],
  ['a day', { type: 'date', column: 'TEXT', stored: ['2026-03-01', '2026-01-01', null] }],
  [
    'an instant',
    {
      type: 'datetime',
      column: 'TEXT',
      stored: ['2026-03-01T09:30:00.000Z', '2026-03-01T00:00:00.000Z', null],
    },
  ],
  ['a time', { type: 'time', column: 'TEXT', stored: ['17:30:00', '17:30', '08:05:30', null] }],
  [
    'a text',
    { type: 'single-line-text', column: 'TEXT', stored: ['4', '4.0', 'true', '1', '', null] },
  ],
  ['a person', { type: 'user', column: 'TEXT', stored: ['ines', 'max', null] }],
  [
    'a link to a table that declares no key',
    {
      type: 'relationship',
      relatedTable: 'clients',
      column: 'INTEGER',
      stored: [4, 1, 7200, null],
    },
  ],
  [
    'a link to a table accounts are assigned to',
    {
      type: 'relationship',
      relatedTable: 'regions',
      column: 'TEXT',
      stored: ['north', '4', '4.0', 'true', null],
    },
  ],
  ['a place', { type: 'geolocation', column: 'TEXT', stored: ['{"lat":1,"lng":2}', null] }],
]

const VALUES: readonly unknown[] = [
  ...[4, 4.5, 0.1, 0, 1, 7200, 3_000_000_000, 1e16],
  ...[true, false, 'true', 'TRUE', 'f', 'yes'],
  ...['4', '4.0', ' 4 ', '4e0', '0x4', 'NaN', 'Infinity', 'n/a', '', '7200.0'],
  ...['17:30', '17:30:00', '8:05:30', '25:00', '5:30 PM', 'now'],
  ...['2026-03-01', '2026-3-1', '2026-02-30', 'today', '2026-03-01T09:30:00.000Z'],
  ...['2026-03-01T10:30:00+01:00', '2026-02-28T23:30:00-03:00', '2026-03-01T09:30:00.0005Z'],
  ...[['4'], ['4', '4.0'], []],
  ...['north', '$currentUser.id'],
]

const facts = readerContextOf({ userId: 'ines', role: 'member' }, new Map())

const askedOf = ({ type, relatedTable, column, stored }: Kept) => {
  const orders = { name: 'orders', fields: [{ name: 'kept', type, relatedTable }] }
  const context = withHeldFields(facts, orders, {
    tables: [orders, { name: 'clients', fields: [] }, { name: 'regions', fields: [] }],
    auth: { scopeTables: ['regions'] },
  })
  const db = new Database(':memory:')
  db.run(`CREATE TABLE orders (id INTEGER PRIMARY KEY, kept ${column})`)
  stored.forEach((value) => db.run('INSERT INTO orders (kept) VALUES (?)', [value]))
  const rows = db.query('SELECT * FROM orders ORDER BY id').all() as readonly Row[]
  const listed = (rule: RowLevelPredicate): readonly unknown[] => {
    const leaf = projectPredicateToFilter(rule, context)
    if (leaf === undefined) return []
    const [clause] = buildUserFilterConditions(beyondOrganizations(dialectOf('sqlite')), {
      and: [leaf],
    })
    const query = new SQLiteDialect().sqlToQuery(clause as SQL)
    const kept = db.query(`SELECT id FROM orders WHERE ${query.sql} ORDER BY id`)
    return (kept.all(...(query.params as string[])) as readonly Row[]).map((row) => row['id'])
  }
  return (operator: string, value: unknown) => {
    const rule = { field: 'kept', operator, value } as RowLevelPredicate
    const opened = rows.filter((row) =>
      evaluateRecordAgainstPredicate(readStoredValues(orders, row), rule, context)
    )
    return { listed: listed(rule), opened: opened.map((row) => row['id']) }
  }
}

describe('a rule on a plain field reads the same in the list and on one record', () => {
  test.each(FIELDS)('%s', (_name, kept) => {
    const ask = askedOf(kept)
    const answers = VALUES.flatMap((value) =>
      ['eq', 'neq', 'in'].map((operator) => ({ operator, value, ...ask(operator, value) }))
    )
    expect(
      answers.filter(({ listed, opened }) => JSON.stringify(listed) !== JSON.stringify(opened))
    ).toEqual([])
  })

  test('a link names a record by its key, a text on a table accounts are assigned to', () => {
    const regions = askedOf({
      type: 'relationship',
      relatedTable: 'regions',
      column: 'TEXT',
      stored: ['north', 'south', '4', null],
    })
    expect(regions('eq', 'north')).toEqual({ listed: [1], opened: [1] })
    expect(regions('neq', 'north')).toEqual({ listed: [2, 3], opened: [2, 3] })
    expect(regions('in', ['north', 4])).toEqual({ listed: [1, 3], opened: [1, 3] })

    const clients = askedOf({
      type: 'relationship',
      relatedTable: 'clients',
      column: 'INTEGER',
      stored: [4, 2, null],
    })
    expect(clients('eq', '4')).toEqual({ listed: [1], opened: [1] })
    expect(clients('neq', 4)).toEqual({ listed: [2], opened: [2] })
    expect(clients('neq', 'north')).toEqual({ listed: [], opened: [] })
    expect(clients('in', ['north', 4])).toEqual({ listed: [1], opened: [1] })
  })
})
