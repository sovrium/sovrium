/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AxisFormatSchema, AxisScaleSchema, ChartAxisSchema } from './axis'

describe('AxisFormatSchema', () => {
  const decode = Schema.decodeUnknownSync(AxisFormatSchema)

  test('accepts valid formats', () => {
    expect(decode('date')).toBe('date')
    expect(decode('currency')).toBe('currency')
    expect(decode('number')).toBe('number')
    expect(decode('percent')).toBe('percent')
  })

  test('rejects invalid format', () => {
    expect(() => decode('text')).toThrow()
  })
})

describe('AxisScaleSchema', () => {
  const decode = Schema.decodeUnknownSync(AxisScaleSchema)

  test('accepts valid scales', () => {
    expect(decode('linear')).toBe('linear')
    expect(decode('logarithmic')).toBe('logarithmic')
  })

  test('rejects invalid scale', () => {
    expect(() => decode('exponential')).toThrow()
  })
})

describe('ChartAxisSchema', () => {
  const decode = Schema.decodeUnknownSync(ChartAxisSchema)

  test('accepts minimal axis', () => {
    const result = decode({ field: 'month' })
    expect(result.field).toBe('month')
  })

  test('accepts full axis config', () => {
    const result = decode({
      field: 'revenue',
      label: 'Revenue ($)',
      format: 'currency',
      scale: 'linear',
      gridLines: true,
    })
    expect(result.field).toBe('revenue')
    expect(result.label).toBe('Revenue ($)')
  })

  test('rejects missing field', () => {
    expect(() => decode({ label: 'No Field' })).toThrow()
  })
})

describe('AxisScaleSchema — time', () => {
  test('accepts time beside the numeric scales, and nothing else', () => {
    const decode = Schema.decodeUnknownSync(AxisScaleSchema)
    expect(decode('time')).toBe('time')
    expect(decode('linear')).toBe('linear')
    expect(() => decode('date')).toThrow()
  })

  test('an x axis declares a time scale on a date field', () => {
    const axis = Schema.decodeSync(ChartAxisSchema)({
      field: 'placed_at',
      format: 'date',
      scale: 'time',
    })
    expect(axis.scale).toBe('time')
  })
})
