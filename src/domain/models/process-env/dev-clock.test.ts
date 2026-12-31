/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  devTimelineInstant,
  parseSovriumDevClock,
  readSovriumDevClock,
  serverNow,
  SOVRIUM_DEV_CLOCK_VAR,
} from './dev-clock'

const PINNED = '2026-09-24T10:00:00+02:00'

describe('parseSovriumDevClock', () => {
  test('is unset when the variable is absent, empty or whitespace', () => {
    expect(parseSovriumDevClock({})).toBeUndefined()
    expect(parseSovriumDevClock({ [SOVRIUM_DEV_CLOCK_VAR]: '' })).toBeUndefined()
    expect(parseSovriumDevClock({ [SOVRIUM_DEV_CLOCK_VAR]: '  ' })).toBeUndefined()
  })

  test('reads an ISO 8601 instant with its offset', () => {
    expect(parseSovriumDevClock({ [SOVRIUM_DEV_CLOCK_VAR]: PINNED })?.toISOString()).toBe(
      '2026-09-24T08:00:00.000Z'
    )
  })

  test('reads a calendar date as UTC midnight, and a date-time without offset as UTC', () => {
    expect(parseSovriumDevClock({ [SOVRIUM_DEV_CLOCK_VAR]: '2026-09-24' })?.toISOString()).toBe(
      '2026-09-24T00:00:00.000Z'
    )
    expect(
      parseSovriumDevClock({ [SOVRIUM_DEV_CLOCK_VAR]: '2026-09-24T10:30' })?.toISOString()
    ).toBe('2026-09-24T10:30:00.000Z')
  })

  test('refuses a value that is not ISO 8601, naming the variable, the value and the format', () => {
    expect(() => parseSovriumDevClock({ [SOVRIUM_DEV_CLOCK_VAR]: 'next wednesday' })).toThrow(
      /SOVRIUM_DEV_CLOCK.*ISO 8601.*"next wednesday"/
    )
    expect(() => parseSovriumDevClock({ [SOVRIUM_DEV_CLOCK_VAR]: 'September 24, 2026' })).toThrow(
      /ISO 8601/
    )
    expect(() => parseSovriumDevClock({ [SOVRIUM_DEV_CLOCK_VAR]: '2026-13-45' })).toThrow(
      /ISO 8601/
    )
  })

  test('refuses a calendar day that does not exist rather than rolling it over', () => {
    expect(() => parseSovriumDevClock({ [SOVRIUM_DEV_CLOCK_VAR]: '2026-02-30' })).toThrow(
      /ISO 8601/
    )
    expect(parseSovriumDevClock({ [SOVRIUM_DEV_CLOCK_VAR]: '2028-02-29' })?.toISOString()).toBe(
      '2028-02-29T00:00:00.000Z'
    )
  })

  test('refuses any value under NODE_ENV=production, naming the variable', () => {
    expect(() =>
      parseSovriumDevClock({ [SOVRIUM_DEV_CLOCK_VAR]: PINNED, NODE_ENV: 'production' })
    ).toThrow(/SOVRIUM_DEV_CLOCK.*NODE_ENV=production/)
  })

  test('refuses any value on a public origin with NODE_ENV unset, naming the variable and BASE_URL', () => {
    expect(() =>
      parseSovriumDevClock({ [SOVRIUM_DEV_CLOCK_VAR]: PINNED, BASE_URL: 'https://app.example.com' })
    ).toThrow(/SOVRIUM_DEV_CLOCK.*BASE_URL/)
    expect(() =>
      parseSovriumDevClock({ [SOVRIUM_DEV_CLOCK_VAR]: PINNED, SOVRIUM_BIND_HOST: '0.0.0.0' })
    ).toThrow(/SOVRIUM_DEV_CLOCK/)
  })

  test('refuses any value when TRUSTED_PROXY_HOPS is set, naming both variables', () => {
    expect(() =>
      parseSovriumDevClock({ [SOVRIUM_DEV_CLOCK_VAR]: PINNED, TRUSTED_PROXY_HOPS: '1' })
    ).toThrow(/SOVRIUM_DEV_CLOCK.*TRUSTED_PROXY_HOPS/)
    expect(
      readSovriumDevClock({ [SOVRIUM_DEV_CLOCK_VAR]: PINNED, TRUSTED_PROXY_HOPS: '1' })
    ).toBeUndefined()
  })

  test('says, behind a declared proxy, which variable to unset and that the proxy setting stays', () => {
    expect(() =>
      parseSovriumDevClock({ [SOVRIUM_DEV_CLOCK_VAR]: PINNED, TRUSTED_PROXY_HOPS: '2' })
    ).toThrow(
      'SOVRIUM_DEV_CLOCK is a development setting and is refused when TRUSTED_PROXY_HOPS is set, since a declared reverse proxy means this instance is reached from elsewhere. Unset SOVRIUM_DEV_CLOCK to start the server or run the seed; TRUSTED_PROXY_HOPS can stay as it is.'
    )
  })

  test('accepts a loopback BASE_URL', () => {
    expect(
      parseSovriumDevClock({ [SOVRIUM_DEV_CLOCK_VAR]: PINNED, BASE_URL: 'http://localhost:3000' })
    ).toBeDefined()
  })
})

describe('readSovriumDevClock and serverNow', () => {
  test('answer at the pinned instant when one is set', () => {
    const env = { [SOVRIUM_DEV_CLOCK_VAR]: PINNED }
    expect(readSovriumDevClock(env)?.toISOString()).toBe('2026-09-24T08:00:00.000Z')
    expect(serverNow(env).toISOString()).toBe('2026-09-24T08:00:00.000Z')
  })

  test('never throw: an unreadable or production value reads as unset', () => {
    expect(readSovriumDevClock({ [SOVRIUM_DEV_CLOCK_VAR]: 'next wednesday' })).toBeUndefined()
    expect(
      readSovriumDevClock({ [SOVRIUM_DEV_CLOCK_VAR]: PINNED, NODE_ENV: 'production' })
    ).toBeUndefined()
    expect(
      readSovriumDevClock({ [SOVRIUM_DEV_CLOCK_VAR]: PINNED, BASE_URL: 'https://app.example.com' })
    ).toBeUndefined()
  })

  test('serverNow is the real clock when nothing is pinned', () => {
    const before = Date.now()
    const now = serverNow({}).getTime()
    expect(now).toBeGreaterThanOrEqual(before)
    expect(now).toBeLessThanOrEqual(Date.now())
  })
})

describe('devTimelineInstant', () => {
  const pinned = new Date('2026-09-24T08:00:00.000Z')
  const bootedAt = new Date('2026-10-17T09:00:00.000Z')

  test('places an instant after the pinned one by the real time elapsed since boot', () => {
    const at = new Date('2026-10-17T09:00:05.250Z')
    expect(devTimelineInstant(at, pinned, bootedAt).toISOString()).toBe('2026-09-24T08:00:05.250Z')
  })

  test('keeps two instants one second apart one second apart', () => {
    const first = devTimelineInstant(new Date('2026-10-17T09:01:00.000Z'), pinned, bootedAt)
    const second = devTimelineInstant(new Date('2026-10-17T09:01:01.000Z'), pinned, bootedAt)
    expect(second.getTime() - first.getTime()).toBe(1000)
  })

  test('answers the real instant unchanged when nothing is pinned', () => {
    const at = new Date('2026-10-17T09:00:05.000Z')
    expect(devTimelineInstant(at, undefined, bootedAt)).toBe(at)
  })
})
