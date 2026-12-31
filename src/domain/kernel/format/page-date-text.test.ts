/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formatPageDate, pageDatePattern, parsePageDate } from './page-date-text'

describe('formatPageDate', () => {
  test('writes a stored day as the page writes dates', () => {
    expect(formatPageDate('2026-10-14', 'en-GB')).toBe('14/10/2026')
    expect(formatPageDate('2025-10-14', 'en-US')).toBe('10/14/2025')
    expect(formatPageDate('2026-10-14', 'fr-FR')).toBe('14/10/2026')
  })

  test('reads only the day of a stored timestamp', () => {
    expect(formatPageDate('2026-10-14T00:00:00.000Z', 'en-GB')).toBe('14/10/2026')
  })

  test('returns anything else as written', () => {
    expect(formatPageDate('', 'en-GB')).toBe('')
    expect(formatPageDate('soon', 'en-GB')).toBe('soon')
  })
})

describe('parsePageDate', () => {
  test('reads a typed day in the page order', () => {
    expect(parsePageDate('21/10/2026', 'en-GB')).toBe('2026-10-21')
    expect(parsePageDate('10/21/2026', 'en-US')).toBe('2026-10-21')
    expect(parsePageDate('1.2.2026', 'de-DE')).toBe('2026-02-01')
  })

  test('returns text naming no real day as typed', () => {
    expect(parsePageDate('', 'en-GB')).toBe('')
    expect(parsePageDate('31/02/2026', 'en-GB')).toBe('31/02/2026')
    expect(parsePageDate('10/21/2026', 'en-GB')).toBe('10/21/2026')
  })
})

describe('pageDatePattern', () => {
  test('names the parts in the order and with the separator the page writes', () => {
    expect(pageDatePattern('en-US')).toBe('MM/DD/YYYY')
    expect(pageDatePattern('en-GB')).toBe('DD/MM/YYYY')
    expect(pageDatePattern('de-DE')).toBe('DD.MM.YYYY')
  })

  test('shows the letters of the page language in the order of its locale', () => {
    expect(pageDatePattern('fr-FR', 'JJ MM AAAA')).toBe('JJ/MM/AAAA')
    expect(pageDatePattern('fr-CA', 'JJ MM AAAA')).toBe('AAAA-MM-JJ')
  })

  test('letters that do not name three parts read as English', () => {
    expect(pageDatePattern('en-GB', 'JJ/MM/AAAA')).toBe('DD/MM/YYYY')
    expect(pageDatePattern('en-GB', '')).toBe('DD/MM/YYYY')
  })
})
