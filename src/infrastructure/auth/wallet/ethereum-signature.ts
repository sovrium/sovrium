/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The Ethereum half of wallet sign-in: who signed a message with
 * `personal_sign` (EIP-191), and the EIP-55 checksum form of an address. The
 * one home of `@noble/curves` (secp256k1 only) and `@noble/hashes`
 * (Keccak-256), [internal ref] D2.
 *
 * Nothing here calls a chain: the address is recovered from the signature
 * itself, so a contract wallet, whose signature only a chain can check, never
 * matches. A signature is refused before recovery when it is not 65 bytes of
 * hex, when its recovery byte is none of 27, 28, 0 or 1, and when its `s` is in
 * the upper half of the curve order (EIP-2: the same signature written twice).
 */

import { secp256k1 } from '@noble/curves/secp256k1.js'
import { keccak_256 } from '@noble/hashes/sha3.js'

const SIGNATURE = /^0x[0-9a-fA-F]{130}$/

const hexOf = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')

/** The EIP-55 checksum form of `lowerHex` (40 hex digits, no `0x`), `0x` included. */
export const checksumEthereumAddress = (lowerHex: string): string => {
  const lower = lowerHex.toLowerCase()
  const hash = hexOf(keccak_256(new TextEncoder().encode(lower)))
  const letters = [...lower].map((character, index) =>
    Number.parseInt(hash[index] ?? '0', 16) >= 8 ? character.toUpperCase() : character
  )
  return `0x${letters.join('')}`
}

/** The digest `personal_sign` signs: the EIP-191 prefix, the byte length, the message. */
const personalMessageDigest = (message: string): Uint8Array => {
  const bytes = new TextEncoder().encode(message)
  const prefix = new TextEncoder().encode(`\x19Ethereum Signed Message:\n${String(bytes.length)}`)
  return keccak_256(Uint8Array.from([...prefix, ...bytes]))
}

/** The recovery bit a signature's last byte writes, or `undefined`. */
const recoveryOf = (byte: number): number | undefined => {
  if (byte === 27 || byte === 28) return byte - 27
  return byte === 0 || byte === 1 ? byte : undefined
}

/**
 * The address (lower-case hex, `0x` included) whose key signed `message` as
 * `personal_sign` does, or `undefined` when the signature cannot have been
 * made by any key: not 65 bytes, an unknown recovery byte, a high `s`, or a
 * point that does not recover.
 */
export const recoverEthereumSigner = (
  message: string,
  signatureHex: string
): string | undefined => {
  if (!SIGNATURE.test(signatureHex)) return undefined
  const bytes = Uint8Array.from(Buffer.from(signatureHex.slice(2), 'hex'))
  const recovery = recoveryOf(bytes[64] ?? -1)
  if (recovery === undefined) return undefined
  try {
    const signature = secp256k1.Signature.fromBytes(bytes.slice(0, 64), 'compact')
    if (signature.hasHighS()) return undefined
    const point = signature
      .addRecoveryBit(recovery)
      .recoverPublicKey(personalMessageDigest(message))
    const publicKey = point.toBytes(false)
    return `0x${hexOf(keccak_256(publicKey.slice(1)).slice(-20))}`
  } catch {
    // r or s out of range, or no point for this recovery bit: nobody signed it.
    return undefined
  }
}

/** Whether `signatureHex` is `address`'s `personal_sign` signature of `message`. */
export const isEthereumSignatureOf = (
  message: string,
  signatureHex: string,
  address: string
): boolean => recoverEthereumSigner(message, signatureHex) === address.toLowerCase()
