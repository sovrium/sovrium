/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DayCalendarTypeLiteral, dayCalendarFields } from './day-calendar'

describe('calendar (the day grid)', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(dayCalendarFields))

  test('the literal is calendar', () => {
    expect(Schema.decodeSync(DayCalendarTypeLiteral)('calendar')).toBe('calendar')
  })

  test('every key is optional, and the three default shapes decode', () => {
    expect(decode({})).toEqual({})
    expect(decode({ defaultValue: '2026-10-14' }).defaultValue).toBe('2026-10-14')
    expect(
      decode({ mode: 'range', defaultValue: { from: '2026-10-19', to: '2026-10-23' } }).mode
    ).toBe('range')
    expect(decode({ mode: 'multiple', defaultValue: ['2026-10-06'] }).defaultValue).toEqual([
      '2026-10-06',
    ])
  })

  test('dates are ISO text, weekdays 0 to 6, months 1 to 3', () => {
    expect(() => decode({ minDate: '14/10/2026' })).toThrow()
    expect(() => decode({ disabled: { daysOfWeek: [7] } })).toThrow()
    expect(() => decode({ months: 4 })).toThrow()
    expect(decode({ months: 2, weekStartsOn: 1, captionLayout: 'dropdown' }).months).toBe(2)
  })
})
