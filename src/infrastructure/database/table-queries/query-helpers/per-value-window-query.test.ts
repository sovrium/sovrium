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
import { PER_VALUE_TOTAL_COLUMN } from '@/domain/models/app/pages/data-plan/render-rows-read-service'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { perValueWindowQuery } from './per-value-window-query'

/** Two authors' books: author 1 holds five, author 2 holds two; even titles are published. */
const shelf = () => {
  const client = new SqliteDatabase(':memory:')
  client.run('CREATE TABLE books (id INTEGER PRIMARY KEY, title TEXT, author INTEGER, status TEXT)')
  const rows = [
    [1, 'b1', 1, 'draft'],
    [2, 'b2', 1, 'published'],
    [3, 'b3', 1, 'draft'],
    [4, 'b4', 1, 'published'],
    [5, 'b5', 1, 'published'],
    [6, 'c1', 2, 'published'],
    [7, 'c2', 2, 'published'],
  ] as const
  rows.forEach((row) => client.run('INSERT INTO books VALUES (?, ?, ?, ?)', [...row]))
  return drizzle({ client })
}

const read = (
  db: ReturnType<typeof shelf>,
  options: Parameters<typeof perValueWindowQuery>[2]
): readonly Record<string, unknown>[] =>
  db.all(
    perValueWindowQuery(
      beyondOrganizations(dialectOf('sqlite')),
      sql`${sql.identifier('books')}`,
      options
    )
  )

describe('perValueWindowQuery', () => {
  test('reads at most `size` rows of each value, in the sort, with the value’s total', () => {
    const rows = read(shelf(), {
      sort: [{ field: 'title', direction: 'desc' }],
      perValue: { field: 'author', size: 2 },
    })
    const byAuthor = Map.groupBy(rows, (row) => row['author'])
    expect(byAuthor.get(1)?.map((row) => row['title'])).toEqual(['b5', 'b4'])
    expect(byAuthor.get(2)?.map((row) => row['title'])).toEqual(['c2', 'c1'])
    expect(byAuthor.get(1)?.[0]?.[PER_VALUE_TOTAL_COLUMN]).toBe(5)
    expect(byAuthor.get(2)?.[0]?.[PER_VALUE_TOTAL_COLUMN]).toBe(2)
  })

  test('ranks and counts only the rows the conditions admit', () => {
    const rows = read(shelf(), {
      filter: [{ field: 'status', operator: 'eq', value: 'published' }],
      sort: [{ field: 'title', direction: 'asc' }],
      perValue: { field: 'author', size: 1 },
    })
    expect(rows.map((row) => [row['title'], row[PER_VALUE_TOTAL_COLUMN]])).toEqual([
      ['b2', 3],
      ['c1', 2],
    ])
  })

  test('reads only the columns asked, the total beside them, and the statement’s cap', () => {
    const rows = read(shelf(), {
      fields: ['title', 'author'],
      sort: [{ field: 'title', direction: 'asc' }],
      perValue: { field: 'author', size: 5 },
      pageSize: 3,
    })
    expect(rows).toHaveLength(3)
    expect(Object.keys(rows[0]!).toSorted()).toEqual(
      ['author', 'title', PER_VALUE_TOTAL_COLUMN].toSorted()
    )
  })
})
