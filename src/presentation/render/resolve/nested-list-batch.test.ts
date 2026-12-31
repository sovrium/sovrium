/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { planNestedListBatch } from './nested-list-batch'
import { LABELS_READ, labelsRead } from './record-display-labels'
import type { CallerRows, CallerRowsQuery } from './record-read-gate'
import type { App } from '@/domain/models/app'
import type { Component } from '@/domain/models/app/pages/components'
import type { DataFilter } from '@/domain/models/app/pages/components/data-source'

const app = {
  name: 'shelves',
  tables: [
    {
      id: 2,
      name: 'books',
      fields: [
        { name: 'title', type: 'single-line-text' },
        {
          name: 'author',
          type: 'relationship',
          relatedTable: 'authors',
          relationType: 'many-to-one',
        },
        { name: 'tags', type: 'relationship', relatedTable: 'tags', relationType: 'many-to-many' },
        { name: 'shelf', type: 'integer' },
        { name: 'code', type: 'single-line-text' },
      ],
    },
  ],
} as unknown as App

const copy = (filter: readonly DataFilter[], extra: Record<string, unknown> = {}): Component =>
  ({
    type: 'container',
    dataSource: { table: 'books', filter, sort: [{ field: 'title', direction: 'asc' }], ...extra },
    children: [{ type: 'text', content: '$record.title' }],
  }) as unknown as Component

const byAuthor = (value: unknown): DataFilter =>
  ({ field: 'author', operator: 'eq', value }) as DataFilter

const BOOKS = [
  { id: 1, title: 'A', author: 1 },
  { id: 2, title: 'B', author: 2 },
  { id: 3, title: 'C', author: 1 },
  { id: 4, title: 'D', author: 1 },
]

/** A records gate answering BOOKS for an `in` on `author`, counting its reads. */
const recordingGate = () => {
  const asked: CallerRowsQuery[] = []
  const readAll = async (query: CallerRowsQuery): Promise<CallerRows> => {
    asked.push(query)
    const ids = (query.filter?.[0]?.value ?? []) as readonly unknown[]
    const rows = BOOKS.filter((book) => ids.map(String).includes(String(book.author)))
    return { rows, total: 0 }
  }
  return { asked, readAll }
}

const queryOf = (value: unknown, pageSize?: number): CallerRowsQuery => ({
  filter: [byAuthor(value)],
  sort: [{ field: 'title', direction: 'asc' }],
  ...(pageSize !== undefined ? { pageSize } : {}),
})

/** A gate whose rows leave the `author` column out. */
const readWithoutAuthor = async (): Promise<CallerRows> => ({
  rows: [{ id: 1, title: 'A' }],
  total: 0,
})

/** A gate whose rows carry `author` as an object rather than its id. */
const readAuthorAsObject = async (): Promise<CallerRows> => ({
  rows: [{ id: 1, title: 'A', author: { id: 1 } }],
  total: 0,
})

const byShelf = (value: unknown): DataFilter =>
  ({ field: 'shelf', operator: 'eq', value }) as DataFilter

const on = (field: string, value: unknown): Component =>
  copy([{ field, operator: 'eq', value } as DataFilter])

describe('planNestedListBatch', () => {
  test('the copies of one nested list are read once, each taking its own rows and page', async () => {
    const batch = planNestedListBatch([copy([byAuthor('1')]), copy([byAuthor('2')])], app)!
    const { asked, readAll } = recordingGate()
    const [first, second] = await Promise.all([
      batch('books', queryOf('1', 2), readAll),
      batch('books', queryOf('2', 2), readAll),
    ])
    expect(asked).toHaveLength(1)
    expect(asked[0]!.filter).toEqual([{ field: 'author', operator: 'in', value: ['1', '2'] }])
    // Two rows for each of two values, and one more to see a read that passes them.
    expect(asked[0]!.pageSize).toBe(5)
    expect(first).toEqual({ rows: [BOOKS[0]!, BOOKS[2]!], total: 3 })
    expect(second).toEqual({ rows: [BOOKS[1]!], total: 1 })
  })

  test('a copy with no row of its own draws none', async () => {
    const batch = planNestedListBatch([copy([byAuthor('1')]), copy([byAuthor('9')])], app)!
    const { readAll } = recordingGate()
    expect(await batch('books', queryOf('9'), readAll)).toEqual({ rows: [], total: 0 })
  })

  test('a single copy reads as a group does, so one row costs what many do', async () => {
    const batch = planNestedListBatch([copy([byAuthor('1')])], app)!
    const { asked, readAll } = recordingGate()
    expect(await batch('books', queryOf('1'), readAll)).toEqual({
      rows: [BOOKS[0]!, BOOKS[2]!, BOOKS[3]!],
      total: 3,
    })
    expect(asked[0]!.filter).toEqual([{ field: 'author', operator: 'in', value: ['1'] }])
  })

  test('the rows are labelled once for every copy, and marked as labelled', async () => {
    const batch = planNestedListBatch([copy([byAuthor('1')]), copy([byAuthor('2')])], app)!
    const { readAll } = recordingGate()
    const labelled: (readonly unknown[])[] = []
    const label = async (rows: readonly Readonly<Record<string, unknown>>[]) => {
      labelled.push(rows)
      return rows.map((row) =>
        row['id'] === 2 ? undefined : { author: `Author ${row['author']}` }
      )
    }
    const [first, second] = await Promise.all([
      batch('books', queryOf('1'), readAll, label),
      batch('books', queryOf('2'), readAll, label),
    ])
    expect(labelled).toHaveLength(1)
    expect(first!.rows[0]).toEqual({
      ...BOOKS[0]!,
      _display: { author: 'Author 1' },
      [LABELS_READ]: true,
    })
    expect(labelsRead(first!.rows)).toBe(true)
    // A row with no label carries none, and is still marked as read.
    expect(second!.rows).toEqual([{ ...BOOKS[1]!, [LABELS_READ]: true }])
    expect(labelsRead([BOOKS[0]!])).toBe(false)
  })

  test('an `in`, a many-to-many field or two differing conditions are not batched', () => {
    const inCopies = [1, 2].map((v) =>
      copy([{ field: 'author', operator: 'in', value: [String(v)] } as DataFilter])
    )
    expect(planNestedListBatch(inCopies, app)).toBeUndefined()
    const tagCopies = [1, 2].map((v) =>
      copy([{ field: 'tags', operator: 'eq', value: String(v) } as DataFilter])
    )
    expect(planNestedListBatch(tagCopies, app)).toBeUndefined()
    const twoDiffer = [1, 2].map((v) =>
      copy([
        byAuthor(String(v)),
        { field: 'title', operator: 'eq', value: String(v) } as DataFilter,
      ])
    )
    expect(planNestedListBatch(twoDiffer, app)).toBeUndefined()
  })

  test('a query the batch was not planned for is read on its own', async () => {
    const batch = planNestedListBatch([copy([byAuthor('1')]), copy([byAuthor('2')])], app)!
    const { asked, readAll } = recordingGate()
    const unsorted = { filter: [byAuthor('1')] }
    expect(await batch('books', unsorted, readAll)).toBeUndefined()
    expect(await batch('books', queryOf('3'), readAll)).toBeUndefined()
    expect(asked).toHaveLength(0)
  })

  test('rows that do not carry the column cannot be split, so every copy reads alone', async () => {
    const batch = planNestedListBatch([copy([byAuthor('1')]), copy([byAuthor('2')])], app)!
    expect(await batch('books', queryOf('1'), readWithoutAuthor)).toBeUndefined()
  })

  test('a copy reading every row asks the batched read for every row', async () => {
    const batch = planNestedListBatch([copy([byAuthor('1')]), copy([byAuthor('2')])], app)!
    const { asked, readAll } = recordingGate()
    await batch('books', queryOf('1'), readAll)
    expect(asked[0]!.pageSize).toBeUndefined()
  })

  test('one value holding more rows than every page needs makes each copy read its own', async () => {
    // Author 1 holds 50,000 books; each copy draws two.
    const shelf = Array.from({ length: 50_000 }, (_, i) => ({ id: i + 10, title: 'X', author: 1 }))
    const asked: CallerRowsQuery[] = []
    const readAll = async (query: CallerRowsQuery): Promise<CallerRows> => {
      asked.push(query)
      return { rows: shelf.slice(0, query.pageSize ?? shelf.length), total: 0 }
    }
    const batch = planNestedListBatch([copy([byAuthor('1')]), copy([byAuthor('2')])], app)!
    const [first, second] = await Promise.all([
      batch('books', queryOf('1', 2), readAll),
      batch('books', queryOf('2', 2), readAll),
    ])
    expect(first).toBeUndefined()
    expect(second).toBeUndefined()
    // One read, of five rows: never the 50,000.
    expect(asked.map((query) => query.pageSize)).toEqual([5])
  })

  test('a column read back as anything but one value cannot be split', async () => {
    const batch = planNestedListBatch([copy([byAuthor('1')]), copy([byAuthor('2')])], app)!
    expect(await batch('books', queryOf('1'), readAuthorAsObject)).toBeUndefined()
  })

  test('an integer field is batched when every value reads as the column does', async () => {
    const batch = planNestedListBatch([copy([byShelf(1)]), copy([byShelf('2')])], app)!
    const asked: CallerRowsQuery[] = []
    const readAll = async (query: CallerRowsQuery): Promise<CallerRows> => {
      asked.push(query)
      return {
        rows: [
          { id: 1, title: 'A', shelf: 1 },
          { id: 2, title: 'B', shelf: 2 },
        ],
        total: 0,
      }
    }
    const shelfQuery = (value: unknown): CallerRowsQuery => ({
      filter: [byShelf(value)],
      sort: [{ field: 'title', direction: 'asc' }],
    })
    const [first, second] = await Promise.all([
      batch('books', shelfQuery(1), readAll),
      batch('books', shelfQuery('2'), readAll),
    ])
    expect(asked).toHaveLength(1)
    expect(first?.rows).toEqual([{ id: 1, title: 'A', shelf: 1 }])
    expect(second?.rows).toEqual([{ id: 2, title: 'B', shelf: 2 }])
  })

  test('an integer value written otherwise than the column reads it, or a text field, is not batched', () => {
    expect(planNestedListBatch([on('shelf', '07'), on('shelf', '8')], app)).toBeUndefined()
    expect(planNestedListBatch([on('code', 'a'), on('code', 'b')], app)).toBeUndefined()
  })

  test('more values than one statement should bind are not batched', () => {
    const copies = Array.from({ length: 501 }, (_, i) => copy([byAuthor(String(i + 1))]))
    expect(planNestedListBatch(copies, app)).toBeUndefined()
    expect(planNestedListBatch(copies.slice(0, 500), app)).toBeDefined()
  })

  test('copies whose ids read 1 and "1" share one value; distinct ids never share rows', async () => {
    const batch = planNestedListBatch([copy([byAuthor(1)]), copy([byAuthor('2')])], app)!
    const { readAll } = recordingGate()
    expect((await batch('books', queryOf('1'), readAll))?.rows.map((row) => row['id'])).toEqual([
      1, 3, 4,
    ])
    expect((await batch('books', queryOf(2), readAll))?.rows.map((row) => row['id'])).toEqual([2])
  })
})
