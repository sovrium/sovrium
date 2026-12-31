/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { truncateToNetwork } from './visitor-network-service'

describe('truncateToNetwork', () => {
  test('keeps the /24 of an IPv4 address', () => {
    expect(truncateToNetwork('203.0.113.17')).toBe('203.0.113.0')
    expect(truncateToNetwork('203.0.113.201')).toBe('203.0.113.0')
    expect(truncateToNetwork('198.51.100.17')).toBe('198.51.100.0')
    expect(truncateToNetwork(' 10.1.2.3 ')).toBe('10.1.2.0')
  })

  test('keeps the /48 of an IPv6 address, compressed or not', () => {
    expect(truncateToNetwork('2001:db8:4a:1::1')).toBe('2001:db8:4a::')
    expect(truncateToNetwork('2001:db8:4a:ffff::2')).toBe('2001:db8:4a::')
    expect(truncateToNetwork('2001:0DB8:004A:0001:0000:0000:0000:0001')).toBe('2001:db8:4a::')
    expect(truncateToNetwork('2001:db8:4b::1')).toBe('2001:db8:4b::')
    expect(truncateToNetwork('[2001:db8:4a::1]')).toBe('2001:db8:4a::')
    expect(truncateToNetwork('fe80::1%eth0')).toBe('fe80:0:0::')
    expect(truncateToNetwork('::1')).toBe('0:0:0::')
  })

  test('treats an IPv4-mapped IPv6 address as the IPv4 address it carries', () => {
    expect(truncateToNetwork('::ffff:203.0.113.17')).toBe('203.0.113.0')
    expect(truncateToNetwork('::FFFF:203.0.113.201')).toBe('203.0.113.0')
    expect(truncateToNetwork('::ffff:cb00:7111')).toBe('203.0.113.0')
  })

  test('collapses anything that is not an address into one empty bucket', () => {
    for (const malformed of [
      '',
      'unknown',
      'example.com',
      '203.0.113.17:8080',
      '256.1.1.1',
      '1.2.3',
      '::ffff:999.0.0.1',
      '2001:db8::1::2',
      '2001:db8:4a:1:2:3:4:5:6',
      'gggg::1',
    ]) {
      expect(truncateToNetwork(malformed), malformed).toBe('')
    }
  })
})
