/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  describeValueCountWithoutField,
  flattenValueCounts,
  isAggregateValueCount,
  valueCountFieldsOf,
  zeroValueCounts,
} from './aggregate-value-count-service'

describe('aggregate value counts', () => {
  test('recognises the two names and nothing else', () => {
    expect(isAggregateValueCount('countDistinct')).toBe(true)
    expect(isAggregateValueCount('countEmpty')).toBe(true)
    expect(isAggregateValueCount('count')).toBe(false)
  })

  test('lists every counted field once', () => {
    expect(valueCountFieldsOf({ countDistinct: ['a', 'b'], countEmpty: ['b', 'c'] })).toEqual([
      'a',
      'b',
      'c',
    ])
  })

  test('flattens each function over one field, keeps several keyed', () => {
    const spec = { countDistinct: ['customer', 'coupon'], countEmpty: ['coupon'] }
    const figures = { countDistinct: { customer: 4, coupon: 3 }, countEmpty: { coupon: 3 } }
    expect(flattenValueCounts(figures, spec)).toEqual({
      countDistinct: { customer: 4, coupon: 3 },
      countEmpty: 3,
    })
  })

  test('answers 0 for each field over no record', () => {
    expect(zeroValueCounts({ countEmpty: ['coupon'] })).toEqual({ countEmpty: { coupon: 0 } })
    expect(
      flattenValueCounts(zeroValueCounts({ countEmpty: ['coupon'] }), { countEmpty: ['coupon'] })
    ).toEqual({
      countEmpty: 0,
    })
  })

  test('names the function in the refusal of a count without a field', () => {
    expect(describeValueCountWithoutField('countEmpty')).toContain('countEmpty')
  })
})
