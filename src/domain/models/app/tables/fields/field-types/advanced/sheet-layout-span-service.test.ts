/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  undrawnLinesOf,
  withSize,
  withSpanAdded,
  withSpanRemoved,
} from './sheet-layout-span-service'

describe('spans of hidden lines', () => {
  test('hiding rows 3–4 then 5–6 leaves one span; showing row 4 cuts it in two', () => {
    const hidden = withSpanAdded(withSpanAdded([], 3, 2), 5, 2)
    expect(hidden).toEqual([{ from: 3, count: 4 }])
    expect(withSpanRemoved(hidden, 4, 1)).toEqual([
      { from: 3, count: 1 },
      { from: 5, count: 2 },
    ])
  })

  test('a span is placed by a binary search: at most ⌈log₂ 1000⌉ + 2 comparisons among 1000 spans', () => {
    const spans = Array.from({ length: 1000 }, (_span, index) => ({
      from: index * 3 + 1,
      count: 1,
    }))
    const counter = { comparisons: 0 }
    const added = withSpanAdded(spans, 1500, 1, counter)
    expect(added).toHaveLength(1000)
    expect(counter.comparisons).toBeLessThanOrEqual(Math.ceil(Math.log2(1000)) + 2)
  })
})

describe('sizes', () => {
  test('columns B and C at 150 make one span; C back to the default leaves B alone', () => {
    const sized = withSize(withSize([], 2, 1, 150), 3, 1, 150)
    expect(sized).toEqual([{ from: 2, count: 2, size: 150 }])
    expect(withSize(sized, 3, 1, null)).toEqual([{ from: 2, count: 1, size: 150 }])
  })
})

describe('undrawn lines', () => {
  test('a collapsed group draws its lines as hidden, counted once with the hidden spans', () => {
    expect(
      undrawnLinesOf({
        frozen: 0,
        hidden: [{ from: 3, count: 2 }],
        groups: [{ from: 2, count: 4, collapsed: true }],
        sizes: [],
      })
    ).toBe(4)
  })
})
