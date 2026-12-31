/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { decodeOrThrow, decodeSafe } from './decode'

const Person = Schema.Struct({ name: Schema.String, age: Schema.optionalKey(Schema.Finite) })

describe('decodeOrThrow', () => {
  test('returns the decoded value', () => {
    expect(decodeOrThrow(Person)({ name: 'Ada' })).toEqual({ name: 'Ada' })
  })

  test('throws on invalid input', () => {
    expect(() => decodeOrThrow(Person)({ age: 1 })).toThrow()
  })

  test('accepts and strips an unknown key', () => {
    // The OpenAPI adapter strips `additionalProperties: false` because a decode
    // does not reject here. If this ever starts throwing, the published
    // contract becomes a lie.
    expect(decodeOrThrow(Person)({ name: 'Ada', extra: true })).toEqual({ name: 'Ada' })
  })
})

describe('decodeSafe', () => {
  test('reports success with the decoded data', () => {
    expect(decodeSafe(Person)({ name: 'Ada' })).toEqual({ success: true, data: { name: 'Ada' } })
  })

  test('reports failure with an error that names the failing path', () => {
    const result = decodeSafe(Person)({ name: 42 })

    expect(result.success).toBe(false)
    expect(result.success === false && result.error.message).toContain('name')
  })

  test('does not throw on invalid input', () => {
    expect(() => decodeSafe(Person)(null)).not.toThrow()
  })
})
