/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formatCalendarDate } from './calendar-date'

describe('formatCalendarDate', () => {
  test('writes a YYYY-MM-DD day in the page language', () => {
    expect(formatCalendarDate('2026-03-15', 'en-GB')).toBe('15 Mar 2026')
    expect(formatCalendarDate('2026-03-15', 'en-US')).toBe('Mar 15, 2026')
  })

  test('keeps the day of a UTC-midnight instant, whatever zone the runtime is in', () => {
    expect(formatCalendarDate('2026-03-15T00:00:00.000Z', 'en-GB')).toBe('15 Mar 2026')
    expect(formatCalendarDate(new Date(Date.UTC(2026, 2, 15)), 'en-GB')).toBe('15 Mar 2026')
  })

  test('degrades a malformed page locale to the platform default', () => {
    expect(formatCalendarDate('2026-03-15', 'not a tag!!')).toBe('Mar 15, 2026')
    expect(formatCalendarDate('2026-03-15', undefined)).toBe('Mar 15, 2026')
  })

  test('returns undefined for a value that names no calendar day', () => {
    expect(formatCalendarDate('soon', 'en-GB')).toBeUndefined()
    expect(formatCalendarDate(42, 'en-GB')).toBeUndefined()
    expect(formatCalendarDate(new Date('nope'), 'en-GB')).toBeUndefined()
  })
})

describe('formatCalendarDate — weekday', () => {
  test('short prints the abbreviated day before the medium date', () => {
    expect(formatCalendarDate('2026-09-24', 'en-GB', 'short')).toMatch(/^Thu\b.*\b24\b.*2026/)
  })

  test('long writes the day and the month out', () => {
    expect(formatCalendarDate('2026-09-25', 'en-GB', 'long')).toMatch(
      /^Friday\b.*25 September 2026$/
    )
  })

  test('without a weekday the date prints as before', () => {
    expect(formatCalendarDate('2026-09-24', 'en-GB')).toBe(
      formatCalendarDate('2026-09-24', 'en-GB', undefined)
    )
    expect(formatCalendarDate('2026-09-24', 'en-GB')).not.toMatch(/Thu/)
  })
})
