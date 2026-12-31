/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CheckboxTypeLiteral, checkboxFields } from './checkbox'

describe('checkbox', () => {
  test('CheckboxTypeLiteral decodes "checkbox"', () => {
    const decode = Schema.decodeUnknownSync(CheckboxTypeLiteral)
    expect(decode('checkbox')).toBe('checkbox')
  })

  test('CheckboxTypeLiteral rejects invalid value', () => {
    const decode = Schema.decodeUnknownSync(CheckboxTypeLiteral)
    expect(() => decode('invalid')).toThrow()
  })

  test('decodes checked, indeterminate and refuses an invalid checked', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(checkboxFields))
    expect(decode({ checked: true, indeterminate: false })).toEqual({
      checked: true,
      indeterminate: false,
    })
    expect(() => decode({ checked: 'on' })).toThrow('at ["checked"]')
  })

  test('checkboxFields contains expected keys', () => {
    expect('checked' in checkboxFields).toBe(true)
    expect('indeterminate' in checkboxFields).toBe(true)
    expect('props' in checkboxFields).toBe(true)
  })
})
