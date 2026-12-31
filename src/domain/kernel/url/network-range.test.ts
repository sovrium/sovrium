/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { rangeContains, readNetworkRange } from './network-range'

const rangeOf = (written: string) => {
  const reading = readNetworkRange(written)
  if (!reading.ok) throw new Error(`${written}: ${reading.why}`)
  return reading.range
}

const contains = (written: string, address: string): boolean =>
  rangeContains(rangeOf(written), address)

describe('readNetworkRange', () => {
  test('reads IPv4 and IPv6 addresses and ranges', () => {
    expect(rangeOf('203.0.113.0/24')).toEqual({ family: 4, bytes: [203, 0, 113, 0], prefix: 24 })
    expect(rangeOf('198.51.100.7')).toMatchObject({ family: 4, prefix: 32 })
    expect(rangeOf('2001:db8:42::/48')).toMatchObject({ family: 6, prefix: 48 })
    expect(rangeOf('::1')).toMatchObject({ family: 6, prefix: 128 })
    expect(rangeOf('0.0.0.0/0')).toMatchObject({ family: 4, prefix: 0 })
  })

  test('reads an IPv4-mapped IPv6 address as IPv4', () => {
    expect(rangeOf('::ffff:203.0.113.7')).toEqual({
      family: 4,
      bytes: [203, 0, 113, 7],
      prefix: 32,
    })
  })

  test('refuses what is not a range', () => {
    for (const written of [
      '203.0.113.0/33',
      '2001:db8::/129',
      '203.0.113.256',
      '203.0.113',
      '203.0.113.07',
      'office',
      '203.0.113.0/24/8',
      '203.0.113.7/24',
      '2001:db8:42::1/48',
      '[2001:db8::1]',
      '203.0.113.0/-1',
      '',
    ]) {
      expect(readNetworkRange(written).ok, written).toBe(false)
    }
  })
})

describe('rangeContains', () => {
  test('matches an IPv4 range by prefix', () => {
    expect(contains('203.0.113.0/24', '203.0.113.7')).toBe(true)
    expect(contains('203.0.113.0/24', '203.0.114.7')).toBe(false)
    expect(contains('10.0.0.0/8', '10.255.255.255')).toBe(true)
    expect(contains('0.0.0.0/0', '198.51.100.9')).toBe(true)
  })

  test('matches an IPv6 range in any spelling', () => {
    expect(contains('2001:db8:42::/48', '2001:0db8:0042:0001::7')).toBe(true)
    expect(contains('2001:db8:42::/48', '2001:db8:43::7')).toBe(false)
    expect(contains('::1', '0:0:0:0:0:0:0:1')).toBe(true)
  })

  test('matches an IPv4-mapped client address against an IPv4 range', () => {
    expect(contains('203.0.113.0/24', '::ffff:203.0.113.7')).toBe(true)
    expect(contains('127.0.0.0/8', '::ffff:127.0.0.1')).toBe(true)
  })

  test('never matches across families, nor an unreadable address', () => {
    expect(contains('0.0.0.0/0', '2001:db8::7')).toBe(false)
    expect(contains('::/0', '203.0.113.7')).toBe(false)
    expect(contains('0.0.0.0/0', 'unknown')).toBe(false)
  })
})
