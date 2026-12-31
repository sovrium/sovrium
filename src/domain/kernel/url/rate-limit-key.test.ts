/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseIpv6Groups, toRateLimitKey } from './rate-limit-key'

describe('toRateLimitKey', () => {
  test('keeps an IPv4 address as it is', () => {
    expect(toRateLimitKey('198.51.100.20')).toBe('198.51.100.20')
    expect(toRateLimitKey('  198.51.100.20 ')).toBe('198.51.100.20')
  })

  test('keys an IPv6 address by its /64', () => {
    expect(toRateLimitKey('2001:db8:4a1:7c0::1')).toBe('2001:db8:4a1:7c0::/64')
    expect(toRateLimitKey('2001:db8:4a1:7c0:9f3a::2')).toBe('2001:db8:4a1:7c0::/64')
  })

  test('keys every spelling of one /64 the same', () => {
    const expected = '2001:db8:4a1:7c0::/64'
    expect(toRateLimitKey('2001:0DB8:04A1:07C0:FFFF:0000:0000:0001')).toBe(expected)
    expect(toRateLimitKey('2001:DB8:4A1:7C0::1e')).toBe(expected)
    expect(toRateLimitKey('[2001:db8:4a1:7c0::1]')).toBe(expected)
    expect(toRateLimitKey('2001:db8:4a1:7c0::1%eth0')).toBe(expected)
  })

  test('keeps neighbouring /64s apart', () => {
    expect(toRateLimitKey('2001:db8:4a1:7c1::1')).toBe('2001:db8:4a1:7c1::/64')
  })

  test('handles a compressed prefix', () => {
    expect(toRateLimitKey('::1')).toBe('0:0:0:0::/64')
    expect(toRateLimitKey('fe80::1')).toBe('fe80:0:0:0::/64')
    expect(toRateLimitKey('2001:db8::')).toBe('2001:db8:0:0::/64')
  })

  test('keys an IPv4-mapped address as the IPv4 address it carries', () => {
    expect(toRateLimitKey('::ffff:198.51.100.20')).toBe('198.51.100.20')
    expect(toRateLimitKey('::FFFF:198.51.100.21')).toBe('198.51.100.21')
    expect(toRateLimitKey('::ffff:c633:6414')).toBe('198.51.100.20')
    expect(toRateLimitKey('0:0:0:0:0:ffff:198.51.100.20')).toBe('198.51.100.20')
  })

  test('keys a non-mapped embedded IPv4 by its /64', () => {
    expect(toRateLimitKey('64:ff9b::198.51.100.20')).toBe('64:ff9b:0:0::/64')
  })

  test('falls back to the raw value when it is not an address', () => {
    expect(toRateLimitKey('not-an-address')).toBe('not-an-address')
    expect(toRateLimitKey('2001:db8::1::2')).toBe('2001:db8::1::2')
    expect(toRateLimitKey('2001:db8:zz::1')).toBe('2001:db8:zz::1')
    expect(toRateLimitKey('1:2:3:4:5:6:7')).toBe('1:2:3:4:5:6:7')
    expect(toRateLimitKey('::ffff:999.1.1.1')).toBe('::ffff:999.1.1.1')
    expect(toRateLimitKey('')).toBe('')
  })
})

describe('parseIpv6Groups', () => {
  test('expands a compressed address to eight groups', () => {
    expect(parseIpv6Groups('2001:db8::1')).toEqual([0x20_01, 0xd_b8, 0, 0, 0, 0, 0, 1])
  })

  test('refuses an address with too many groups for its compression', () => {
    expect(parseIpv6Groups('1:2:3:4:5:6:7:8::')).toBeUndefined()
    expect(parseIpv6Groups('1:2:3:4:5:6:7:8:9')).toBeUndefined()
  })

  test('accepts a dotted IPv4 only as the last 32 bits', () => {
    expect(parseIpv6Groups('::1.2.3.4')).toEqual([0, 0, 0, 0, 0, 0, 0x1_02, 0x3_04])
    expect(parseIpv6Groups('1:2:3:4:5:6:1.2.3.4')).toEqual([1, 2, 3, 4, 5, 6, 0x1_02, 0x3_04])
    expect(parseIpv6Groups('1.2.3.4::')).toBeUndefined()
    expect(parseIpv6Groups('1:1.2.3.4::5')).toBeUndefined()
    expect(parseIpv6Groups('1.2.3.4:1:2:3:4:5:6')).toBeUndefined()
  })
})
