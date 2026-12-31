/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { caseOf, inTable, tableOf } from './linear-pattern-characters'

describe('caseOf', () => {
  test('folds a character as upper case, then lower case, one code point each way', () => {
    expect(caseOf('ſ'.codePointAt(0)!)).toEqual({ cp: 0x01_7f, upper: 0x53, fold: 0x73 })
    expect(caseOf(0x21_2a).fold).toBe(0x6b)
    expect(caseOf('ß'.codePointAt(0)!).upper).toBe(0xdf)
    expect(caseOf(0x01_31)).toEqual({ cp: 0x01_31, upper: 0x01_31, fold: 0x01_31 })
  })
})

describe('a range table', () => {
  test('joins touching ranges and finds a code point in at most ⌈log₂(r + 1)⌉ comparisons', () => {
    const table = tableOf([
      [20, 29],
      [0, 9],
      [10, 12],
      [40, 49],
    ])
    expect([...table]).toEqual([0, 12, 20, 29, 40, 49])
    for (const [cp, inside] of [
      [5, true],
      [15, false],
      [29, true],
      [41, true],
      [50, false],
    ] as const) {
      const counter = { comparisons: 0 }
      expect(inTable(table, cp, counter)).toBe(inside)
      expect(counter.comparisons).toBeLessThanOrEqual(2)
    }
  })
})
