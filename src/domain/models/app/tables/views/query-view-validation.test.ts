/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { queryViewReadRefusal, validateQueryViews } from './query-view-validation'

const QUERY = 'SELECT status, COUNT(*) AS orders FROM orders GROUP BY status'

const GRANT_REFUSAL =
  'View "totals" of table "orders": a view written as a query is never served as records, so it takes no permissions and cannot be public. Remove permissions, or describe the view with fields, filters and sorts instead.'

const FEED_REFUSAL =
  'View "totals" of table "orders": a view written as a query is never served as records, so it cannot be published as a feed. Remove feed, or describe the view with fields, filters and sorts instead.'

describe('validateQueryViews', () => {
  test('a view written as a query with no grant and no feed passes', () => {
    expect(validateQueryViews('orders', [{ id: 'totals', query: QUERY }])).toBeUndefined()
  })

  test('a grant of any shape on a view written as a query is refused with one sentence', () => {
    for (const permissions of [{ read: ['member'] }, { read: 'all' }, { public: true }]) {
      expect(validateQueryViews('orders', [{ id: 'totals', query: QUERY, permissions }])).toEqual({
        message: GRANT_REFUSAL,
        path: ['views'],
      })
    }
  })

  test('a feed on a view written as a query is refused', () => {
    const feed = { readAs: 'feeds@example.com', key: '$env.FEED_KEY' }
    expect(validateQueryViews('orders', [{ id: 'totals', query: QUERY, feed }])?.message).toBe(
      FEED_REFUSAL
    )
  })

  test('a described view keeps its grant and its feed', () => {
    const view = { id: 'open', permissions: { public: true }, feed: { readAs: 'a@b.c' } }
    expect(validateQueryViews('orders', [view])).toBeUndefined()
  })
})

describe('queryViewReadRefusal', () => {
  test('names the path, the view and its table, and what to bind instead', () => {
    expect(queryViewReadRefusal('table.dataSource.view', 'totals', 'orders')).toBe(
      "table.dataSource.view: the view 'totals' of table 'orders' is written as a query, which is never served as records. Bind the table directly, or a view described by fields, filters and sorts, instead."
    )
  })
})
