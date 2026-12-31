/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { NumberInputTypeLiteral, numberInputFields } from './number-input'

describe('NumberInputTypeLiteral', () => {
  test('decodes the literal value "number-input"', () => {
    const result = Schema.decodeSync(NumberInputTypeLiteral)('number-input')
    expect(result).toBe('number-input')
  })

  test('rejects invalid values', () => {
    expect(() => Schema.decodeUnknownSync(NumberInputTypeLiteral)('other')).toThrow()
  })
})

describe('numberInputFields', () => {
  test('decodes min, max, step, showStepper, defaultValue and refuses an invalid defaultValue', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(numberInputFields))
    expect(decode({ min: 1, max: 99, step: 1, showStepper: true, defaultValue: 1 })).toEqual({
      min: 1,
      max: 99,
      step: 1,
      showStepper: true,
      defaultValue: 1,
    })
    expect(() => decode({ defaultValue: '1' })).toThrow('at ["defaultValue"]')
  })
})
