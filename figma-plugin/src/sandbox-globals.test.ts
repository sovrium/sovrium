/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { utf8, utf8Decode } from './sandbox-globals'

describe('utf8', () => {
  test("encodes as the platform's TextEncoder does, across all four byte lengths", () => {
    const text = 'a é € 𝄞 — Sovrium'
    expect([...utf8(text)]).toEqual([...new TextEncoder().encode(text)])
    expect([...utf8('')]).toEqual([])
  })
})

describe('utf8Decode', () => {
  const platform = new TextDecoder()

  test("decodes as the platform's TextDecoder does, across all four byte lengths", () => {
    const bytes = new TextEncoder().encode('a é € 𝄞 — Sovrium')
    expect(utf8Decode(bytes)).toBe(platform.decode(bytes))
    expect(utf8Decode(bytes.buffer)).toBe(platform.decode(bytes.buffer))
    expect(utf8Decode()).toBe('')
  })

  test('reads a view at its offset and drops a leading byte-order mark', () => {
    const bytes = Uint8Array.from([0x78, 0xef, 0xbb, 0xbf, 0x41, 0x42])
    const view = new DataView(bytes.buffer, 1)
    expect(utf8Decode(view)).toBe(platform.decode(view))
    expect(utf8Decode(view)).toBe('AB')
  })

  test('turns a stray byte and a truncated sequence into U+FFFD, as the platform does', () => {
    for (const malformed of [[0x41, 0xff, 0x42], [0x41, 0xe2, 0x82], [0x80]]) {
      const bytes = Uint8Array.from(malformed)
      expect(utf8Decode(bytes)).toBe(platform.decode(bytes))
    }
  })

  test('decodes the 64-letter Base64 alphabet, the only text Effect decodes in the sandbox', () => {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/='
    expect(utf8Decode(utf8(alphabet))).toBe(alphabet)
  })
})
