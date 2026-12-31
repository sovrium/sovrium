/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  binIndexRange,
  binLowerBound,
  binName,
  countBinPlan,
  readBinCut,
  widthBinPlan,
} from './aggregate-bins-service'

describe('aggregate bins', () => {
  test('names a range by its rounded lower bound', () => {
    expect(binName(3 * 0.1)).toBe('0.3')
    expect(binName(-50)).toBe('-50')
    expect(binName(1000)).toBe('1000')
    expect(binName(-0)).toBe('0')
  })

  test('a cut by width spans the held ranges and starts on a multiple of the width', () => {
    const plan = widthBinPlan(50)
    const range = binIndexRange(plan, [-1, 0, 1, 3])
    expect(range).toEqual({ first: -1, last: 3 })
    expect(binLowerBound(plan, -1)).toBe(-50)
  })

  test('a cut by width over no value answers no range', () => {
    expect(binIndexRange(widthBinPlan(50), [])).toBeUndefined()
  })

  test('a cut by count answers every range from the smallest value', () => {
    const plan = countBinPlan(4, -20, 180)
    expect(plan).toEqual({ origin: -20, divisor: 50, lastIndex: 3, width: 50 })
    expect(binIndexRange(plan, [0, 3])).toEqual({ first: 0, last: 3 })
    expect(binLowerBound(plan, 2)).toBe(80)
  })

  test('a cut by count over equal values is one range of width 0', () => {
    const plan = countBinPlan(10, 7, 7)
    expect(plan.width).toBe(0)
    expect(binIndexRange(plan, [0])).toEqual({ first: 0, last: 0 })
    expect(binLowerBound(plan, 0)).toBe(7)
  })

  test('reads the two parameters and refuses what cannot be cut', () => {
    expect(readBinCut({})).toBeUndefined()
    expect(readBinCut({ binWidth: '0.1' })).toEqual({ width: 0.1 })
    expect(readBinCut({ binCount: '4' })).toEqual({ count: 4 })
    expect(readBinCut({ binWidth: '0' })).toHaveProperty('refusal')
    expect(readBinCut({ binCount: '101' })).toHaveProperty('refusal')
    expect(readBinCut({ binCount: '2.5' })).toHaveProperty('refusal')
    expect(readBinCut({ binWidth: '5', binCount: '4' })).toHaveProperty('refusal')
  })
})
