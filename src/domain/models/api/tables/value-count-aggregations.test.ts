/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { valueCountAggregationFields } from './value-count-aggregations'

const decode = Schema.decodeUnknownSync(Schema.Struct(valueCountAggregationFields))

describe('valueCountAggregationFields', () => {
  test('accepts a flat count and a count per field', () => {
    expect(decode({ countDistinct: 4, countEmpty: { coupon: 3 } })).toEqual({
      countDistinct: 4,
      countEmpty: { coupon: 3 },
    })
  })

  test('refuses null, which a count never answers', () => {
    expect(() => decode({ countDistinct: null })).toThrow()
  })
})
