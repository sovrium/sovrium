/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { SQLiteDialect, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { projectWhenToFilter } from '@/domain/models/app/tables/row-level-evaluator-service'
import { rowPassesRule } from '@/domain/models/app/tables/row-level-write-decision-service'
import { readStoredValues } from '@/domain/models/app/tables/stored-value-service'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { beyondOrganizations } from '../statement/tenant-relation'
import { adaptRuleToColumns, admissionCondition } from './activity-admission'
import type { ActivityTableAdmission } from '@/application/ports/repositories/analytics/activity-log-repository'
import type { QueryFilterNode } from '@/application/ports/repositories/tables/table-repository'
import type { RowLevelWhen } from '@/domain/models/app/tables/permissions'
import type { CurrentUserContext } from '@/domain/models/app/tables/row-level-evaluator-service'

let originalDatabaseUrl: string | undefined

beforeEach(() => {
  originalDatabaseUrl = process.env.DATABASE_URL
  delete process.env.DATABASE_URL
})

afterEach(() => {
  if (originalDatabaseUrl === undefined) {
    delete process.env.DATABASE_URL
  } else {
    process.env.DATABASE_URL = originalDatabaseUrl
  }
})

/** The two activity columns the admission reads, as a drizzle table. */
const activity = sqliteTable('activity', {
  tableName: text('table_name').notNull(),
  recordId: text('record_id').notNull(),
})

/** A reader assigned to desks 1 and 4, signed in as `u-1`. */
const reader: CurrentUserContext = {
  userId: 'u-1',
  email: 'reader@example.com',
  role: 'member',
  isUnrestricted: false,
  assignments: new Map([['desks', ['1', '4']]]),
  heldFields: new Map(),
}

/**
 * A mixed table: empty values, a trashed row, numeric ids judged against
 * text assignments, a checkbox SQLite stores as `1`/`0` (or leaves empty) —
 * and an activity log naming every row plus one deleted for good (`9`).
 */
const openFixture = (): Database => {
  const database = new Database(':memory:')
  database.run(
    'CREATE TABLE desks (id INTEGER PRIMARY KEY, status TEXT, owner TEXT, region TEXT, pinned INTEGER, deleted_at TEXT)'
  )
  database.run(`INSERT INTO desks (id, status, owner, region, pinned, deleted_at) VALUES
    (1, 'Published', 'u-1', 'north', 1, NULL),
    (2, 'Draft', 'u-1', NULL, 0, NULL),
    (3, NULL, 'u-2', 'south', NULL, NULL),
    (4, 'Published', NULL, 'south', 1, NULL),
    (5, 'Archived', 'u-2', 'north', 0, NULL),
    (6, 'Published', 'u-1', 'north', 1, '2026-01-01')`)
  database.run('CREATE TABLE activity (table_name TEXT NOT NULL, record_id TEXT NOT NULL)')
  database.run(`INSERT INTO activity (table_name, record_id) VALUES
    ('desks', '1'), ('desks', '2'), ('desks', '3'), ('desks', '4'),
    ('desks', '5'), ('desks', '6'), ('desks', '9'), ('desks', '1'),
    ('ledger', '1'), ('ledger', '2')`)
  return database
}

/** The record ids the SQL admission selects from the activity log, in order. */
const admittedBySql = (
  database: Database,
  admission: readonly ActivityTableAdmission[]
): readonly string[] => {
  const columns = new Set(
    (
      database.query('SELECT name FROM pragma_table_info(?)').all('desks') as { name: string }[]
    ).map((column) => column.name)
  )
  const condition = admissionCondition(
    beyondOrganizations(dialectOf('sqlite')),
    admission,
    activity,
    () => columns
  )
  const query = new SQLiteDialect().sqlToQuery(
    sql`SELECT ${activity.tableName} AS t, ${activity.recordId} AS r FROM ${activity} WHERE ${condition}`
  )
  const rows = database
    .query(query.sql)
    .all(...(query.params as (string | number | boolean)[])) as {
    t: string
    r: string
  }[]
  return rows.map((row) => `${row.t}:${row.r}`)
}

/** The `desks` fields as the app declares them: `pinned` is a checkbox. */
const desksTable = {
  fields: [
    { name: 'status', type: 'single-line-text' },
    { name: 'owner', type: 'single-line-text' },
    { name: 'region', type: 'single-line-text' },
    { name: 'pinned', type: 'checkbox' },
  ],
}

/**
 * The record ids the in-memory gate admits — the single-record read: the row
 * as it stands (trash and a missing row refused), read as the records API
 * reads it (`readStoredValues`), judged by `rowPassesRule`.
 */
const admittedInMemory = (database: Database, when: RowLevelWhen): readonly string[] => {
  const logged = database.query('SELECT table_name AS t, record_id AS r FROM activity').all() as {
    t: string
    r: string
  }[]
  return logged
    .filter((entry) => {
      if (entry.t !== 'desks') return false
      const row = database
        .query('SELECT * FROM desks WHERE id = ? AND deleted_at IS NULL')
        .get(entry.r) as Record<string, unknown> | null
      return (
        row !== null &&
        rowPassesRule({ read: { when } }, 'read', readStoredValues(desksTable, row), reader)
      )
    })
    .map((entry) => `${entry.t}:${entry.r}`)
}

/** The admission the feed plans for a `desks` rule: the projected rule, or nothing. */
const ruleAdmission = (when: RowLevelWhen): readonly ActivityTableAdmission[] => {
  const projected = projectWhenToFilter(when, reader)
  const emptyIn =
    projected !== undefined &&
    'operator' in projected &&
    projected.operator === 'in' &&
    Array.isArray(projected.value) &&
    projected.value.length === 0
  if (projected === undefined || emptyIn) return []
  return [{ tableName: 'desks', rows: 'rule', rule: projected as QueryFilterNode }]
}

const RULES: readonly (readonly [string, RowLevelWhen])[] = [
  ['eq on a literal', { field: 'status', operator: 'eq', value: 'Published' }],
  ['neq over empty values', { field: 'status', operator: 'neq', value: 'Draft' }],
  ['eq on the reader id', { field: 'owner', operator: 'eq', value: '$currentUser.id' }],
  ['neq on the reader id', { field: 'owner', operator: 'neq', value: '$currentUser.id' }],
  [
    'numeric id in text assignments',
    {
      field: 'id',
      operator: 'in',
      value: '$currentUser.assignments.desks',
    },
  ],
  ['in a literal list', { field: 'region', operator: 'in', value: ['south', 'east'] }],
  [
    'in an empty assignment',
    {
      field: 'id',
      operator: 'in',
      value: '$currentUser.assignments.unknown',
    },
  ],
  ['eq true on a checkbox stored as 1 / 0', { field: 'pinned', operator: 'eq', value: true }],
  ['eq false on a checkbox stored as 1 / 0', { field: 'pinned', operator: 'eq', value: false }],
  ['neq true on a checkbox, empty excluded', { field: 'pinned', operator: 'neq', value: true }],
  ['eq on a column the table lacks', { field: 'ghost', operator: 'eq', value: 'x' }],
  ['neq on a column the table lacks', { field: 'ghost', operator: 'neq', value: 'x' }],
  [
    'an OR group with a nested AND',
    {
      logic: 'or',
      conditions: [
        { field: 'owner', operator: 'eq', value: '$currentUser.id' },
        {
          logic: 'and',
          conditions: [
            { field: 'status', operator: 'eq', value: 'Published' },
            { field: 'region', operator: 'neq', value: 'north' },
          ],
        },
      ],
    },
  ],
  [
    'an AND group with a missing column and an empty assignment branch',
    {
      logic: 'and',
      conditions: [
        { field: 'ghost', operator: 'neq', value: 'y' },
        {
          logic: 'or',
          conditions: [
            { field: 'id', operator: 'in', value: '$currentUser.assignments.unknown' },
            { field: 'region', operator: 'eq', value: 'south' },
          ],
        },
      ],
    },
  ],
]

describe('admissionCondition — the database judges a row rule as the single-record read does', () => {
  test.each(RULES)('%s', (_name, when) => {
    const database = openFixture()
    expect(admittedBySql(database, ruleAdmission(when))).toEqual(admittedInMemory(database, when))
    database.close()
  })

  test('the fixture is mixed: each rule admits some entries and refuses others', () => {
    const database = openFixture()
    const counts = RULES.map(([, when]) => admittedInMemory(database, when).length)
    expect(counts.some((count) => count > 0)).toBe(true)
    expect(counts.some((count) => count === 0)).toBe(true)
    database.close()
  })

  test('a whole table admits every entry, a listed one only its ids, an absent one none', () => {
    const database = openFixture()
    expect(
      admittedBySql(database, [
        { tableName: 'ledger', rows: 'all' },
        { tableName: 'desks', rows: 'listed', recordIds: ['2', '9'] },
      ])
    ).toEqual(['desks:2', 'desks:9', 'ledger:1', 'ledger:2'])
    expect(admittedBySql(database, [])).toEqual([])
    database.close()
  })
})

describe('adaptRuleToColumns', () => {
  const columns = new Set(['id', 'status'])

  test('reads a missing column as absent: eq, in and neq all fail', () => {
    expect(adaptRuleToColumns({ field: 'ghost', operator: 'equals', value: 'x' }, columns)).toEqual(
      { or: [] }
    )
    expect(adaptRuleToColumns({ field: 'ghost', operator: 'in', value: ['x'] }, columns)).toEqual({
      or: [],
    })
    expect(
      adaptRuleToColumns({ field: 'ghost', operator: 'notEquals', value: 'x' }, columns)
    ).toEqual({ or: [] })
  })

  test('leaves neq on a present column as the list renders it, so an empty value fails', () => {
    const rule: QueryFilterNode = { field: 'status', operator: 'notEquals', value: 'Draft' }
    expect(adaptRuleToColumns(rule, columns)).toEqual(rule)
  })

  test('keeps eq and in on a present column, and recurses through groups', () => {
    const rule: QueryFilterNode = {
      and: [{ field: 'status', operator: 'equals', value: 'Published' }, { or: [] }],
    }
    expect(adaptRuleToColumns(rule, columns)).toEqual(rule)
  })
})
