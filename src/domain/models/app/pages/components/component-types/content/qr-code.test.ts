/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { QrCodeEccSchema, QrCodeTypeLiteral, qrCodeFields } from './qr-code'

describe('QrCodeTypeLiteral', () => {
  const decode = Schema.decodeUnknownSync(QrCodeTypeLiteral)

  test('should accept "qr-code"', () => {
    expect(decode('qr-code')).toBe('qr-code')
  })

  test('should reject other values', () => {
    expect(() => decode('qrcode')).toThrow()
    expect(() => decode('qr')).toThrow()
  })
})

describe('QrCodeEccSchema', () => {
  const decode = Schema.decodeUnknownSync(QrCodeEccSchema)

  test('should accept every error-correction level the encoder knows', () => {
    // The four levels mirror `EccLevel` in @/domain/models/app/links/qr-code-tables.ts.
    // A level this schema accepts that the encoder does not would decode
    // cleanly and then fail at render time.
    expect(decode('L')).toBe('L')
    expect(decode('M')).toBe('M')
    expect(decode('Q')).toBe('Q')
    expect(decode('H')).toBe('H')
  })

  test('should reject a lowercase level', () => {
    expect(() => decode('h')).toThrow()
  })
})

describe('qrCodeFields', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(qrCodeFields))

  test('should accept a link-bound component', () => {
    expect(decode({ link: 'event-checkin' })).toEqual({ link: 'event-checkin' })
  })

  test('should accept a value-bound component with size and ecc', () => {
    expect(decode({ value: 'https://example.com/anything', size: 240, ecc: 'H' })).toEqual({
      value: 'https://example.com/anything',
      size: 240,
      ecc: 'H',
    })
  })

  test('should reject an empty link or value', () => {
    // An empty payload encodes a symbol that resolves to nothing — a printed
    // code that fails in the field, months later, where nobody can fix it.
    expect(() => decode({ link: '' })).toThrow()
    expect(() => decode({ value: '' })).toThrow()
  })

  test('should reject a non-positive or fractional size', () => {
    expect(() => decode({ value: 'x', size: 0 })).toThrow()
    expect(() => decode({ value: 'x', size: -240 })).toThrow()
    expect(() => decode({ value: 'x', size: 24.5 })).toThrow()
  })

  test('should NOT enforce link/value exclusivity at the field level', () => {
    // Two independent optional fields cannot state "exactly one of". The rule
    // lives in `qr-code-validation.ts` and is asserted there; this test pins
    // WHERE the boundary is, so a later reader does not conclude the exclusion
    // was forgotten.
    expect(decode({ link: 'a', value: 'https://example.com' })).toBeDefined()
    expect(decode({})).toBeDefined()
  })
})
