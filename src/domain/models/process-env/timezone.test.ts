/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { instanceZoneId, parseSovriumTimezone, SOVRIUM_TIMEZONE_VAR } from './timezone'

describe('parseSovriumTimezone', () => {
  test('defaults to UTC when unset, empty or whitespace', () => {
    expect(parseSovriumTimezone({})).toEqual({ zoneId: 'UTC' })
    expect(parseSovriumTimezone({ [SOVRIUM_TIMEZONE_VAR]: '' })).toEqual({ zoneId: 'UTC' })
    expect(parseSovriumTimezone({ [SOVRIUM_TIMEZONE_VAR]: '   ' })).toEqual({ zoneId: 'UTC' })
  })

  test('accepts an IANA zone, trimmed', () => {
    expect(parseSovriumTimezone({ [SOVRIUM_TIMEZONE_VAR]: 'Europe/Paris' }).zoneId).toBe(
      'Europe/Paris'
    )
    expect(parseSovriumTimezone({ [SOVRIUM_TIMEZONE_VAR]: ' Asia/Tokyo ' }).zoneId).toBe(
      'Asia/Tokyo'
    )
  })

  test('ignores POSIX TZ entirely', () => {
    expect(parseSovriumTimezone({ TZ: 'Asia/Tokyo' }).zoneId).toBe('UTC')
  })

  test.each(['Mars/Olympus', 'Europe/Pari', 'not a zone'])(
    'refuses %p, naming the variable and the value',
    (value) => {
      expect(() => parseSovriumTimezone({ [SOVRIUM_TIMEZONE_VAR]: value })).toThrow(
        SOVRIUM_TIMEZONE_VAR
      )
      expect(() => parseSovriumTimezone({ [SOVRIUM_TIMEZONE_VAR]: value })).toThrow(value)
    }
  )
})

describe('instanceZoneId', () => {
  test('reads the zone, and UTC when unset or unknown', () => {
    expect(instanceZoneId({ SOVRIUM_TIMEZONE: 'Europe/Paris' })).toBe('Europe/Paris')
    expect(instanceZoneId({})).toBe('UTC')
    expect(instanceZoneId({ SOVRIUM_TIMEZONE: 'Mars/Olympus' })).toBe('UTC')
  })
})
