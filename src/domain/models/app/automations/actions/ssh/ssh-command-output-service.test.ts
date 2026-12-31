/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { keptOutputText, withoutBrokenUtf8Tail } from './ssh-command-output-service'

const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text)

describe('withoutBrokenUtf8Tail', () => {
  test('keeps complete text as it is', () => {
    for (const text of ['', 'abc', 'é', '€', '🙂', 'a€b🙂']) {
      expect(withoutBrokenUtf8Tail(bytesOf(text))).toEqual(bytesOf(text))
    }
  })

  test('drops a two, three or four byte character cut short at the end', () => {
    for (const character of ['é', '€', '🙂']) {
      const whole = bytesOf(`ok${character}`)
      for (let cut = 1; cut < bytesOf(character).length; cut++) {
        expect(withoutBrokenUtf8Tail(whole.subarray(0, 2 + cut))).toEqual(bytesOf('ok'))
      }
    }
  })
})

describe('keptOutputText', () => {
  test('a cut output ends on the last whole character, never on a replacement character', () => {
    const bytes = bytesOf('a'.repeat(5) + '€')
    const kept = keptOutputText(bytes.subarray(0, 7), true)
    expect(kept).toBe('aaaaa')
    expect(kept.includes('\uFFFD')).toBe(false)
  })

  test('the cap counts bytes: a cut ASCII output keeps exactly its bytes', () => {
    const bytes = bytesOf('a'.repeat(2048))
    expect(Buffer.byteLength(keptOutputText(bytes.subarray(0, 1024), true), 'utf8')).toBe(1024)
  })

  test('an output that was not cut is decoded as it is', () => {
    expect(keptOutputText(bytesOf('stored INV-1\n'), false)).toBe('stored INV-1\n')
    expect(keptOutputText(new Uint8Array([0x61, 0xe2, 0x82]), false)).toBe('a\uFFFD')
  })
})
