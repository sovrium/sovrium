/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { instantFromZonedWallClock, placeInZone, toZonedWallClock } from './calendar-zone'

/** A `Date` whose LOCAL parts read as the floating wall clock `wall`. */
const floating = (wall: string): Date => new Date(wall)

/**
 * Whether the test process's own zone has the wall clock `wall` at all. One its
 * zone skips is the browser-side limit `calendar-zone.ts` documents, not a
 * conversion defect, so the sweep leaves it out wherever the suite runs.
 */
const existsLocally = (wall: string): boolean =>
  floating(wall).getHours() === Number(wall.slice(11, 13))

describe('toZonedWallClock', () => {
  test('writes an instant as the wall clock of the zone', () => {
    const instant = new Date('2026-09-23T09:49:00Z')
    expect(toZonedWallClock(instant, 'America/New_York')).toBe('2026-09-23T05:49:00')
    expect(toZonedWallClock(instant, 'Europe/Paris')).toBe('2026-09-23T11:49:00')
    expect(toZonedWallClock(instant, 'Asia/Tokyo')).toBe('2026-09-23T18:49:00')
  })

  test('writes midnight as 00, never 24', () => {
    expect(toZonedWallClock(new Date('2026-09-24T00:00:00Z'), 'UTC')).toBe('2026-09-24T00:00:00')
  })

  test('answers undefined for a zone Intl does not know, or an invalid date', () => {
    expect(toZonedWallClock(new Date('2026-09-23T09:49:00Z'), 'Mars/Olympus')).toBeUndefined()
    expect(toZonedWallClock(new Date('not a date'), 'UTC')).toBeUndefined()
  })
})

describe('placeInZone', () => {
  test('moves a stored instant to the previous day where the zone runs behind', () => {
    expect(placeInZone('2026-09-24T00:00:00.000Z', 'America/New_York')).toBe('2026-09-23T20:00:00')
  })

  test('leaves a bare calendar day where it is, whatever the zone', () => {
    expect(placeInZone('2026-09-24', 'America/New_York')).toBe('2026-09-24')
    expect(placeInZone('2026-09-24', 'UTC')).toBe('2026-09-24')
  })

  test('leaves the stored text when there is no zone, or it cannot be placed', () => {
    expect(placeInZone('2026-09-24T00:00:00.000Z', undefined)).toBe('2026-09-24T00:00:00.000Z')
    expect(placeInZone('soon', 'UTC')).toBe('soon')
  })
})

describe('instantFromZonedWallClock', () => {
  test('turns a wall clock back into the instant it names in the zone', () => {
    expect(instantFromZonedWallClock(floating('2026-09-23T05:49:00'), 'America/New_York')).toBe(
      '2026-09-23T09:49:00.000Z'
    )
    expect(instantFromZonedWallClock(floating('2026-09-24T02:00:00'), 'Europe/Paris')).toBe(
      '2026-09-24T00:00:00.000Z'
    )
  })

  test('resolves each side of a daylight-saving change to its own offset', () => {
    // Paris leaves summer time on 25 October 2026: 01:30 is +02:00, 04:00 is +01:00.
    expect(instantFromZonedWallClock(floating('2026-10-25T01:30:00'), 'Europe/Paris')).toBe(
      '2026-10-24T23:30:00.000Z'
    )
    expect(instantFromZonedWallClock(floating('2026-10-25T04:00:00'), 'Europe/Paris')).toBe(
      '2026-10-25T03:00:00.000Z'
    )
  })

  test('moves a wall clock skipped by spring-forward ahead by the gap, either side of UTC', () => {
    // Paris skips 02:00–03:00 on 29 March 2026; New York skips it on 8 March 2026.
    expect(instantFromZonedWallClock(floating('2026-03-29T02:30:00'), 'Europe/Paris')).toBe(
      '2026-03-29T01:30:00.000Z'
    )
    expect(instantFromZonedWallClock(floating('2026-03-08T02:30:00'), 'America/New_York')).toBe(
      '2026-03-08T07:30:00.000Z'
    )
  })

  test('takes the earlier instant of a wall clock fall-back repeats, either side of UTC', () => {
    expect(instantFromZonedWallClock(floating('2026-10-25T02:30:00'), 'Europe/Paris')).toBe(
      '2026-10-25T00:30:00.000Z'
    )
    expect(instantFromZonedWallClock(floating('2026-11-01T01:30:00'), 'America/New_York')).toBe(
      '2026-11-01T05:30:00.000Z'
    )
  })

  test('handles a half-hour offset and a half-hour daylight-saving change', () => {
    expect(placeInZone('2026-09-23T18:45:00.000Z', 'Asia/Kolkata')).toBe('2026-09-24T00:15:00')
    expect(instantFromZonedWallClock(floating('2026-09-24T00:15:00'), 'Asia/Kolkata')).toBe(
      '2026-09-23T18:45:00.000Z'
    )
    // Lord Howe moves its clocks by thirty minutes on 5 April 2026.
    const stored = '2026-04-05T15:45:00.000Z'
    expect(
      instantFromZonedWallClock(
        floating(placeInZone(stored, 'Australia/Lord_Howe')),
        'Australia/Lord_Howe'
      )
    ).toBe(stored)
  })

  test('round-trips every unambiguous instant around both changes', () => {
    const zones = ['Europe/Paris', 'America/New_York', 'Asia/Kolkata', 'Australia/Sydney']
    const starts = [
      '2026-03-28T20:00:00.000Z',
      '2026-10-24T20:00:00.000Z',
      '2026-11-01T00:00:00.000Z',
    ]
    // The second reading of a repeated hour shares its wall clock with the first,
    // so it resolves to the first: the one instant a floating wall clock cannot name.
    const secondReadings: readonly (readonly [string, string])[] = [
      ['Europe/Paris', '2026-10-25T01:00:00.000Z'],
      ['Europe/Paris', '2026-10-25T01:30:00.000Z'],
      ['America/New_York', '2026-11-01T06:00:00.000Z'],
      ['America/New_York', '2026-11-01T06:30:00.000Z'],
    ]
    const drifts = zones.flatMap((zone) =>
      starts.flatMap((start) =>
        Array.from({ length: 24 }, (_, step) =>
          new Date(Date.parse(start) + step * 1_800_000).toISOString()
        )
          .filter((stored) => existsLocally(placeInZone(stored, zone)))
          .filter(
            (stored) =>
              instantFromZonedWallClock(floating(placeInZone(stored, zone)), zone) !== stored
          )
          .map((stored) => `${zone} ${stored}`)
      )
    )
    expect(drifts).toEqual(
      secondReadings
        .filter(([zone, stored]) => existsLocally(placeInZone(stored, zone)))
        .map(([zone, stored]) => `${zone} ${stored}`)
    )
  })

  test('reads the browser clock for `local` or a zone Intl does not know', () => {
    const local = floating('2026-09-23T05:49:00')
    expect(instantFromZonedWallClock(local, 'local')).toBe(local.toISOString())
    expect(instantFromZonedWallClock(local, 'Mars/Olympus')).toBe(local.toISOString())
    expect(placeInZone('2026-09-23T09:49:00.000Z', 'local')).toBe('2026-09-23T09:49:00.000Z')
  })

  test('round-trips through placeInZone', () => {
    const stored = '2026-03-29T08:15:00.000Z'
    expect(
      instantFromZonedWallClock(floating(placeInZone(stored, 'Asia/Tokyo')), 'Asia/Tokyo')
    ).toBe(stored)
  })

  test('falls back to the local reading when no zone is named', () => {
    const local = floating('2026-09-23T05:49:00')
    expect(instantFromZonedWallClock(local, undefined)).toBe(local.toISOString())
  })
})
