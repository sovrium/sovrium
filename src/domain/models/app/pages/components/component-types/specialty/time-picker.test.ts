/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TimePickerTypeLiteral, timePickerFields } from './time-picker'

describe('TimePickerTypeLiteral', () => {
  test('decodes the literal value "time-picker"', () => {
    const result = Schema.decodeSync(TimePickerTypeLiteral)('time-picker')
    expect(result).toBe('time-picker')
  })

  test('rejects invalid values', () => {
    expect(() => Schema.decodeUnknownSync(TimePickerTypeLiteral)('other')).toThrow()
  })
})

describe('timePickerFields', () => {
  test('decodes timeFormat, minTime, maxTime, minuteStep and refuses an invalid timeFormat', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(timePickerFields))
    expect(
      decode({ timeFormat: '24h', minTime: '08:00', maxTime: '18:00', minuteStep: 15 })
    ).toEqual({ timeFormat: '24h', minTime: '08:00', maxTime: '18:00', minuteStep: 15 })
    expect(() => decode({ timeFormat: '36h' })).toThrow('at ["timeFormat"]')
  })
})
