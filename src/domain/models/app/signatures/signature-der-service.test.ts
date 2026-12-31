/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Buffer } from 'node:buffer'
import { describe, expect, test } from 'bun:test'
import { OID, compareOctets, derObjectIdentifier, derSetOf, derTlv } from './signature-der-service'

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')

describe('derObjectIdentifier', () => {
  test('spells id-data as DER', () => {
    expect(hex(derObjectIdentifier(OID.data))).toBe('06092a864886f70d010701')
  })

  test('spells a multi-octet arc', () => {
    expect(hex(derObjectIdentifier(OID.sha256))).toBe('0609608648016503040201')
  })
})

describe('derTlv', () => {
  test('uses the long length form past 127 octets', () => {
    expect(hex(derTlv(0x04, new Uint8Array(200)).subarray(0, 3))).toBe('0481c8')
    expect(hex(derTlv(0x04, new Uint8Array(16_384)).subarray(0, 4))).toBe('04824000')
  })
})

describe('derSetOf', () => {
  test('sorts its members by encoding, as DER requires', () => {
    const set = derSetOf([Uint8Array.of(0x04, 0x01, 0x02), Uint8Array.of(0x02, 0x01, 0x05)])
    expect(hex(set)).toBe('3106020105040102')
  })

  test('orders a prefix before the longer encoding', () => {
    expect(compareOctets(Uint8Array.of(1), Uint8Array.of(1, 0))).toBeLessThan(0)
    expect(compareOctets(Uint8Array.of(2), Uint8Array.of(1, 9))).toBeGreaterThan(0)
  })
})
