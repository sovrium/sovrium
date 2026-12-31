/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { planLinkTableSplits } from './link-table-splits'
import type { Table } from '@/domain/models/app/tables'

const link = (id: number, name: string) => ({
  id,
  name,
  type: 'relationship',
  relatedTable: 'sources',
  relationType: 'many-to-many',
})

/** `articles` with one many-to-many field to `sources` per field given. */
const articles = (...fields: ReturnType<typeof link>[]) =>
  ({ id: 2, name: 'articles', fields }) as unknown as Table
const sources = { id: 1, name: 'sources', fields: [] } as unknown as Table

/** A stored schema whose `articles` declared `fields`. */
const storedWith = (...fields: ReturnType<typeof link>[]) => ({
  tables: [{ id: 2, name: 'articles', fields }],
})

describe('planLinkTableSplits', () => {
  test('a second field moves the links of the first, found by id, to its own table', () => {
    const [split, ...rest] = planLinkTableSplits(
      [sources, articles(link(2, 'cited'), link(3, 'featured'))],
      new Set(['articles', 'sources', 'articles_sources']),
      storedWith(link(2, 'source')),
      'postgres'
    )
    expect(rest).toEqual([])
    expect(split?.from).toBe('articles_sources')
    expect(split?.to).toEqual(['articles_sources_cited'])
    expect(split?.review).toBeUndefined()
    expect(split?.statements[0]).toBe(
      'ALTER TABLE articles_sources RENAME TO articles_sources_cited'
    )
  })

  test('a table two stored fields shared is copied to each, dropped, and named for review', () => {
    const [split] = planLinkTableSplits(
      [sources, articles(link(2, 'source'), link(3, 'featured'))],
      new Set(['articles', 'sources', 'articles_sources']),
      storedWith(link(2, 'source'), link(3, 'featured')),
      'postgres'
    )
    expect(split?.to).toEqual(['articles_sources_source', 'articles_sources_featured'])
    expect(split?.review).toEqual({ table: 'articles', fields: ['source', 'featured'] })
    expect(split?.statements.at(-1)).toBe('DROP TABLE articles_sources')
    expect(split?.statements.filter((s) => s.startsWith('INSERT INTO'))).toHaveLength(2)
  })

  test('with no stored schema the links are copied to every field', () => {
    const [split] = planLinkTableSplits(
      [sources, articles(link(2, 'source'), link(3, 'featured'))],
      new Set(['articles_sources']),
      undefined,
      'postgres'
    )
    expect(split?.review?.fields).toEqual(['source', 'featured'])
  })

  test('nothing moves when every field already has its own table, or when one field stands alone', () => {
    expect(
      planLinkTableSplits(
        [sources, articles(link(2, 'source'), link(3, 'featured'))],
        new Set(['articles_sources_source', 'articles_sources_featured']),
        storedWith(link(2, 'source'), link(3, 'featured')),
        'postgres'
      )
    ).toEqual([])
    expect(
      planLinkTableSplits(
        [sources, articles(link(2, 'source'))],
        new Set(['articles_sources']),
        storedWith(link(2, 'source')),
        'postgres'
      )
    ).toEqual([])
  })

  test('a field left alone moves its own table back to the name of the two tables', () => {
    const [split] = planLinkTableSplits(
      [sources, articles(link(2, 'source'))],
      new Set(['articles_sources_source', 'articles_sources_featured']),
      storedWith(link(2, 'source'), link(3, 'featured')),
      'postgres'
    )
    expect(split?.from).toBe('articles_sources_source')
    expect(split?.to).toEqual(['articles_sources'])
  })

  test('a field renamed under its id beside a sibling moves its own table to its new name', () => {
    const [split, ...rest] = planLinkTableSplits(
      [sources, articles(link(2, 'source'), link(3, 'highlighted'))],
      new Set(['articles_sources_source', 'articles_sources_featured']),
      storedWith(link(2, 'source'), link(3, 'featured')),
      'postgres'
    )
    expect(rest).toEqual([])
    expect(split?.from).toBe('articles_sources_featured')
    expect(split?.to).toEqual(['articles_sources_highlighted'])
    expect(split?.review).toBeUndefined()
    expect(split?.statements[0]).toBe(
      'ALTER TABLE articles_sources_featured RENAME TO articles_sources_highlighted'
    )
  })

  test('a field renamed and left alone on the same start moves back from its stored name', () => {
    const [split] = planLinkTableSplits(
      [sources, articles(link(3, 'highlighted'))],
      new Set(['articles_sources_source', 'articles_sources_featured']),
      storedWith(link(2, 'source'), link(3, 'featured')),
      'postgres'
    )
    expect(split?.from).toBe('articles_sources_featured')
    expect(split?.to).toEqual(['articles_sources'])
  })

  test('a link table PostgreSQL listed under its first 63 characters is found under them', () => {
    const long = 'a_field_name_long_enough_to_push_the_link_table_past_the_limit'
    const [split] = planLinkTableSplits(
      [sources, articles(link(2, long))],
      new Set([`articles_sources_${long}`.slice(0, 63), 'articles_sources_featured']),
      storedWith(link(2, long), link(3, 'featured')),
      'postgres'
    )
    expect(split?.from).toBe(`articles_sources_${long}`)
    expect(split?.to).toEqual(['articles_sources'])
  })
})
