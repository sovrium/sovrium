/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SparklineDateIntervalSchema, KPISparklineSchema } from './sparkline'

describe('SparklineDateIntervalSchema', () => {
  const decode = Schema.decodeUnknownSync(SparklineDateIntervalSchema)

  test('accepts valid intervals', () => {
    expect(decode('day')).toBe('day')
    expect(decode('week')).toBe('week')
    expect(decode('month')).toBe('month')
  })

  test('accepts the sub-day buckets', () => {
    expect(decode('hour')).toBe('hour')
    expect(decode('minute')).toBe('minute')
  })

  test('rejects invalid interval', () => {
    expect(() => decode('year')).toThrow()
    expect(() => decode('second')).toThrow()
  })
})

describe('KPISparklineSchema', () => {
  const decode = Schema.decodeUnknownSync(KPISparklineSchema)

  test('accepts valid config', () => {
    const result = decode({
      field: 'amount',
      groupBy: 'createdAt',
      interval: 'day',
      days: 30,
    })
    expect(result.field).toBe('amount')
    expect(result.days).toBe(30)
  })

  test('rejects days <= 0', () => {
    expect(() =>
      decode({ field: 'amount', groupBy: 'createdAt', interval: 'day', days: 0 })
    ).toThrow()
  })

  test('rejects non-integer days', () => {
    expect(() =>
      decode({ field: 'amount', groupBy: 'createdAt', interval: 'day', days: 7.5 })
    ).toThrow()
  })
})
