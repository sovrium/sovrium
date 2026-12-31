/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  zonedWallClockInstant,
  zonedEndOfIsoDate,
  zonedInstantDaysBefore,
  zonedStartOfIsoDate,
  zonedIsoDate,
  zonedMinutesSinceMidnight,
  zonedStartOfDayDaysBefore,
  zonedStartOfDayYearsBefore,
} from './zoned-calendar'

// 23:30 UTC on 14 January is already 15 January in Paris (UTC+1) and in Tokyo.
const LATE_EVENING_UTC = new Date('2026-01-14T23:30:00Z')

describe('zonedIsoDate', () => {
  test('reads the calendar day on the wall clock of the given zone', () => {
    expect(zonedIsoDate(LATE_EVENING_UTC, 'UTC')).toBe('2026-01-14')
    expect(zonedIsoDate(LATE_EVENING_UTC, 'Europe/Paris')).toBe('2026-01-15')
    expect(zonedIsoDate(LATE_EVENING_UTC, 'America/New_York')).toBe('2026-01-14')
  })
})

describe('zonedMinutesSinceMidnight', () => {
  test('counts from the zone midnight, not the process midnight', () => {
    expect(zonedMinutesSinceMidnight(LATE_EVENING_UTC, 'UTC')).toBe(23 * 60 + 30)
    expect(zonedMinutesSinceMidnight(LATE_EVENING_UTC, 'Europe/Paris')).toBe(30)
  })
})

describe('zonedStartOfDayYearsBefore', () => {
  test('is the zone midnight of the same calendar day one year earlier', () => {
    expect(zonedStartOfDayYearsBefore(LATE_EVENING_UTC, 'UTC', 1).toISOString()).toBe(
      '2025-01-14T00:00:00.000Z'
    )
    // Paris is already on 15 January; its midnight is 23:00 UTC the day before.
    expect(zonedStartOfDayYearsBefore(LATE_EVENING_UTC, 'Europe/Paris', 1).toISOString()).toBe(
      '2025-01-14T23:00:00.000Z'
    )
  })
})

describe('zonedStartOfDayDaysBefore', () => {
  test('is the zone midnight of the calendar day the given number of days earlier', () => {
    expect(zonedStartOfDayDaysBefore(LATE_EVENING_UTC, 'UTC', 30).toISOString()).toBe(
      '2025-12-15T00:00:00.000Z'
    )
    // Paris is already on 15 January; thirty days earlier is 16 December.
    expect(zonedStartOfDayDaysBefore(LATE_EVENING_UTC, 'Europe/Paris', 30).toISOString()).toBe(
      '2025-12-15T23:00:00.000Z'
    )
  })
})

describe('zonedInstantDaysBefore', () => {
  test('keeps the wall-clock time across a DST change', () => {
    // Paris switches to summer time on 29 March 2026. Two calendar days before
    // 30 March 12:00 (UTC+2) is 28 March 12:00 (UTC+1): 49 hours, not 48.
    const noon = new Date('2026-03-30T10:00:00Z')
    expect(zonedInstantDaysBefore(noon, 'Europe/Paris', 2).toISOString()).toBe(
      '2026-03-28T11:00:00.000Z'
    )
    expect(zonedInstantDaysBefore(noon, 'UTC', 2).toISOString()).toBe('2026-03-28T10:00:00.000Z')
  })
})

describe('zonedStartOfIsoDate', () => {
  test('is the midnight of that day on the zone clock', () => {
    expect(zonedStartOfIsoDate('2026-10-17', 'UTC').toISOString()).toBe('2026-10-17T00:00:00.000Z')
    expect(zonedStartOfIsoDate('2026-10-17', 'Europe/Paris').toISOString()).toBe(
      '2026-10-16T22:00:00.000Z'
    )
    expect(zonedStartOfIsoDate('2026-10-17', 'America/New_York').toISOString()).toBe(
      '2026-10-17T04:00:00.000Z'
    )
  })
})

describe('zonedEndOfIsoDate', () => {
  test('is the midnight starting the next day', () => {
    expect(zonedEndOfIsoDate('2026-10-17', 'UTC').toISOString()).toBe('2026-10-18T00:00:00.000Z')
    expect(zonedEndOfIsoDate('2026-10-17', 'Europe/Paris').toISOString()).toBe(
      '2026-10-17T22:00:00.000Z'
    )
  })

  test('spans the 25 hours of a day the clocks go back', () => {
    const start = zonedStartOfIsoDate('2026-10-25', 'Europe/Paris').getTime()
    const end = zonedEndOfIsoDate('2026-10-25', 'Europe/Paris').getTime()
    expect((end - start) / 3_600_000).toBe(25)
  })
})

describe('zonedWallClockInstant', () => {
  test('reads a wall-clock minute at the offset in force on its own day', () => {
    // Paris is on UTC+1 in November and UTC+2 in July, whatever today is
    expect(zonedWallClockInstant('2026-11-04T10:00', 'Europe/Paris')?.toISOString()).toBe(
      '2026-11-04T09:00:00.000Z'
    )
    expect(zonedWallClockInstant('2027-07-05T11:00', 'Europe/Paris')?.toISOString()).toBe(
      '2027-07-05T09:00:00.000Z'
    )
  })

  test('keeps seconds when the reading carries them', () => {
    expect(zonedWallClockInstant('2026-01-02T03:04:05', 'UTC')?.toISOString()).toBe(
      '2026-01-02T03:04:05.000Z'
    )
  })

  test('leaves an instant with its own offset alone', () => {
    expect(zonedWallClockInstant('2026-11-04T09:00:00Z', 'Europe/Paris')).toBeUndefined()
    expect(zonedWallClockInstant('2026-11-04T10:00+01:00', 'Europe/Paris')).toBeUndefined()
    expect(zonedWallClockInstant('2026-11-04', 'Europe/Paris')).toBeUndefined()
  })

  test('reads no instant from a minute that does not exist, rather than rolling it over', () => {
    expect(zonedWallClockInstant('2026-02-30T09:00', 'Europe/Paris')).toBeUndefined()
    expect(zonedWallClockInstant('2026-02-10T25:00', 'Europe/Paris')).toBeUndefined()
    expect(zonedWallClockInstant('2026-13-01T09:00', 'Europe/Paris')).toBeUndefined()
  })

  test('reads no instant on a zone the runtime does not know, and never throws', () => {
    // A column's `local` names the visitor's browser zone, which only the browser knows.
    expect(zonedWallClockInstant('2026-11-04T09:00', 'local')).toBeUndefined()
    expect(zonedWallClockInstant('2026-11-04T09:00', 'Not/AZone')).toBeUndefined()
  })
})
