/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeCsvBytes } from './csv-bytes'

const TEXT = 'société,ville\nCafé,Nîmes'

const utf16 = (order: 'le' | 'be'): Uint8Array => {
  const bytes = new Uint8Array(Buffer.from(`\ufeff${TEXT}`, 'utf16le'))
  return order === 'le' ? bytes : new Uint8Array(Buffer.from(bytes).swap16())
}

describe('decodeCsvBytes', () => {
  test('decodes valid UTF-8 as UTF-8, its mark left out of the first header', () => {
    expect(decodeCsvBytes(new TextEncoder().encode(TEXT))).toBe(TEXT)
    expect(decodeCsvBytes(new TextEncoder().encode(`\ufeff${TEXT}`))).toBe(TEXT)
  })

  test('decodes UTF-16 in either byte order from its mark', () => {
    expect(decodeCsvBytes(utf16('le'))).toBe(TEXT)
    expect(decodeCsvBytes(utf16('be'))).toBe(TEXT)
  })

  test('falls back to windows-1252 for bytes that are not valid UTF-8', () => {
    const bytes = new Uint8Array(Buffer.from(TEXT, 'latin1'))
    expect(decodeCsvBytes(bytes)).toBe(TEXT)
    expect(decodeCsvBytes(new Uint8Array([0x31, 0x80]))).toBe('1€')
  })
})
