/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { generateSqlCondition } from './filter-ddl-text'
import { compileFilterTree } from './filter-tree'
import type { ViewFilterNode } from '@/domain/models/app/tables/views/filters'

/** The SQL a view filter compiles to on SQLite, for a table whose `due` field is a `date`. */
const sqliteViewSql = (condition: ViewFilterNode): string | undefined =>
  compileFilterTree(
    condition,
    (leaf) => generateSqlCondition('"due"', leaf.operator, leaf.value, { dialect: 'sqlite' }),
    { fields: [{ name: 'due', type: 'date' }] }
  )

/** Whether a SQLite view filter keeps a row whose stored day is `day`. */
const keeps = (condition: ViewFilterNode, day: string): boolean => {
  const database = new Database(':memory:')
  database.run('CREATE TABLE t ("due" TEXT)')
  database.run('INSERT INTO t ("due") VALUES (?)', [day])
  const found = database
    .query(`SELECT COUNT(*) AS n FROM t WHERE ${sqliteViewSql(condition) ?? '1 = 1'}`)
    .get() as { n: number }
  database.close()
  return found.n === 1
}

describe('a date field compared with an instant in a view filter on SQLite', () => {
  test('equals compares the day the instant is written for', () => {
    const condition = {
      field: 'due',
      operator: 'equals',
      value: '2026-11-11T10:00:00Z',
    } as ViewFilterNode
    expect(sqliteViewSql(condition)).toBe(`"due" = '2026-11-11'`)
    expect(keeps(condition, '2026-11-11')).toBe(true)
  })

  test('in compares each instant by its day', () => {
    const condition = {
      field: 'due',
      operator: 'in',
      value: ['2026-11-10T22:00:00Z', '2026-11-11T08:30:00Z'],
    } as ViewFilterNode
    expect(sqliteViewSql(condition)).toBe(`"due" IN ('2026-11-10', '2026-11-11')`)
    expect(keeps(condition, '2026-11-11')).toBe(true)
  })

  test('between bounds by the days of its two instants', () => {
    const condition = {
      field: 'due',
      operator: 'between',
      value: ['2026-11-11T09:00:00Z', '2026-11-12T00:00:00Z'],
    } as ViewFilterNode
    expect(sqliteViewSql(condition)).toContain(`'2026-11-11'`)
    expect(sqliteViewSql(condition)).toContain(`'2026-11-12'`)
    expect(sqliteViewSql(condition)).not.toContain('T09:00')
    expect(keeps(condition, '2026-11-11')).toBe(true)
  })

  test('an ordered operator compares with the day of the instant', () => {
    const after = {
      field: 'due',
      operator: 'greaterThan',
      value: '2026-11-10T23:00:00Z',
    } as ViewFilterNode
    expect(sqliteViewSql(after)).toBe(`"due" > '2026-11-10'`)
    expect(keeps(after, '2026-11-11')).toBe(true)
    const before = {
      field: 'due',
      operator: 'lessThan',
      value: '2026-11-11T08:00:00Z',
    } as ViewFilterNode
    expect(sqliteViewSql(before)).toBe(`"due" < '2026-11-11'`)
    expect(keeps(before, '2026-11-11')).toBe(false)
  })

  test('a day literal is compared as written', () => {
    const condition = { field: 'due', operator: 'equals', value: '2026-11-11' } as ViewFilterNode
    expect(sqliteViewSql(condition)).toBe(`"due" = '2026-11-11'`)
  })
})
