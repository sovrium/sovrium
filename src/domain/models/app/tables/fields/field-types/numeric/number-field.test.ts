/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DecimalFieldSchema } from './decimal-field'
import { NumberFieldSchema } from './number-field'

describe('NumberFieldSchema', () => {
  test('should accept every option decimal accepts', () => {
    // Given: a number field carrying all of decimal's options
    const field = {
      id: 1,
      name: 'weight',
      type: 'number' as const,
      required: true,
      precision: 2,
      min: 0.01,
      max: 999.99,
      default: 1.5,
    }

    // When: it is decoded
    const result = Schema.decodeSync(NumberFieldSchema)(field)

    // Then: it round-trips unchanged
    expect(result).toEqual(field)
  })

  test('should accept a bare number field', () => {
    // Given / When / Then: the minimal shape decodes
    const result = Schema.decodeSync(NumberFieldSchema)({
      id: 1,
      name: 'amount',
      type: 'number',
    })
    expect(result.type).toBe('number')
  })

  test('should declare the same option keys as decimal', () => {
    // Given: both schemas' field sets
    // When: their keys are compared
    // Then: they are identical — the alias cannot drift from decimal
    expect(Object.keys(NumberFieldSchema.fields).sort()).toEqual(
      Object.keys(DecimalFieldSchema.fields).sort()
    )
  })

  test('should reject a precision outside 1-10, as decimal does', () => {
    // Given: a precision of 11
    // When / Then: decoding fails
    expect(() =>
      Schema.decodeSync(NumberFieldSchema)({
        id: 1,
        name: 'amount',
        type: 'number',
        precision: 11,
      })
    ).toThrow()
  })

  test('should reject min greater than max, as decimal does', () => {
    // Given: an inverted range
    // When / Then: decoding fails
    expect(() =>
      Schema.decodeSync(NumberFieldSchema)({
        id: 1,
        name: 'amount',
        type: 'number',
        min: 10,
        max: 1,
      })
    ).toThrow()
  })

  test("should reject the 'decimal' discriminator", () => {
    // Given: a decimal-typed field
    // When / Then: the number schema refuses it
    expect(() =>
      Schema.decodeUnknownSync(NumberFieldSchema)({ id: 1, name: 'amount', type: 'decimal' })
    ).toThrow()
  })
})
