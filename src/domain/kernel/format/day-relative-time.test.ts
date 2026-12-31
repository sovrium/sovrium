/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  formatDayRelativeTime,
  formatZonedDate,
  readDayRelativeTime,
  toDate,
} from './day-relative-time'

const NOW = new Date('2026-10-17T12:00:00Z')

describe('formatDayRelativeTime', () => {
  test('reads an instant of another year with its year, on a 24-hour clock', () => {
    expect(formatDayRelativeTime('2025-12-30T09:15:00Z', 'en-US', 'Europe/Paris', NOW)).toBe(
      'Dec 30, 2025, 10:15'
    )
  })

  test('writes the day first in a region that does', () => {
    expect(formatDayRelativeTime('2025-12-30T09:15:00Z', 'en-GB', 'UTC', NOW)).toBe(
      '30 Dec 2025, 09:15'
    )
    expect(formatDayRelativeTime('2025-12-30T09:15:00Z', 'fr-FR', 'UTC', NOW)).toBe(
      '30 déc. 2025, 09:15'
    )
  })

  test('drops the year for this year', () => {
    expect(formatDayRelativeTime('2026-10-13T07:30:00Z', 'en-US', 'UTC', NOW)).toBe('Oct 13, 07:30')
  })

  test('names today and yesterday in the page language', () => {
    expect(formatDayRelativeTime('2026-10-17T06:00:00Z', 'en-US', 'UTC', NOW)).toBe('Today 06:00')
    expect(formatDayRelativeTime('2026-10-16T18:00:00Z', 'en-US', 'UTC', NOW)).toBe(
      'Yesterday 18:00'
    )
    expect(formatDayRelativeTime('2026-10-17T06:00:00Z', 'fr-FR', 'UTC', NOW)).toBe(
      'Aujourd’hui 06:00'
    )
  })

  test('reads the day in the given zone, not the runtime’s', () => {
    // 23:30 UTC on the 16th is already the 17th in Paris
    expect(formatDayRelativeTime('2026-10-16T23:30:00Z', 'en-US', 'Europe/Paris', NOW)).toBe(
      'Today 01:30'
    )
  })

  test('returns a value that names no date as text', () => {
    expect(formatDayRelativeTime('not a date', 'en-US', 'UTC', NOW)).toBe('not a date')
  })
})

describe('readDayRelativeTime', () => {
  test('keeps a relative day in lower case, for a sentence, and says it is relative', () => {
    expect(readDayRelativeTime('2026-10-17T10:15:00Z', 'en-US', 'UTC', NOW)).toEqual({
      relative: true,
      text: 'today 10:15',
    })
    expect(readDayRelativeTime('2026-10-17T10:15:00Z', 'fr-FR', 'UTC', NOW)).toEqual({
      relative: true,
      text: 'aujourd’hui 10:15',
    })
  })

  test('reads an earlier day as a date, not relative', () => {
    expect(readDayRelativeTime('2025-12-30T09:15:00Z', 'en-US', 'UTC', NOW)).toEqual({
      relative: false,
      text: 'Dec 30, 2025, 09:15',
    })
  })
})

describe('formatZonedDate', () => {
  test('degrades an unknown zone to the runtime’s own rather than throwing', () => {
    expect(formatZonedDate('2026-10-17T12:00:00Z', 'en-US', { year: 'numeric' }, 'Not/AZone')).toBe(
      '2026'
    )
  })
})

describe('toDate', () => {
  test('reads a Date, an ISO text, and nothing from an unreadable value', () => {
    expect(toDate(NOW)?.getTime()).toBe(NOW.getTime())
    expect(toDate('2026-10-17T12:00:00Z')?.getTime()).toBe(NOW.getTime())
    expect(toDate('nope')).toBeUndefined()
  })
})
