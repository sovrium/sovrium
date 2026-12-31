/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { InputTypeLiteral, inputFields } from './input'

describe('input', () => {
  test('InputTypeLiteral decodes "input"', () => {
    const decode = Schema.decodeUnknownSync(InputTypeLiteral)
    expect(decode('input')).toBe('input')
  })

  test('InputTypeLiteral rejects invalid value', () => {
    const decode = Schema.decodeUnknownSync(InputTypeLiteral)
    expect(() => decode('invalid')).toThrow()
  })

  test('decodes inputType and refuses an invalid inputType', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(inputFields))
    expect(decode({ inputType: 'email' })).toEqual({ inputType: 'email' })
    expect(() => decode({ inputType: 'color' })).toThrow('at ["inputType"]')
  })

  test('inputFields contains expected keys', () => {
    expect('inputType' in inputFields).toBe(true)
    expect('props' in inputFields).toBe(true)
  })
})
