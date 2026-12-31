/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { inputFields } from './input'
import { InputOtpTypeLiteral, inputOtpFields } from './input-otp'

describe('input-otp', () => {
  test('InputOtpTypeLiteral decodes "input-otp" and nothing else', () => {
    const decode = Schema.decodeUnknownSync(InputOtpTypeLiteral)
    expect(decode('input-otp')).toBe('input-otp')
    expect(() => decode('input')).toThrow()
  })

  test('carries the input keys minus inputType', () => {
    expect(Object.keys(inputOtpFields)).toEqual(['props', 'classes', 'visibility', 'i18n'])
    expect('inputType' in inputOtpFields).toBe(false)
    expect(Object.keys(inputFields).filter((key) => key !== 'inputType')).toEqual(
      Object.keys(inputOtpFields)
    )
  })

  test('decodes a labelled code box', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(inputOtpFields))
    expect(decode({ props: { label: 'Verification code' } }).props).toEqual({
      label: 'Verification code',
    })
  })
})
