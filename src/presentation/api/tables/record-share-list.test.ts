/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { fieldsNamedBy, fieldsSortedBy, sharedConditions } from './record-share-list'
import type { FilterStructure } from './row-level-read-helpers'

/** A stand-in search: one `contains` per shown field, in name order. */
const searchOver = (shown: ReadonlySet<string>): FilterStructure => ({
  and: [
    {
      or: [...shown].sort().map((field) => ({ field, operator: 'contains', value: 'Spring' })),
    },
  ],
})

describe('fieldsNamedBy', () => {
  test('names every leaf of nested and/or groups', () => {
    const filter = {
      and: [
        { field: 'title', operator: 'contains', value: 'a' },
        { or: [{ field: 'amount', operator: 'equals', value: 1 }, { and: [{ field: 'stage' }] }] },
      ],
    }
    expect(fieldsNamedBy(filter)).toEqual(['title', 'amount', 'stage'])
  })
})

describe('fieldsSortedBy', () => {
  test('reads both sort spellings', () => {
    expect(fieldsSortedBy('title:asc,-amount')).toEqual(['title', 'amount'])
    expect(fieldsSortedBy(undefined)).toEqual([])
  })
})

describe('sharedConditions', () => {
  const offered = [
    { id: '1', shown: new Set(['title', 'amount']) },
    { id: '2', shown: new Set(['amount', 'title']) },
    { id: '3', shown: new Set(['title']) },
  ]

  test('without a search, each group is listed by its ids alone', () => {
    expect(sharedConditions(offered, undefined)).toEqual([
      { field: 'id', operator: 'in', value: ['1', '2'] },
      { field: 'id', operator: 'in', value: ['3'] },
    ])
  })

  test('with a search, each group is searched over the fields its share shows, and only those', () => {
    expect(sharedConditions(offered, searchOver)).toEqual([
      {
        and: [
          { field: 'id', operator: 'in', value: ['1', '2'] },
          {
            or: [
              { field: 'amount', operator: 'contains', value: 'Spring' },
              { field: 'title', operator: 'contains', value: 'Spring' },
            ],
          },
        ],
      },
      {
        and: [
          { field: 'id', operator: 'in', value: ['3'] },
          { or: [{ field: 'title', operator: 'contains', value: 'Spring' }] },
        ],
      },
    ])
  })

  test('a share showing no searchable field matches nothing on a search', () => {
    const none = sharedConditions([{ id: '4', shown: new Set() }], searchOver)
    expect(none).toEqual([{ and: [{ field: 'id', operator: 'in', value: ['4'] }, { or: [] }] }])
  })
})
