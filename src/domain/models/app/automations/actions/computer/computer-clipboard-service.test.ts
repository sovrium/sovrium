/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { clipboardTextLength, clipboardTextRefusal } from './computer-clipboard-service'

describe('clipboardTextLength', () => {
  test('counts characters as a person reads them', () => {
    expect(clipboardTextLength('6A12345678901')).toBe(13)
    expect(clipboardTextLength('Lefèvre')).toBe(7)
    expect(clipboardTextLength('😀😀')).toBe(2)
  })
})

describe('clipboardTextRefusal', () => {
  test('refuses an empty text', () => {
    expect(clipboardTextRefusal('')).toBe('the text to put on the clipboard is empty.')
  })

  test('counts no characters: a long text is left to the byte limit of the request line', () => {
    expect(clipboardTextRefusal('6A12345678901')).toBeUndefined()
    expect(clipboardTextRefusal('x'.repeat(100_001))).toBeUndefined()
    expect(clipboardTextRefusal('😀'.repeat(100_001))).toBeUndefined()
  })
})
