/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  LIST_MEMBER_OPERATOR,
  LIST_NON_MEMBER_OPERATOR,
} from '@/domain/kernel/matching/held-values'
import { LINKED_RECORDS_OPERATOR, linkedIdsByRelatedTable } from './linked-records-filter-service'
import {
  linkEndsOf,
  storedLinksAsLists,
  storedLinksConditionOf,
  storedLinksValueOf,
  withStoredLinksConditions,
} from './stored-links-filter-service'

const articles = {
  name: 'articles',
  fields: [
    { name: 'title', type: 'single-line-text' },
    { name: 'author', type: 'relationship', relationType: 'many-to-one', relatedTable: 'people' },
    { name: 'labels', type: 'relationship', relationType: 'many-to-many', relatedTable: 'labels' },
  ],
}
const ends = { sourceTable: 'articles', relatedTable: 'labels', linkTable: 'articles_labels' }

describe('linkEndsOf', () => {
  test('names the tables of a many-to-many field, and of no other', () => {
    expect(linkEndsOf(articles, 'labels')).toEqual(ends)
    expect(linkEndsOf(articles, 'author')).toBeUndefined()
    expect(linkEndsOf(articles, 'missing')).toBeUndefined()
  })
})

describe('storedLinksValueOf', () => {
  test('equals and in read any of the ids, notEquals and notIn none of them', () => {
    expect(storedLinksValueOf(ends, 'equals', 3)).toEqual({
      operator: 'in',
      ...ends,
      ids: ['3'],
      stored: true,
    })
    expect(storedLinksValueOf(ends, 'neq', ['3', '4'])).toEqual({
      operator: 'notIn',
      ...ends,
      ids: ['3', '4'],
      stored: true,
    })
  })

  test('a value nothing compares with keeps no record, whatever the operator', () => {
    const none = { operator: 'in', ...ends, ids: [], stored: true } as const
    expect(storedLinksValueOf(ends, 'notEquals', null)).toEqual(none)
    expect(storedLinksValueOf(ends, 'equals', { id: 3 })).toEqual(none)
  })

  test('an operator comparing no ids is not read', () => {
    expect(storedLinksValueOf(ends, 'isEmpty', undefined)).toBeUndefined()
    expect(storedLinksValueOf(ends, 'contains', '3')).toBeUndefined()
  })
})

describe('withStoredLinksConditions', () => {
  test('rewrites the conditions on a many-to-many field, at any depth', () => {
    const title = { field: 'title', operator: 'equals', value: 'Guide' }
    const filter = { and: [title, { or: [{ field: 'labels', operator: 'notIn', value: ['3'] }] }] }
    expect(withStoredLinksConditions<unknown>(filter, articles)).toEqual({
      and: [
        title,
        {
          or: [
            {
              field: 'labels',
              operator: LINKED_RECORDS_OPERATOR,
              value: { operator: 'notIn', ...ends, ids: ['3'], stored: true },
            },
          ],
        },
      ],
    })
  })

  test('a condition carrying no value restricts nothing, as on any field', () => {
    const condition = { field: 'labels', operator: 'equals' }
    expect(storedLinksConditionOf(condition, articles)).toBeUndefined()
  })

  test('the links a reader may read never narrow it: it is the same for everyone', () => {
    const filter = withStoredLinksConditions<unknown>(
      { field: 'labels', operator: 'equals', value: '3' },
      articles
    )
    expect(linkedIdsByRelatedTable(filter).size).toBe(0)
  })
})

describe('storedLinksAsLists', () => {
  test('reads each link condition as membership of the linked ids, and names the fields', () => {
    const title = { field: 'title', operator: 'equals', value: 'Guide' }
    const read = (operator: string) =>
      storedLinksAsLists(
        withStoredLinksConditions<unknown>(
          { and: [title, { field: 'labels', operator, value: '3' }] },
          articles
        )
      )
    expect(read('equals')).toEqual({
      filter: { and: [title, { field: 'labels', operator: LIST_MEMBER_OPERATOR, value: ['3'] }] },
      linkFields: ['labels'],
    })
    expect(read('notEquals').filter).toEqual({
      and: [title, { field: 'labels', operator: LIST_NON_MEMBER_OPERATOR, value: ['3'] }],
    })
  })

  test('a filter comparing no link is unchanged and names no field', () => {
    const filter = { field: 'title', operator: 'equals', value: 'Guide' }
    expect(storedLinksAsLists(filter)).toEqual({ filter, linkFields: [] })
  })
})
