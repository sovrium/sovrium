/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DatePickerTypeLiteral, datePickerFields } from './date-picker'

describe('date-picker', () => {
  test('DatePickerTypeLiteral decodes "date-picker"', () => {
    const decode = Schema.decodeUnknownSync(DatePickerTypeLiteral)
    expect(decode('date-picker')).toBe('date-picker')
  })

  test('DatePickerTypeLiteral rejects invalid value', () => {
    const decode = Schema.decodeUnknownSync(DatePickerTypeLiteral)
    expect(() => decode('invalid')).toThrow()
  })

  test('decodes datePickerMode, minDate, maxDate and refuses an invalid datePickerMode', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(datePickerFields))
    expect(
      decode({ datePickerMode: 'range', minDate: '2026-01-01', maxDate: '2026-12-31' })
    ).toEqual({ datePickerMode: 'range', minDate: '2026-01-01', maxDate: '2026-12-31' })
    expect(() => decode({ datePickerMode: 'multi' })).toThrow('at ["datePickerMode"]')
  })

  test('datePickerFields contains expected keys', () => {
    expect('dateFormat' in datePickerFields).toBe(true)
    expect('minDate' in datePickerFields).toBe(true)
    expect('maxDate' in datePickerFields).toBe(true)
    expect('datePickerMode' in datePickerFields).toBe(true)
    expect('props' in datePickerFields).toBe(true)
  })

  test('decodes weekStartsOn 0 to 6 and refuses 7 and a fraction', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(datePickerFields))
    expect(decode({ datePickerMode: 'range', weekStartsOn: 1 })).toEqual({
      datePickerMode: 'range',
      weekStartsOn: 1,
    })
    expect(decode({ weekStartsOn: 0 })).toEqual({ weekStartsOn: 0 })
    expect(() => decode({ weekStartsOn: 7 })).toThrow('at ["weekStartsOn"]')
    expect(() => decode({ weekStartsOn: 1.5 })).toThrow('at ["weekStartsOn"]')
  })
})
