/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { boundedCell, cellBytes, formatWithinBytes } from './print-rows'
import type { PrintableHtml } from '@/presentation/render/page/print-document'

const cellsOf = (text: string) => [{ text }]

describe('formatWithinBytes', () => {
  test('keeps every row whose drawn cells stay within the bound', () => {
    expect(formatWithinBytes(['ab', 'cd'], cellsOf, 4)).toEqual([cellsOf('ab'), cellsOf('cd')])
  })

  test('always keeps the first row, whatever its size', () => {
    expect(formatWithinBytes(['abcdef', 'x'], cellsOf, 4)).toEqual([cellsOf('abcdef')])
  })

  test('counts each cell once escaped for HTML', () => {
    // `<` draws as `&lt;`: four bytes.
    expect(formatWithinBytes(['a', '<'], cellsOf, 4)).toEqual([cellsOf('a')])
  })

  test('stops exactly before the row that would cross the bound, and formats none after it', () => {
    const formatted: string[] = []
    const format = (text: string) => {
      formatted.push(text)
      return cellsOf(text)
    }
    expect(formatWithinBytes(['aa', 'bb', 'cc', 'dd'], format, 5)).toEqual([
      cellsOf('aa'),
      cellsOf('bb'),
    ])
    expect(formatted).toEqual(['aa', 'bb', 'cc'])
  })

  test('counts UTF-8 bytes, not characters', () => {
    // `é` is two bytes: `éé` is four.
    expect(formatWithinBytes(['éé', 'x'], cellsOf, 4)).toEqual([cellsOf('éé')])
  })

  test('is the same for the same rows', () => {
    const rows = Array.from({ length: 50 }, (_, n) => 'x'.repeat(n))
    expect(formatWithinBytes(rows, cellsOf, 300)).toEqual(formatWithinBytes(rows, cellsOf, 300))
  })
})

const CUT = '… (the rest is not printed)'
const MIB = 1024 * 1024

describe('boundedCell', () => {
  test('keeps a cell of exactly the bound, and cuts one byte more', () => {
    const exact = { text: 'a'.repeat(MIB) }
    expect(boundedCell(exact, MIB, CUT)).toBe(exact)
    const over = boundedCell({ text: 'a'.repeat(MIB + 1) }, MIB, CUT)
    expect('text' in over && over.text.endsWith(CUT)).toBe(true)
    expect(cellBytes(over)).toBeLessThanOrEqual(MIB)
  })

  test('counts the bound once escaped, and never cuts inside an entity or a character', () => {
    const cut = boundedCell({ text: '<'.repeat(20) }, 20 + Buffer.byteLength(CUT), CUT)
    expect(cut).toEqual({ text: `${'<'.repeat(5)}${CUT}` })
    const accents = boundedCell({ text: 'é'.repeat(30) }, 5 + Buffer.byteLength(CUT), CUT)
    expect(accents).toEqual({ text: `éé${CUT}` })
  })

  test('prints a rich text past the bound as its plain text, cut the same way', () => {
    const html = `<p>${'blé '.repeat(10)}</p>` as PrintableHtml
    expect(boundedCell({ html }, 1000, CUT)).toEqual({ html })
    // The markup is 57 bytes, its text 50.
    expect(boundedCell({ html }, 50, CUT)).toEqual({ text: 'blé '.repeat(10) })
    const cut = boundedCell({ html }, 10 + Buffer.byteLength(CUT), CUT)
    expect(cut).toEqual({ text: `blé blé ${CUT}` })
  })
})
