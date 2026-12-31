/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { generateKeyPairSync, X509Certificate } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import { derInteger, selfSignedCertificatePem } from './sso-saml-idp'

/** The content bytes of a short DER INTEGER, its tag and length checked. */
const contentOf = (der: Buffer): Buffer => {
  expect(der[0]).toBe(0x02)
  expect(der[1]).toBe(der.length - 2)
  return der.subarray(2)
}

describe('derInteger', () => {
  test('writes every serial in the fewest bytes, never as a negative number', () => {
    const wrong: string[] = []
    for (let head = 0; head < 0x1_00_00; head += 1) {
      const serial = Buffer.from([head >> 8, head & 0xff, 0x41, 0, 0, 0, 0, 7])
      const content = derInteger(serial).subarray(2)
      const [first = 0, second = 0] = content
      const negative = (first & 0x80) !== 0
      const padded = first === 0 && (second & 0x80) === 0
      const same = BigInt(`0x${content.toString('hex')}`) === BigInt(`0x${serial.toString('hex')}`)
      if (negative || padded || !same) wrong.push(serial.toString('hex'))
    }
    expect(wrong).toEqual([])
  })

  test('keeps one byte for zero, and the zero byte a high bit needs', () => {
    expect(contentOf(derInteger(Buffer.from([0, 0])))).toEqual(Buffer.from([0]))
    expect(contentOf(derInteger(Buffer.from([0, 0, 0x80])))).toEqual(Buffer.from([0, 0x80]))
    expect(contentOf(derInteger(Buffer.from([2])))).toEqual(Buffer.from([2]))
  })
})

describe('selfSignedCertificatePem', () => {
  test('is a certificate whatever byte its serial starts with', () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const read = ['0012345678904123', '0000345678904123', '0092345678904123', 'ff12345678904123']
      .map((serial) => Buffer.from(serial, 'hex'))
      .map((serial) => selfSignedCertificatePem(privateKey, publicKey, 'idp.example.com', serial))
      .map((pem) => new X509Certificate(pem))
    expect(read.map((certificate) => certificate.serialNumber.toUpperCase())).toEqual([
      '12345678904123',
      '345678904123',
      '92345678904123',
      'FF12345678904123',
    ])
    expect(read.every((certificate) => certificate.verify(publicKey))).toBe(true)
  })
})
