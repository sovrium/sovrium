/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Base58 in the Bitcoin alphabet, the form Solana writes its addresses and
 * signatures in: no `0`, `O`, `I` or `l`, and each leading `1` stands for one
 * leading zero byte. Read only: the engine never writes base58.
 */

/** The Bitcoin base58 alphabet. */
export const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

/** The longest text read: a 64-byte signature takes at most 88 characters. */
const MAX_BASE58_LENGTH = 128

/**
 * The bytes `text` writes in base58, or `undefined` when it holds a character
 * outside the alphabet, is empty, or is longer than any value the engine reads.
 */
export const decodeBase58 = (text: string): Uint8Array | undefined => {
  if (text.length === 0 || text.length > MAX_BASE58_LENGTH) return undefined
  const digits = [...text].map((character) => BASE58_ALPHABET.indexOf(character))
  if (digits.some((digit) => digit < 0)) return undefined
  const value = digits.reduce((total, digit) => total * 58n + BigInt(digit), 0n)
  const leadingZeros = digits.findIndex((digit) => digit !== 0)
  const zeros = leadingZeros === -1 ? digits.length : leadingZeros
  const hex = value === 0n ? '' : value.toString(16)
  const even = hex.length % 2 === 0 ? hex : `0${hex}`
  const body = Array.from({ length: even.length / 2 }, (_, index) =>
    Number.parseInt(even.slice(index * 2, index * 2 + 2), 16)
  )
  return Uint8Array.from([...Array.from({ length: zeros }, () => 0), ...body])
}
