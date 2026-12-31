/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { sheetSize, sheetSizeOfRuns, sheetSizeRefusal } from './sheet-size-service'

describe('sheetSizeOfRuns', () => {
  test('a 3,000-wide header over 3,000 one-cell rows counts 9,003,000 cells', () => {
    expect(
      sheetSizeOfRuns([
        { width: 3000, repeat: 1 },
        { width: 1, repeat: 3000 },
      ])
    ).toEqual({ rows: 3001, widest: 3000, cells: 9_003_000 })
  })

  test('an empty sheet holds nothing', () => {
    expect(sheetSizeOfRuns([])).toEqual({ rows: 0, widest: 0, cells: 0 })
  })
})

describe('sheetSizeRefusal', () => {
  test('1,001 one-cell rows under a 10,000-wide header is refused for its width', () => {
    const size = sheetSizeOfRuns([
      { width: 10_000, repeat: 1 },
      { width: 1, repeat: 1001 },
    ])
    expect(sheetSizeRefusal(size)).toBe('a row holds more than 1,000 columns')
  })

  test('past ten million cells is refused naming the limit', () => {
    expect(sheetSizeRefusal(sheetSize(10_002, 1000))).toBe(
      'its rows times its widest row pass 10,000,000 cells'
    )
  })

  test('exactly the limits fit', () => {
    expect(sheetSizeRefusal(sheetSize(10_000, 1000))).toBeUndefined()
    expect(sheetSizeRefusal(sheetSize(1, 1000))).toBeUndefined()
  })
})
