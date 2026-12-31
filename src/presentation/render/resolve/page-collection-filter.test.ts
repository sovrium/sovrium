/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { recordMatchesCollectionFilter } from './page-collection-filter'
import type { DataFilter } from '@/domain/models/app/pages/components/data-source'

const tables = [
  {
    name: 'posts',
    fields: [
      { name: 'slug', type: 'single-line-text' },
      { name: 'published', type: 'checkbox' },
    ],
  },
]

const collectionOf = (filter: readonly DataFilter[]) => ({ table: 'posts', filter })
const published = (value: unknown) =>
  collectionOf([{ field: 'published', operator: 'eq', value } as DataFilter])

/** The collection whose `slug` compares by `operator` with a two-value list. */
const status = (operator: 'eq' | 'neq') =>
  collectionOf([{ field: 'slug', operator, value: ['done', 'archived'] } as DataFilter])

describe('recordMatchesCollectionFilter', () => {
  test('reads a SQLite 1 / 0 checkbox against a boolean literal', () => {
    expect(recordMatchesCollectionFilter({ published: 1 }, published(true), { tables })).toBe(true)
    expect(recordMatchesCollectionFilter({ published: 0 }, published(true), { tables })).toBe(false)
  })

  test('reads an integer literal against a PostgreSQL boolean', () => {
    expect(recordMatchesCollectionFilter({ published: true }, published(1), { tables })).toBe(true)
    expect(recordMatchesCollectionFilter({ published: false }, published(1), { tables })).toBe(
      false
    )
  })

  test('passes every record when the collection declares no filter', () => {
    expect(recordMatchesCollectionFilter({ published: 0 }, { table: 'posts' }, { tables })).toBe(
      true
    )
  })

  test('compares as written when the table is unknown', () => {
    expect(recordMatchesCollectionFilter({ published: 1 }, published(true), undefined)).toBe(false)
  })

  test('reads a list under eq as "any of" it and under neq as "none of" it, no value left out', () => {
    expect(recordMatchesCollectionFilter({ slug: 'done' }, status('eq'), { tables })).toBe(true)
    expect(recordMatchesCollectionFilter({ slug: 'todo' }, status('eq'), { tables })).toBe(false)
    expect(recordMatchesCollectionFilter({ slug: 'todo' }, status('neq'), { tables })).toBe(true)
    expect(recordMatchesCollectionFilter({ slug: 'done' }, status('neq'), { tables })).toBe(false)
    expect(recordMatchesCollectionFilter({ slug: null }, status('neq'), { tables })).toBe(false)
    expect(recordMatchesCollectionFilter({}, status('neq'), { tables })).toBe(false)
  })

  test('keeps the empty text under a neq list unless the list names it', () => {
    expect(recordMatchesCollectionFilter({ slug: '' }, status('neq'), { tables })).toBe(true)
    const namingEmpty = collectionOf([
      { field: 'slug', operator: 'neq', value: ['done', ''] } as DataFilter,
    ])
    expect(recordMatchesCollectionFilter({ slug: '' }, namingEmpty, { tables })).toBe(false)
  })

  test('leaves out a record holding no value under a single neq, and keeps the empty text', () => {
    const notDone = collectionOf([{ field: 'slug', operator: 'neq', value: 'done' } as DataFilter])
    expect(recordMatchesCollectionFilter({ slug: 'todo' }, notDone, { tables })).toBe(true)
    expect(recordMatchesCollectionFilter({ slug: 'done' }, notDone, { tables })).toBe(false)
    expect(recordMatchesCollectionFilter({ slug: null }, notDone, { tables })).toBe(false)
    expect(recordMatchesCollectionFilter({}, notDone, { tables })).toBe(false)
    expect(recordMatchesCollectionFilter({ slug: '' }, notDone, { tables })).toBe(true)
  })

  test('drops a missing member of a list: it names no record holding no value', () => {
    // A missing member is what the engine may resolve, never what a config
    // writes, so `DataFilter` does not admit one: cast through `unknown`.
    const anyOf = collectionOf([
      { field: 'slug', operator: 'eq', value: [null] } as unknown as DataFilter,
    ])
    const noneOf = collectionOf([
      { field: 'slug', operator: 'neq', value: [null] } as unknown as DataFilter,
    ])
    expect(recordMatchesCollectionFilter({ slug: null }, anyOf, { tables })).toBe(false)
    expect(recordMatchesCollectionFilter({ slug: '' }, noneOf, { tables })).toBe(true)
    expect(recordMatchesCollectionFilter({ slug: null }, noneOf, { tables })).toBe(false)
  })
})

describe('recordMatchesCollectionFilter on a field holding several values', () => {
  const articles = [
    {
      name: 'articles',
      fields: [
        { name: 'topics', type: 'multi-select' },
        { name: 'reviewers', type: 'user', allowMultiple: true },
        {
          name: 'labels',
          type: 'relationship',
          relatedTable: 'labels',
          relationType: 'many-to-many',
        },
      ],
    },
  ]
  const passes = (
    record: Readonly<Record<string, unknown>>,
    condition: { readonly field: string; readonly operator: string; readonly value: unknown },
    linksJudged?: true
  ) =>
    recordMatchesCollectionFilter(
      record,
      { table: 'articles', filter: [condition as DataFilter] },
      { tables: articles },
      linksJudged === undefined ? undefined : { linksJudged }
    )

  test.each([
    ['a PostgreSQL array', ['law', 'tax'], ['tax'], []],
    ['SQLite JSON text', '["law","tax"]', '["tax"]', '[]'],
  ])('%s: neq leaves out a list holding the value, and an empty one', (_, both, other, none) => {
    const notLaw = { field: 'topics', operator: 'neq', value: 'law' }
    expect(passes({ topics: both }, notLaw)).toBe(false)
    expect(passes({ topics: other }, notLaw)).toBe(true)
    expect(passes({ topics: none }, notLaw)).toBe(false)
    expect(passes({ topics: null }, notLaw)).toBe(false)
  })

  test('eq and in keep a list holding one of the values', () => {
    const law = { field: 'topics', operator: 'eq', value: 'law' }
    expect(passes({ topics: '["law","tax"]' }, law)).toBe(true)
    expect(passes({ topics: '["tax"]' }, law)).toBe(false)
    const either = { field: 'topics', operator: 'in', value: ['law', 'arts'] }
    expect(passes({ topics: ['tax', 'arts'] }, either)).toBe(true)
  })

  test('a single-select turned multi-select still holds the text it stored', () => {
    expect(passes({ topics: 'law' }, { field: 'topics', operator: 'neq', value: 'law' })).toBe(
      false
    )
  })

  test('several people compare by each of them', () => {
    const notAda = { field: 'reviewers', operator: 'neq', value: 'ada' }
    expect(passes({ reviewers: ['ada', 'bob'] }, notAda)).toBe(false)
    expect(passes({ reviewers: ['bob'] }, notAda)).toBe(true)
  })

  test('a preview is shown whatever the filter says', () => {
    const law = { field: 'topics', operator: 'neq', value: 'law' } as unknown as DataFilter
    const collection = { table: 'articles', filter: [law] }
    const context = { tables: articles }
    const shown = recordMatchesCollectionFilter({ topics: ['law'] }, collection, context, {
      bypassFilter: true,
    })
    expect(shown).toBe(true)
  })

  test('links are not on the record: kept only when the caller asks the list about them', () => {
    const notFive = { field: 'labels', operator: 'neq', value: 5 }
    expect(passes({ id: 1 }, notFive)).toBe(false)
    expect(passes({ id: 1 }, notFive, true)).toBe(true)
  })
})
