/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { archiveNamesOf } from './archive-file-names'

describe('archiveNamesOf', () => {
  test('keeps names that differ, without their folders', () => {
    expect(archiveNamesOf(['a/march.txt', 'b/c/april.txt', 'may.txt'])).toEqual([
      'march.txt',
      'april.txt',
      'may.txt',
    ])
  })

  test('numbers the files that share a name, whatever their capitals', () => {
    expect(archiveNamesOf(['1/receipt.txt', '2/receipt.txt', '3/Receipt.TXT'])).toEqual([
      'receipt.txt',
      'receipt (2).txt',
      'Receipt (3).TXT',
    ])
  })

  test('leaves a file really named with a number its own name, wherever it is listed', () => {
    expect(archiveNamesOf(['1/receipt.txt', '2/receipt.txt', '3/Receipt (2).txt'])).toEqual([
      'receipt.txt',
      'receipt (3).txt',
      'Receipt (2).txt',
    ])
    expect(archiveNamesOf(['1/r (2).txt', '2/r.txt', '3/r.txt', '4/r (2).txt', '5/r.txt'])).toEqual(
      ['r (2).txt', 'r.txt', 'r (3).txt', 'r (2) (2).txt', 'r (4).txt']
    )
  })

  test('numbers a name with no extension, or only one, at its end', () => {
    expect(archiveNamesOf(['1/notes', '2/notes', '1/.env', '2/.env'])).toEqual([
      'notes',
      'notes (2)',
      '.env',
      '.env (2)',
    ])
  })

  test('takes an accent written in one sign or in two for the same name', () => {
    expect(archiveNamesOf(['1/re\u00E7u.txt', '2/rec\u0327u.txt'])[1]).toBe('rec\u0327u (2).txt')
  })

  test('names 1000 files alike 1000 ways, past numbers already used', () => {
    const alike = Array.from({ length: 500 }, (_, i) => `${String(i)}/receipt.txt`)
    const used = Array.from({ length: 500 }, (_, i) => `x/receipt (${String(i + 2)}).txt`)
    const names = archiveNamesOf([...alike, ...used])
    expect(new Set(names).size).toBe(1000)
    expect(names[499]).toBe('receipt (1000).txt')
    expect(names.slice(500)).toEqual(used.map((key) => key.slice(2)))
  })
})
