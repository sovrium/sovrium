/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeBase58 } from './base58'

const hexOf = (bytes: Uint8Array | undefined): string | undefined =>
  bytes === undefined ? undefined : Buffer.from(bytes).toString('hex')

/** The Bitcoin project's base58 vectors (`base58_encode_decode.json`). */
const VECTORS: readonly (readonly [string, string])[] = [
  ['61', '2g'],
  ['626262', 'a3gV'],
  ['636363', 'aPEr'],
  ['73696d706c792061206c6f6e6720737472696e67', '2cFupjhnEsSn59qHXstmK2ffpLv2'],
  ['00eb15231dfceb60925886b67d065299925915aeb172c06647', '1NS17iag9jJgTHD1VXjvLCEnZuQ3rJDE9L'],
  ['516b6fcd0f', 'ABnLTmg'],
  ['bf4f89001e670274dd', '3SEo3LWLoPntC'],
  ['572e4794', '3EFU7m'],
  ['ecac89cad93923c02321', 'EJDM8drfXA6uyA'],
  ['10c8511e', 'Rt5zm'],
  ['00000000000000000000', '1111111111'],
]

describe('decodeBase58', () => {
  test.each(VECTORS)('reads %s from %s', (hex, text) => {
    expect(hexOf(decodeBase58(text))).toBe(hex)
  })

  test('refuses a character outside the Bitcoin alphabet', () => {
    expect(decodeBase58('0OIl')).toBeUndefined()
    expect(decodeBase58('2g0')).toBeUndefined()
    expect(decodeBase58('a3g+')).toBeUndefined()
  })

  test('refuses empty and overlong text', () => {
    expect(decodeBase58('')).toBeUndefined()
    expect(decodeBase58('2'.repeat(129))).toBeUndefined()
  })
})
