/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { insertGroups } from './batch-insert'

describe('insertGroups', () => {
  test('a batch whose rows write the same columns is one group, whatever its size', () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({ item: `line ${i}`, quantity: i }))
    const groups = insertGroups(rows)
    expect(groups).toHaveLength(1)
    expect(groups[0]?.columns).toEqual(['item', 'quantity'])
    expect(groups[0]?.rows).toHaveLength(100)
  })

  test('the same columns given in another key order still join the group', () => {
    const groups = insertGroups([
      { item: 'a', quantity: 1 },
      { quantity: 2, item: 'b' },
    ])
    expect(groups).toHaveLength(1)
  })

  test('a value that is undefined is not written, as on a single create', () => {
    const groups = insertGroups([{ item: 'a', note: undefined }, { item: 'b' }])
    expect(groups).toHaveLength(1)
    expect(groups[0]?.columns).toEqual(['item'])
  })

  test('only consecutive rows join, so the insertion order is the batch order', () => {
    const groups = insertGroups([{ item: 'a' }, { item: 'b', quantity: 2 }, { item: 'c' }])
    expect(groups.map((group) => group.rows.map((row) => row['item']))).toEqual([
      ['a'],
      ['b'],
      ['c'],
    ])
  })

  test('a row writing no column stands alone', () => {
    const groups = insertGroups([{}, {}])
    expect(groups).toHaveLength(2)
    expect(groups.every((group) => group.columns.length === 0)).toBe(true)
  })

  test('a group never carries more than 500 rows', () => {
    const groups = insertGroups(Array.from({ length: 1000 }, (_, i) => ({ item: `line ${i}` })))
    expect(groups.map((group) => group.rows.length)).toEqual([500, 500])
  })

  test('a wide row cuts the group under the bound-value limit of both engines', () => {
    const wide = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`c${i}`, i]))
    const groups = insertGroups(Array.from({ length: 1000 }, () => wide))
    expect(groups.every((group) => group.rows.length * group.columns.length <= 30_000)).toBe(true)
    expect(groups.reduce((sum, group) => sum + group.rows.length, 0)).toBe(1000)
  })
})
