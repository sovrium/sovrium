/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SHEET_FIND_ENGINE } from './sheet-find-service'
import { replaceReadOf, sheetTextMeasures } from './sheet-text-read-service'
import type { SheetDocument } from './sheet-field-document'
import type { SheetOperation } from './sheet-field-operations'

const documentOf = (cells: SheetDocument['sheets'][number]['cells']): SheetDocument => ({
  version: 1,
  sheets: [{ id: 'sheet1', name: 'Sheet1', rowCount: 100, columnCount: 26, cells }],
})

describe('sheetTextMeasures', () => {
  test('counts text and formulas apart, and how many searched values have each length', () => {
    const measures = sheetTextMeasures(
      documentOf({ A1: { v: 'abc' }, A2: { v: 'xyz' }, A3: { v: 12_345 }, A4: { v: true } }),
      [{ op: 'setCells', sheet: 'sheet1', cells: { B1: { formula: '=A3*2' } } }]
    )
    expect(measures.text).toBe(6)
    expect(measures.formulas).toBe(4)
    expect([...measures.textLengths].toSorted()).toEqual([
      [3, 2],
      [4, 1],
      [5, 1],
    ])
    expect([...measures.formulaLengths]).toEqual([[4, 1]])
  })
})

describe('replaceReadOf', () => {
  test('a literal text reads T in units of 32; a pattern each length once, by its count', () => {
    const measures = sheetTextMeasures(
      documentOf(
        Object.fromEntries(
          Array.from({ length: 40 }, (_c, i) => [`A${i + 1}`, { v: 'b'.repeat(40) }])
        )
      ),
      []
    )
    const literal = { op: 'findReplace', find: 'b', replacement: 'c' } as Extract<
      SheetOperation,
      { op: 'findReplace' }
    >
    expect(replaceReadOf(literal, measures, SHEET_FIND_ENGINE)).toBe(Math.ceil(1600 / 32))
    const pattern = { ...literal, searchByRegex: true }
    const size = SHEET_FIND_ENGINE.programSize(pattern)
    expect(replaceReadOf(pattern, measures, SHEET_FIND_ENGINE)).toBe(
      40 * Math.ceil((41 * size) / 32)
    )
  })
})
