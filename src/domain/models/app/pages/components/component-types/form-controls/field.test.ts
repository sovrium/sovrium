/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FieldTypeLiteral, fieldFields } from './field'

describe('field', () => {
  test('FieldTypeLiteral decodes "field"', () => {
    const decode = Schema.decodeUnknownSync(FieldTypeLiteral)
    expect(decode('field')).toBe('field')
  })

  test('FieldTypeLiteral rejects invalid value', () => {
    const decode = Schema.decodeUnknownSync(FieldTypeLiteral)
    expect(() => decode('invalid')).toThrow()
  })

  test('decodes fieldLabel, fieldDescription, required and refuses an invalid required', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(fieldFields))
    expect(
      decode({ fieldLabel: 'Email', fieldDescription: 'We never share it.', required: true })
    ).toEqual({ fieldLabel: 'Email', fieldDescription: 'We never share it.', required: true })
    expect(() => decode({ required: 'yes' })).toThrow('at ["required"]')
  })

  test('fieldFields contains expected keys', () => {
    expect('fieldLabel' in fieldFields).toBe(true)
    expect('fieldDescription' in fieldFields).toBe(true)
    expect('fieldError' in fieldFields).toBe(true)
    expect('required' in fieldFields).toBe(true)
    expect('props' in fieldFields).toBe(true)
  })
})
