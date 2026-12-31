/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { RatingTypeLiteral, ratingFields } from './rating'

const decode = Schema.decodeUnknownSync(Schema.Struct(ratingFields))

describe('rating', () => {
  test('RatingTypeLiteral decodes "rating"', () => {
    expect(Schema.decodeSync(RatingTypeLiteral)('rating')).toBe('rating')
  })

  test('decodes a read-only average with ten stars and half-star rounding', () => {
    expect(
      decode({ field: 'average_score', max: 10, size: 'lg', readOnly: true, allowHalf: true })
    ).toEqual({ field: 'average_score', max: 10, size: 'lg', readOnly: true, allowHalf: true })
  })

  test('refuses more than ten stars, zero stars and a fractional count', () => {
    expect(() => decode({ field: 'score', max: 11 })).toThrow('at ["max"]')
    expect(() => decode({ field: 'score', max: 0 })).toThrow('at ["max"]')
    expect(() => decode({ field: 'score', max: 4.5 })).toThrow('at ["max"]')
  })

  test('requires the field it reads and refuses an unknown size', () => {
    expect(() => decode({ max: 5 })).toThrow('field')
    expect(() => decode({ field: 'score', size: 'xl' })).toThrow('at ["size"]')
  })
})
