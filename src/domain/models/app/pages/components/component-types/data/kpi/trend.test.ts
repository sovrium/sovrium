/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { KPITrendSchema, KPIComparisonPeriodSchema } from './trend'

describe('KPIComparisonPeriodSchema', () => {
  const decode = Schema.decodeUnknownSync(KPIComparisonPeriodSchema)

  test('accepts valid periods', () => {
    expect(decode('previousMonth')).toBe('previousMonth')
    expect(decode('previousYear')).toBe('previousYear')
  })

  test('rejects invalid period', () => {
    expect(() => decode('lastHour')).toThrow()
  })
})

describe('KPITrendSchema', () => {
  const decode = Schema.decodeUnknownSync(KPITrendSchema)

  test('accepts full trend', () => {
    const result = decode({
      comparisonPeriod: 'previousMonth',
      direction: 'up',
      changePercent: 12.5,
      color: 'green',
    })
    expect(result.direction).toBe('up')
    expect(result.changePercent).toBe(12.5)
  })

  test('accepts trend without color', () => {
    const result = decode({
      comparisonPeriod: 'previousWeek',
      direction: 'down',
      changePercent: 3.2,
    })
    expect(result.color).toBeUndefined()
  })

  test('rejects missing comparisonPeriod', () => {
    expect(() => decode({ direction: 'up', changePercent: 5 })).toThrow()
  })
})
