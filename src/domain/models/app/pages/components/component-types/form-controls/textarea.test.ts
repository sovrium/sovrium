/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TextareaTypeLiteral, textareaFields } from './textarea'

describe('textarea', () => {
  test('TextareaTypeLiteral decodes "textarea"', () => {
    const decode = Schema.decodeUnknownSync(TextareaTypeLiteral)
    expect(decode('textarea')).toBe('textarea')
  })

  test('TextareaTypeLiteral rejects invalid value', () => {
    const decode = Schema.decodeUnknownSync(TextareaTypeLiteral)
    expect(() => decode('invalid')).toThrow()
  })

  test('decodes rows, maxLength, autoResize and refuses an invalid rows', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(textareaFields))
    expect(decode({ rows: 4, maxLength: 500, autoResize: true })).toEqual({
      rows: 4,
      maxLength: 500,
      autoResize: true,
    })
    expect(() => decode({ rows: '4' })).toThrow('at ["rows"]')
  })

  test('textareaFields contains expected keys', () => {
    expect('rows' in textareaFields).toBe(true)
    expect('maxLength' in textareaFields).toBe(true)
    expect('autoResize' in textareaFields).toBe(true)
    expect('props' in textareaFields).toBe(true)
  })
})
