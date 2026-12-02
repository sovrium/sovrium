/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The Solana half of wallet sign-in: whether a base58 Ed25519 signature of a
 * message's UTF-8 bytes is the one a base58 address (the 32 bytes of its
 * public key) makes, on `@noble/curves`' Ed25519 ([internal ref] D2).
 *
 * Before verifying, a key no wallet holds is refused: a public key of small
 * order (the identity point and the seven others, which satisfy a signature
 * for any message), and a key, an `R` or an `S` not written in its canonical
 * form. The verification itself is RFC 8032's strict one, not ZIP-215's.
 */

import { ed25519 } from '@noble/curves/ed25519.js'
import { decodeBase58 } from '@/domain/kernel/format/base58'

const KEY_BYTES = 32
const SIGNATURE_BYTES = 64

/** The order of the Ed25519 group: an `S` at or above it is not canonical. */
const GROUP_ORDER = ed25519.Point.CURVE().n

const littleEndian = (bytes: Uint8Array): bigint =>
  bytes.reduceRight((total, byte) => total * 256n + BigInt(byte), 0n)

/** The point `bytes` writes, when it writes one in its canonical form; `undefined` otherwise. */
const canonicalPoint = (bytes: Uint8Array) => {
  try {
    const point = ed25519.Point.fromBytes(bytes, false)
    const written = point.toBytes()
    return written.every((byte, index) => byte === bytes[index]) ? point : undefined
  } catch {
    // Not a point of the curve at all.
    return undefined
  }
}

/**
 * Whether `publicKey` and `signature` (raw bytes) are of a shape a wallet can
 * hold and make: a canonical key not of small order, a canonical `R`, and an
 * `S` below the group order.
 */
const isAcceptableEd25519Pair = (publicKey: Uint8Array, signature: Uint8Array): boolean => {
  if (publicKey.byteLength !== KEY_BYTES || signature.byteLength !== SIGNATURE_BYTES) return false
  const key = canonicalPoint(publicKey)
  if (key === undefined || key.isSmallOrder()) return false
  if (canonicalPoint(signature.slice(0, 32)) === undefined) return false
  return littleEndian(signature.slice(32)) < GROUP_ORDER
}

/** Whether raw `signature` is `publicKey`'s Ed25519 signature of `message`. */
export const isEd25519SignatureOf = (
  message: Uint8Array,
  signature: Uint8Array,
  publicKey: Uint8Array
): boolean => {
  if (!isAcceptableEd25519Pair(publicKey, signature)) return false
  try {
    return ed25519.verify(signature, message, publicKey, { zip215: false })
  } catch {
    return false
  }
}

/** Whether `signatureBase58` is `addressBase58`'s Ed25519 signature of `message`. */
export const isSolanaSignatureOf = (
  message: string,
  signatureBase58: string,
  addressBase58: string
): boolean => {
  const publicKey = decodeBase58(addressBase58)
  const signature = decodeBase58(signatureBase58)
  if (publicKey === undefined || signature === undefined) return false
  return isEd25519SignatureOf(new TextEncoder().encode(message), signature, publicKey)
}
