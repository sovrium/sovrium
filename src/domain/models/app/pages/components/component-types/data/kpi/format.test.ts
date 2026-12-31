/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { KPIFormatTypeSchema, KPIFormatSchema } from './format'

describe('KPIFormatTypeSchema', () => {
  const decode = Schema.decodeUnknownSync(KPIFormatTypeSchema)

  test('accepts valid types', () => {
    expect(decode('number')).toBe('number')
    expect(decode('currency')).toBe('currency')
    expect(decode('percentage')).toBe('percentage')
    expect(decode('compact')).toBe('compact')
    expect(decode('bytes')).toBe('bytes')
    expect(decode('duration')).toBe('duration')
  })

  test('rejects invalid type', () => {
    expect(() => decode('text')).toThrow()
  })
})

describe('KPIFormatSchema', () => {
  const decode = Schema.decodeUnknownSync(KPIFormatSchema)

  test('accepts type only', () => {
    const result = decode({ type: 'number' })
    expect(result.type).toBe('number')
  })

  test('accepts with options', () => {
    const result = decode({ type: 'currency', options: { currency: 'USD' } })
    expect(result.options).toEqual({ currency: 'USD' })
  })

  test('accepts a duration counted in seconds', () => {
    const result = decode({ type: 'duration', options: { unit: 's' } })
    expect(result).toEqual({ type: 'duration', options: { unit: 's' } })
  })

  test('rejects missing type', () => {
    expect(() => decode({ options: { currency: 'USD' } })).toThrow()
  })
})
