/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { KPIAggregateFunctionSchema, KPIAggregateSchema } from './aggregate'

describe('KPIAggregateFunctionSchema', () => {
  const decode = Schema.decodeUnknownSync(KPIAggregateFunctionSchema)

  test('accepts valid functions', () => {
    expect(decode('count')).toBe('count')
    expect(decode('sum')).toBe('sum')
    expect(decode('avg')).toBe('avg')
  })

  test('rejects invalid function', () => {
    expect(() => decode('median')).toThrow()
  })

  test('accepts ratio, which only a KPI draws', () => {
    expect(decode('ratio')).toBe('ratio')
  })

  test('accepts the five percentiles and refuses any other', () => {
    expect(decode('p50')).toBe('p50')
    expect(decode('p90')).toBe('p90')
    expect(decode('p95')).toBe('p95')
    expect(() => decode('p97')).toThrow()
  })
})

describe('KPIAggregateSchema', () => {
  const decode = Schema.decodeUnknownSync(KPIAggregateSchema)

  test('accepts count without field', () => {
    const result = decode({ function: 'count' })
    expect(result.function).toBe('count')
  })

  test('accepts sum with field', () => {
    const result = decode({ function: 'sum', field: 'amount' })
    expect(result.field).toBe('amount')
  })

  test('rejects missing function', () => {
    expect(() => decode({ field: 'amount' })).toThrow()
  })
})

describe('KPIAggregateSchema — ratio', () => {
  const decode = Schema.decodeUnknownSync(KPIAggregateSchema)
  const replied = { filter: [{ field: 'status', operator: 'eq', value: 'replied' }] }
  const contacted = { filter: [{ field: 'status', operator: 'isNotEmpty' }] }

  test('accepts a ratio with a numerator and a denominator filter', () => {
    const result = decode({ function: 'ratio', numerator: replied, denominator: contacted })
    expect(result.function).toBe('ratio')
    expect(result.numerator?.filter[0]?.value).toBe('replied')
    expect(result.denominator?.filter[0]?.operator).toBe('isNotEmpty')
  })

  test('refuses a ratio without its denominator', () => {
    expect(() => decode({ function: 'ratio', numerator: replied })).toThrow(
      /needs both numerator and denominator/
    )
  })

  test('refuses a ratio without its numerator', () => {
    expect(() => decode({ function: 'ratio', denominator: contacted })).toThrow(
      /needs both numerator and denominator/
    )
  })

  test('refuses a ratio that names a field — it counts records', () => {
    expect(() =>
      decode({ function: 'ratio', field: 'amount', numerator: replied, denominator: contacted })
    ).toThrow(/takes no field/)
  })

  test('refuses a side with no condition', () => {
    expect(() =>
      decode({ function: 'ratio', numerator: { filter: [] }, denominator: contacted })
    ).toThrow()
  })

  test('refuses numerator or denominator on any other function', () => {
    expect(() => decode({ function: 'count', numerator: replied, denominator: contacted })).toThrow(
      /belong to function: ratio/
    )
  })

  test('keeps the five value aggregates as they were', () => {
    expect(decode({ function: 'avg', field: 'amount' }).field).toBe('amount')
  })
})

describe('KPIAggregateSchema — percentiles', () => {
  const decode = Schema.decodeUnknownSync(KPIAggregateSchema)

  test('accepts a p95 over a field', () => {
    expect(decode({ function: 'p95', field: 'duration_ms' })).toEqual({
      function: 'p95',
      field: 'duration_ms',
    })
  })

  test('refuses a ratio side on a percentile, as on any function but ratio', () => {
    expect(() =>
      decode({
        function: 'p95',
        field: 'duration_ms',
        numerator: { filter: [{ field: 'status', operator: 'eq', value: 'ok' }] },
        denominator: { filter: [{ field: 'status', operator: 'isNotEmpty' }] },
      })
    ).toThrow(/belong to function: ratio/)
  })
})

describe('KPIAggregateSchema — ratio caption', () => {
  const decode = Schema.decodeUnknownSync(KPIAggregateSchema)
  const ratio = {
    function: 'ratio',
    numerator: { filter: [{ field: 'status', operator: 'eq', value: 'replied' }] },
    denominator: { filter: [{ field: 'status', operator: 'isNotEmpty' }] },
  }

  test('accepts a caption sentence with the two placeholders', () => {
    const result = decode({ ...ratio, caption: '{numerator} replied out of {denominator}' })
    expect(result.caption).toBe('{numerator} replied out of {denominator}')
  })

  test('accepts caption: false, which draws no footer', () => {
    expect(decode({ ...ratio, caption: false }).caption).toBe(false)
  })

  test('leaves the caption absent when it is not declared', () => {
    expect(decode(ratio).caption).toBeUndefined()
  })

  test('refuses an empty caption — false is the way to draw none', () => {
    expect(() => decode({ ...ratio, caption: '' })).toThrow()
  })

  test('refuses caption: true, which says nothing false does not', () => {
    expect(() => decode({ ...ratio, caption: true })).toThrow()
  })

  test('refuses a caption on any function other than ratio', () => {
    expect(() => decode({ function: 'count', caption: '{numerator} of {denominator}' })).toThrow(
      /caption belongs to function: ratio/
    )
  })
})

describe('KPIAggregateSchema — the distinct and empty counts', () => {
  const decode = Schema.decodeUnknownSync(KPIAggregateSchema)

  test('accepts the distinct customers and the orders without a coupon', () => {
    expect(decode({ function: 'countDistinct', field: 'customer' })).toEqual({
      function: 'countDistinct',
      field: 'customer',
    })
    expect(decode({ function: 'countEmpty', field: 'coupon' }).function).toBe('countEmpty')
  })

  test('keeps a ratio key out of a value count, as it keeps it out of a sum', () => {
    expect(() =>
      decode({
        function: 'countDistinct',
        field: 'customer',
        caption: '{numerator} of {denominator}',
      })
    ).toThrow()
  })
})
