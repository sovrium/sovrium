/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { roundReportCount, roundedShares } from './report-rounding-service'

describe('roundReportCount', () => {
  test('keeps 0 at 0', () => {
    expect(roundReportCount(0)).toBe(0)
  })

  test('reads every count from 1 to 9 as 10', () => {
    expect(roundReportCount(1)).toBe(10)
    expect(roundReportCount(9)).toBe(10)
  })

  test('rounds any other count to the nearest 10, a half rounding up', () => {
    expect(roundReportCount(10)).toBe(10)
    expect(roundReportCount(14)).toBe(10)
    expect(roundReportCount(15)).toBe(20)
    expect(roundReportCount(16)).toBe(20)
    expect(roundReportCount(26)).toBe(30)
  })
})

describe('roundedShares', () => {
  test('computes each share over the sum of the rounded counts', () => {
    const { entries, total } = roundedShares([
      { name: 'desktop', count: 26, percentage: 86.67 },
      { name: 'mobile', count: 4, percentage: 13.33 },
    ])
    expect(entries).toEqual([
      { name: 'desktop', count: 30, percentage: 75 },
      { name: 'mobile', count: 10, percentage: 25 },
    ])
    expect(total).toBe(40)
  })

  test('answers an empty breakdown with a zero total', () => {
    expect(roundedShares([])).toEqual({ entries: [], total: 0 })
  })
})
