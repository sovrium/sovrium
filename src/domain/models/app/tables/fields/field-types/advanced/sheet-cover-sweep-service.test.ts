/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { coveredCellOf } from './sheet-cover-sweep-service'
import { keyOf } from './sheet-working-copy-service'

const counter = () => ({ operations: 0, entries: 0 })

describe('coveredCellOf', () => {
  test('finds the merge covering a written cell, never its top-left cell', () => {
    const merges = [{ top: 1, bottom: 2, left: 2, right: 3 }]
    expect(coveredCellOf(merges, [keyOf(1, 2)])).toBeUndefined()
    expect(coveredCellOf(merges, [keyOf(1, 1), keyOf(2, 3)])?.merge).toEqual(merges[0])
  })

  test('takes each merge into its slot once: 5000 one-column merges over rows 1 to 1000, 10000 cells written', () => {
    const merges = Array.from({ length: 5000 }, (_merge, column) => ({
      top: 1,
      bottom: 1000,
      left: column + 1,
      right: column + 1,
    }))
    const keys = Array.from({ length: 10_000 }, (_cell, at) => keyOf(1, 5001 + (at % 1000)))
    const counted = counter()
    expect(coveredCellOf(merges, keys, counted)).toBeUndefined()
    expect(counted.entries).toBe(5000)
    expect(coveredCellOf(merges, [keyOf(2, 7)])?.merge).toEqual(merges[6])
  })

  test('a staircase of 5000 merges and 10000 cells costs at most (2 × 5000 + 10000) × (⌈log₂ 5000⌉ + 1) operations', () => {
    // Merge i is one column at 5001 - i, rows i to 10000: each enters left of every merge already in.
    const merges = Array.from({ length: 5000 }, (_merge, at) => ({
      top: at + 1,
      bottom: 10_000,
      left: 5000 - at,
      right: 5000 - at,
    }))
    const keys = Array.from({ length: 10_000 }, (_cell, at) =>
      keyOf(5000 + (at % 5000), 5001 + (at % 3))
    )
    const counted = counter()
    expect(coveredCellOf(merges, keys, counted)).toBeUndefined()
    expect(counted.entries).toBe(5000)
    expect(counted.operations).toBeLessThanOrEqual(
      (2 * 5000 + 10_000) * (Math.ceil(Math.log2(5000)) + 1)
    )
  })
})
