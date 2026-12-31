/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { clockTimeOfText } from './time-text-service'

describe('clockTimeOfText', () => {
  test('a time typed by hand reads HH:MM:SS, spaces trimmed', () => {
    expect(clockTimeOfText('8:05')).toBe('08:05:00')
    expect(clockTimeOfText('09:30')).toBe('09:30:00')
    expect(clockTimeOfText('17:45:15')).toBe('17:45:15')
    expect(clockTimeOfText(' 8:05 ')).toBe('08:05:00')
    expect(clockTimeOfText('00:00')).toBe('00:00:00')
    expect(clockTimeOfText('23:59:59')).toBe('23:59:59')
  })

  test('a fraction is cut to the millisecond, never rounded, without trailing zeros', () => {
    expect(clockTimeOfText('19:30:15.123999')).toBe('19:30:15.123')
    expect(clockTimeOfText('23:59:59.9999')).toBe('23:59:59.999')
    expect(clockTimeOfText('17:45:15.25')).toBe('17:45:15.25')
    expect(clockTimeOfText('17:45:15.500')).toBe('17:45:15.5')
    expect(clockTimeOfText('17:45:15.000')).toBe('17:45:15')
    expect(clockTimeOfText('17:45:15.0001')).toBe('17:45:15')
    expect(clockTimeOfText('17:45:15.1234567890')).toBeUndefined()
  })

  test('24:00 is the end of the day; any later clock names no time of day', () => {
    expect(clockTimeOfText('24:00')).toBe('24:00:00')
    expect(clockTimeOfText('24:00:00')).toBe('24:00:00')
    expect(clockTimeOfText('24:00:00.000')).toBe('24:00:00')
    expect(clockTimeOfText('24:00:01')).toBeUndefined()
    expect(clockTimeOfText('24:01')).toBeUndefined()
    expect(clockTimeOfText('24:00:00.5')).toBeUndefined()
    expect(clockTimeOfText('25:00')).toBeUndefined()
  })

  test('a minute or second past 59 is never rolled into the next minute', () => {
    expect(clockTimeOfText('10:61')).toBeUndefined()
    expect(clockTimeOfText('10:00:60')).toBeUndefined()
  })

  test('a word, a zone or offset, digits alone and other spellings name no time of day', () => {
    expect(clockTimeOfText('noon')).toBeUndefined()
    expect(clockTimeOfText('10:00+02:00')).toBeUndefined()
    expect(clockTimeOfText('10:00Z')).toBeUndefined()
    expect(clockTimeOfText('1030')).toBeUndefined()
    expect(clockTimeOfText('10:5')).toBeUndefined()
    expect(clockTimeOfText('100:00')).toBeUndefined()
    expect(clockTimeOfText('2026-03-01 10:00')).toBeUndefined()
    expect(clockTimeOfText('')).toBeUndefined()
    expect(clockTimeOfText(`10:00:00.${'1'.repeat(40)}`)).toBeUndefined()
  })
})
