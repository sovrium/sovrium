/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { RadioGroupTypeLiteral, radioGroupFields } from './radio-group'

describe('radio-group', () => {
  test('RadioGroupTypeLiteral decodes "radio-group"', () => {
    const decode = Schema.decodeUnknownSync(RadioGroupTypeLiteral)
    expect(decode('radio-group')).toBe('radio-group')
  })

  test('RadioGroupTypeLiteral rejects invalid value', () => {
    const decode = Schema.decodeUnknownSync(RadioGroupTypeLiteral)
    expect(() => decode('invalid')).toThrow()
  })

  test('decodes orientation, defaultValue and refuses an invalid orientation', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(radioGroupFields))
    expect(decode({ orientation: 'horizontal', defaultValue: 'monthly' })).toEqual({
      orientation: 'horizontal',
      defaultValue: 'monthly',
    })
    expect(() => decode({ orientation: 'diagonal' })).toThrow('at ["orientation"]')
  })

  test('radioGroupFields contains expected keys', () => {
    expect('options' in radioGroupFields).toBe(true)
    expect('orientation' in radioGroupFields).toBe(true)
    expect('defaultValue' in radioGroupFields).toBe(true)
    expect('props' in radioGroupFields).toBe(true)
  })
})
