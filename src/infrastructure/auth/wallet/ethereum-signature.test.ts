/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { secp256k1 } from '@noble/curves/secp256k1.js'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { describe, expect, test } from 'bun:test'
import {
  checksumEthereumAddress,
  isEthereumSignatureOf,
  recoverEthereumSigner,
} from './ethereum-signature'

/** The web3 documentation's example key, and the address it holds. */
const SECRET = Uint8Array.from(
  Buffer.from('4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318', 'hex')
)
const ADDRESS = '0x2c7536E3605D9C16a7a3D7b1898e529396a65c23'

const MESSAGE = 'atelier-lumen.example wants you to sign in with your Ethereum account:'

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')

/** r, s and the recovery bit of `personal_sign` over `message`. */
const signParts = (message: string) => {
  const bytes = new TextEncoder().encode(message)
  const prefix = new TextEncoder().encode(`\x19Ethereum Signed Message:\n${String(bytes.length)}`)
  const digest = keccak_256(Uint8Array.from([...prefix, ...bytes]))
  const signed = secp256k1.sign(digest, SECRET, { prehash: false, format: 'recovered' })
  return { recovery: signed[0] ?? 0, rs: signed.slice(1) }
}

const signatureOf = (rs: Uint8Array, v: number): string =>
  `0x${hex(rs)}${v.toString(16).padStart(2, '0')}`

describe('checksumEthereumAddress', () => {
  test.each([
    '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
    '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359',
    '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB',
    '0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb',
  ])('writes the EIP-55 vector %s', (address) => {
    expect(checksumEthereumAddress(address.slice(2).toLowerCase())).toBe(address)
  })
})

describe('recoverEthereumSigner', () => {
  test('recovers the signer, the recovery byte written 27/28 or 0/1', () => {
    const { recovery, rs } = signParts(MESSAGE)
    expect(recoverEthereumSigner(MESSAGE, signatureOf(rs, 27 + recovery))).toBe(
      ADDRESS.toLowerCase()
    )
    expect(recoverEthereumSigner(MESSAGE, signatureOf(rs, recovery))).toBe(ADDRESS.toLowerCase())
    expect(isEthereumSignatureOf(MESSAGE, signatureOf(rs, 27 + recovery), ADDRESS)).toBe(true)
  })

  test('another message does not recover the signer', () => {
    const { recovery, rs } = signParts(MESSAGE)
    expect(isEthereumSignatureOf(`${MESSAGE} `, signatureOf(rs, 27 + recovery), ADDRESS)).toBe(
      false
    )
  })

  test('refuses a high-s signature, the same signature written a second way', () => {
    const { recovery, rs } = signParts(MESSAGE)
    const s = BigInt(`0x${hex(rs.slice(32))}`)
    const high = (secp256k1.Point.CURVE().n - s).toString(16).padStart(64, '0')
    const flipped = `0x${hex(rs.slice(0, 32))}${high}${(28 - recovery).toString(16)}`
    expect(recoverEthereumSigner(MESSAGE, flipped)).toBeUndefined()
  })

  test('refuses a signature that is not 65 bytes, or carries another recovery byte', () => {
    const { recovery, rs } = signParts(MESSAGE)
    expect(recoverEthereumSigner(MESSAGE, signatureOf(rs.slice(1), 27 + recovery))).toBeUndefined()
    expect(recoverEthereumSigner(MESSAGE, `${signatureOf(rs, 27)}00`)).toBeUndefined()
    expect(recoverEthereumSigner(MESSAGE, signatureOf(rs, 29))).toBeUndefined()
    expect(recoverEthereumSigner(MESSAGE, 'not a signature')).toBeUndefined()
  })
})
