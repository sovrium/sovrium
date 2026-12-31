/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formatByteCount } from './byte-format'

describe('formatByteCount', () => {
  test('suffixes the raw count below one kibibyte', () => {
    expect(formatByteCount(0)).toBe('0 B')
    expect(formatByteCount(1023)).toBe('1023 B')
  })

  test('keeps one decimal below 10 in the unit, trimming a trailing .0', () => {
    expect(formatByteCount(1536)).toBe('1.5 KB')
    expect(formatByteCount(1024)).toBe('1 KB')
    expect(formatByteCount(9.8 * 1024)).toBe('9.8 KB')
    expect(formatByteCount(1.5 * 1024 * 1024)).toBe('1.5 MB')
    expect(formatByteCount(5 * 1024 * 1024)).toBe('5 MB')
    expect(formatByteCount(3 * 1024 * 1024 * 1024)).toBe('3 GB')
  })

  test('rounds to an integer at 10 and above in the unit', () => {
    expect(formatByteCount(11_742)).toBe('11 KB')
    expect(formatByteCount(12 * 1024 * 1024)).toBe('12 MB')
    expect(formatByteCount(9.97 * 1024)).toBe('10 KB')
  })

  test('never prints a fractional byte count', () => {
    expect(formatByteCount(12.6)).toBe('13 B')
  })

  test('renders a non-finite input as 0 B rather than NaN', () => {
    expect(formatByteCount(Number.NaN)).toBe('0 B')
    expect(formatByteCount(Number.POSITIVE_INFINITY)).toBe('0 B')
  })
})

describe('formatByteCount in the page locale', () => {
  test('keeps the English symbols and separator for an English locale', () => {
    expect(formatByteCount(1536, 'en-US')).toBe('1.5 KB')
    expect(formatByteCount(11_742, 'en-GB')).toBe('11 KB')
    expect(formatByteCount(512, 'en')).toBe('512 B')
  })

  test('writes a French size with a decimal comma and octet symbols', () => {
    expect(formatByteCount(1536, 'fr-FR')).toBe('1,5 ko')
    expect(formatByteCount(11_742, 'fr-FR')).toBe('11 ko')
    expect(formatByteCount(512, 'fr')).toBe('512 o')
    expect(formatByteCount(1.5 * 1024 * 1024, 'fr-FR')).toBe('1,5 Mo')
    expect(formatByteCount(3 * 1024 * 1024 * 1024, 'fr-FR')).toBe('3 Go')
    expect(formatByteCount(Number.NaN, 'fr-FR')).toBe('0 o')
  })

  test('never groups the digits of a count below one kibibyte', () => {
    expect(formatByteCount(1023, 'en-US')).toBe('1023 B')
    expect(formatByteCount(1023, 'fr-FR')).toBe('1023 o')
  })

  test('falls back to the English symbols for a language without its own', () => {
    expect(formatByteCount(1536, 'de-DE')).toBe('1,5 KB')
  })

  test('degrades a malformed locale to English rather than throwing', () => {
    expect(formatByteCount(1536, 'not a locale!!')).toBe('1.5 KB')
  })
})
