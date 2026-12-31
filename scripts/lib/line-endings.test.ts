/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { bytesToLf, sameIgnoringCrlf, toLf } from './line-endings'

describe('toLf', () => {
  test('folds every CRLF to LF', () => {
    expect(toLf('a\r\nb\r\n\r\nc')).toBe('a\nb\n\nc')
  })

  test('is the identity on an LF text', () => {
    const text = 'a\nb\n'
    expect(toLf(text)).toBe(text)
  })

  test('keeps a lone CR: it is content, not a line ending git wrote', () => {
    expect(toLf('a\rb')).toBe('a\rb')
  })
})

describe('sameIgnoringCrlf', () => {
  test('a CRLF copy equals its LF original', () => {
    expect(sameIgnoringCrlf('x\r\ny\r\n', 'x\ny\n')).toBe(true)
  })

  test('a content change still differs, whatever the line endings', () => {
    expect(sameIgnoringCrlf('x\r\ny\r\n', 'x\nz\n')).toBe(false)
    expect(sameIgnoringCrlf('a\rb', 'a\nb')).toBe(false)
  })
})

describe('bytesToLf', () => {
  test('returns the SAME buffer when there is no CRLF, so a hash cannot move', () => {
    const bytes = Buffer.from('a\nb\n')
    expect(bytesToLf(bytes)).toBe(bytes)
  })

  test('folds CRLF in UTF-8 bytes', () => {
    expect(bytesToLf(Buffer.from('é\r\nü\r\n')).toString('utf8')).toBe('é\nü\n')
  })
})
