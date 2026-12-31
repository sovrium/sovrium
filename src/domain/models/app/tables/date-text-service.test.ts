/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  dayOfBasicIsoText,
  dayOfMonthNameText,
  isNeverCalendarValue,
  isoDayOf,
  isRealClock,
  isUtcMidnight,
  isUtcMidnightDate,
  withTwoDigitParts,
} from './date-text-service'

describe('isoDayOf', () => {
  test('a real day is written YYYY-MM-DD; any other is undefined', () => {
    expect(isoDayOf(2026, 9, 4)).toBe('2026-09-04')
    expect(isoDayOf(2028, 2, 29)).toBe('2028-02-29')
    expect(isoDayOf(2026, 2, 29)).toBeUndefined()
    expect(isoDayOf(2026, 13, 1)).toBeUndefined()
    expect(isoDayOf(2026, 0, 1)).toBeUndefined()
  })

  test('the years run from 1 to 9999: a two-digit year is read as written, year zero is none', () => {
    expect(isoDayOf(26, 1, 1)).toBe('0026-01-01')
    expect(isoDayOf(1, 1, 1)).toBe('0001-01-01')
    expect(isoDayOf(9999, 12, 31)).toBe('9999-12-31')
    expect(isoDayOf(0, 1, 1)).toBeUndefined()
    expect(isoDayOf(10_000, 1, 1)).toBeUndefined()
    expect(isoDayOf(2026, 1.5, 1)).toBeUndefined()
  })
})

describe('isRealClock', () => {
  test('a minute of the day, seconds optional, is real', () => {
    expect(isRealClock('00:00', undefined)).toBe(true)
    expect(isRealClock('23:59', '59')).toBe(true)
  })

  test('24:00, an hour past it, a sixtieth minute or second is none', () => {
    expect(isRealClock('24:00', undefined)).toBe(false)
    expect(isRealClock('25:00', undefined)).toBe(false)
    expect(isRealClock('10:60', undefined)).toBe(false)
    expect(isRealClock('10:00', '60')).toBe(false)
  })
})

describe('dayOfMonthNameText', () => {
  test.each([
    ['Sep 24 2026', '2026-09-24'],
    ['SEPTEMBER 24, 2026', '2026-09-24'],
    ['24 september 2026', '2026-09-24'],
    ['2 Oct, 2026', '2026-10-02'],
    ['May 1 2026', '2026-05-01'],
  ])('%s is %s', (text, day) => {
    expect(dayOfMonthNameText(text)).toBe(day)
  })

  test.each(['Sept 24 2026', 'Sep. 24 2026', 'septembre 24 2026', 'Sep 31 2026', 'Sep 24'])(
    '%s names no day',
    (text) => {
      expect(dayOfMonthNameText(text)).toBeUndefined()
    }
  )
})

describe('dayOfBasicIsoText', () => {
  test('yyyymmdd is the day it names, a day the calendar lacks is undefined', () => {
    expect(dayOfBasicIsoText('20260924')).toBe('2026-09-24')
    expect(dayOfBasicIsoText('20261324')).toBeUndefined()
    expect(dayOfBasicIsoText('2026092')).toBeUndefined()
  })
})

describe('withTwoDigitParts', () => {
  test('pads lone digits only', () => {
    expect(withTwoDigitParts('9/24/2026')).toBe('09/24/2026')
    expect(withTwoDigitParts('2/1/2026')).toBe('02/01/2026')
    expect(withTwoDigitParts('10/12/2026')).toBe('10/12/2026')
  })
})

const at = (clock: string, seconds?: string, fraction?: string, offset = 'Z') => ({
  clock,
  seconds,
  fraction,
  offset,
})

describe('isUtcMidnight', () => {
  test('exactly midnight at a zero offset', () => {
    expect(isUtcMidnight(at('00:00'))).toBe(true)
    expect(isUtcMidnight(at('00:00', '00', '000'))).toBe(true)
    expect(isUtcMidnight(at('00:00', '00', undefined, '+00:00'))).toBe(true)
    expect(isUtcMidnight(at('00:00', '00', undefined, '-0000'))).toBe(true)
  })

  test('anything else is not', () => {
    expect(isUtcMidnight(at('00:00', '01'))).toBe(false)
    expect(isUtcMidnight(at('00:00', '00', '001'))).toBe(false)
    expect(isUtcMidnight(at('00:01'))).toBe(false)
    expect(isUtcMidnight(at('00:00', '00', undefined, '-04:00'))).toBe(false)
  })

  test('a Date at midnight UTC', () => {
    expect(isUtcMidnightDate(new Date('2026-09-24T00:00:00.000Z'))).toBe(true)
    expect(isUtcMidnightDate(new Date('2026-09-24T00:00:00.001Z'))).toBe(false)
  })
})

describe('isNeverCalendarValue', () => {
  test('a number, a boolean, an object, a list and a Date can name no value as such', () => {
    expect(isNeverCalendarValue(20_260_924)).toBe(true)
    expect(isNeverCalendarValue(BigInt(1))).toBe(true)
    expect(isNeverCalendarValue(false)).toBe(true)
    expect(isNeverCalendarValue({ day: '2026-09-24' })).toBe(true)
    expect(isNeverCalendarValue(['2026-09-24'])).toBe(true)
    expect(isNeverCalendarValue(new Date())).toBe(true)
  })

  test('text, null and no value are left for the reader', () => {
    expect(isNeverCalendarValue('2026-09-24')).toBe(false)
    expect(isNeverCalendarValue(null)).toBe(false)
    expect(isNeverCalendarValue(undefined)).toBe(false)
  })
})
