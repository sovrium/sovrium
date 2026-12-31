/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  canonicalZoneOf,
  dayInZone,
  isKnownZone,
  wallClockToEpoch,
  zoneOffsetMs,
  zoneReading,
} from './icalendar-zones'

describe('the zones of a feed', () => {
  test('a zone Intl knows is one; another name is not', () => {
    expect(isKnownZone('Europe/Paris')).toBe(true)
    expect(isKnownZone('Not/AZone')).toBe(false)
  })

  test('a wall time in Paris either side of the October change', () => {
    expect(wallClockToEpoch(Date.parse('2026-10-23T09:00:00Z'), 'Europe/Paris')).toBe(
      Date.parse('2026-10-23T07:00:00Z')
    )
    expect(wallClockToEpoch(Date.parse('2026-10-30T09:00:00Z'), 'Europe/Paris')).toBe(
      Date.parse('2026-10-30T08:00:00Z')
    )
  })

  test('the day an instant falls on in a zone, an unknown zone read as UTC', () => {
    expect(dayInZone(Date.UTC(2026, 10, 3, 23, 30), 'Europe/Paris')).toBe('2026-11-04')
    expect(dayInZone(Date.UTC(2026, 10, 3, 23, 30), 'Not/AZone')).toBe('2026-11-03')
  })
})

describe('recognising zones', () => {
  test('an alias is a zone and reads as the zone it stands for', () => {
    expect(canonicalZoneOf('US/Eastern')).toBeDefined()
    expect(wallClockToEpoch(Date.parse('2026-11-02T03:30:00Z'), 'US/Eastern')).toBe(
      Date.parse('2026-11-02T08:30:00Z')
    )
  })

  test('a name not shaped like a zone is never probed, and one rejected is remembered by its read only', () => {
    const reading = zoneReading()
    expect(canonicalZoneOf('x'.repeat(65), reading)).toBeUndefined()
    expect(reading.rejected.size).toBe(0)
    expect(canonicalZoneOf('Not/A-Zone', reading)).toBeUndefined()
    expect([...reading.rejected]).toEqual(['Not/A-Zone'])
    expect(zoneReading().rejected.size).toBe(0)
  })

  test('a name that is not a zone builds no formatter; a zone builds at most one', () => {
    const built: string[] = []
    const reading = zoneReading((zone) => built.push(zone))
    Array.from({ length: 1000 }, (_, index) =>
      zoneOffsetMs(0, `Not/A-Zone-${String(index)}`, reading)
    )
    Array.from({ length: 2000 }, (_, index) =>
      zoneOffsetMs(index * 3_600_000, 'America/Juneau', reading)
    )
    expect(built.filter((zone) => zone.startsWith('Not/'))).toEqual([])
    expect(built.filter((zone) => zone === 'America/Juneau').length).toBeLessThanOrEqual(1)
  })
})
