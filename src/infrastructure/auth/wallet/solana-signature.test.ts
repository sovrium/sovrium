/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { ed25519 } from '@noble/curves/ed25519.js'
import { describe, expect, test } from 'bun:test'
import { BASE58_ALPHABET } from '@/domain/kernel/format/base58'
import { isEd25519SignatureOf, isSolanaSignatureOf } from './solana-signature'

const bytes = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex, 'hex'))

/** Base58 written the long way, for the test only (the engine never writes it). */
const base58 = (raw: Uint8Array): string => {
  const value = BigInt(`0x${Buffer.from(raw).toString('hex') || '0'}`)
  const digits = (n: bigint): string =>
    n === 0n ? '' : digits(n / 58n) + (BASE58_ALPHABET[Number(n % 58n)] ?? '')
  const zeros = raw.findIndex((byte) => byte !== 0)
  return '1'.repeat(zeros === -1 ? raw.length : zeros) + digits(value)
}

/** RFC 8032 section 7.1, tests 1 and 2. */
const RFC8032 = [
  {
    publicKey: 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
    message: '',
    signature:
      'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
  },
  {
    publicKey: '3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c',
    message: '72',
    signature:
      '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00',
  },
]

/** The eight small-order points of Ed25519, as keys. */
const SMALL_ORDER_KEYS = [
  '0100000000000000000000000000000000000000000000000000000000000000',
  'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
  '0000000000000000000000000000000000000000000000000000000000000000',
  '0000000000000000000000000000000000000000000000000000000000000080',
  'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a',
  'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa',
  '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05',
  '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85',
]

const GROUP_ORDER = ed25519.Point.CURVE().n

const toLittleEndian = (value: bigint): Uint8Array =>
  Uint8Array.from({ length: 32 }, (_, index) => Number((value >> BigInt(8 * index)) & 0xffn))

const fromLittleEndian = (raw: Uint8Array): bigint =>
  raw.reduceRight((total, byte) => total * 256n + BigInt(byte), 0n)

describe('isEd25519SignatureOf', () => {
  test.each(RFC8032)('accepts the RFC 8032 vector for key $publicKey', (vector) => {
    expect(
      isEd25519SignatureOf(bytes(vector.message), bytes(vector.signature), bytes(vector.publicKey))
    ).toBe(true)
  })

  test.each(SMALL_ORDER_KEYS)('refuses the small-order key %s, whatever the signature', (key) => {
    const vector = RFC8032[0]!
    expect(isEd25519SignatureOf(bytes(''), bytes(vector.signature), bytes(key))).toBe(false)
  })

  test('refuses the identity-point forgery that verifies for any message', () => {
    // R = the identity point, S = 0: the equation holds for the identity key and any message
    const forged = Uint8Array.from([1, ...new Array<number>(63).fill(0)])
    const identity = bytes(SMALL_ORDER_KEYS[0]!)
    expect(isEd25519SignatureOf(new TextEncoder().encode('any message'), forged, identity)).toBe(
      false
    )
  })

  test('refuses a key not written in its canonical form', () => {
    const vector = RFC8032[0]!
    // y = p, the non-canonical spelling of y = 0
    const nonCanonical = 'edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f'
    expect(isEd25519SignatureOf(bytes(''), bytes(vector.signature), bytes(nonCanonical))).toBe(
      false
    )
  })

  test('refuses an S at or above the group order', () => {
    const vector = RFC8032[0]!
    const signature = bytes(vector.signature)
    const s = fromLittleEndian(signature.slice(32))
    for (const tooLarge of [s + GROUP_ORDER, GROUP_ORDER]) {
      const malleated = Uint8Array.from([...signature.slice(0, 32), ...toLittleEndian(tooLarge)])
      expect(isEd25519SignatureOf(bytes(''), malleated, bytes(vector.publicKey))).toBe(false)
    }
  })
})

describe('isSolanaSignatureOf', () => {
  const vector = RFC8032[1]!
  const address = base58(bytes(vector.publicKey))

  test('reads the address and the signature in base58', () => {
    const message = Buffer.from(vector.message, 'hex').toString('latin1')
    expect(isSolanaSignatureOf(message, base58(bytes(vector.signature)), address)).toBe(true)
  })

  test('refuses another message, a malformed signature and an address that is not a key', () => {
    expect(isSolanaSignatureOf('other', base58(bytes(vector.signature)), address)).toBe(false)
    expect(isSolanaSignatureOf('r', '2g', address)).toBe(false)
    expect(isSolanaSignatureOf('r', base58(bytes(vector.signature)), '2g')).toBe(false)
    expect(isSolanaSignatureOf('r', '0OIl', address)).toBe(false)
  })
})
