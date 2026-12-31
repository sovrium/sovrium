/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { alignLists, firstDifference, sameTree, valueAt } from './ref-tree-compare'

describe('alignLists', () => {
  test('pairs equal items, then items of one key, then by order', () => {
    const a = { key: 'a', v: 1 }
    const b = { key: 'b', v: 1 }
    expect(alignLists([a, b], [b, { key: 'a', v: 2 }]).toSorted()).toEqual([
      [0, 1],
      [1, 0],
    ])
    expect(alignLists(['x'], ['y'])).toEqual([[0, 0]])
  })
})

describe('tree comparison', () => {
  test('sameTree ignores key order', () => {
    expect(sameTree({ a: 1, b: [1, 2] }, { b: [1, 2], a: 1 })).toBe(true)
    expect(sameTree([1, 2], [2, 1])).toBe(false)
  })

  test('firstDifference names the first differing position', () => {
    expect(firstDifference({ a: { b: 1, c: 2 } }, { a: { b: 1, c: 3 } })).toEqual(['a', 'c'])
    expect(firstDifference(1, 1)).toBeUndefined()
  })

  test('valueAt reads a position', () => {
    expect(valueAt({ a: [{ b: 2 }] }, ['a', 0, 'b'])).toBe(2)
    expect(valueAt({ a: 1 }, ['x', 'y'])).toBeUndefined()
  })
})
