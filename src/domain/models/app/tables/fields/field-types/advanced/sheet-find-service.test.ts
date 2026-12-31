/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { applySheetBatch, keepFormulasAsStored, sheetBatchPrecheck } from './sheet-batch-service'
import { SHEET_ENGINES } from './sheet-engines-service'
import { searcherOf } from './sheet-find-pattern-service'
import {
  replacedTextOf,
  replacementPartsOf,
  replacementsOf,
  sheetMatchesOf,
} from './sheet-find-service'
import type { SheetCell } from './sheet-field-document'
import type { SheetOperation } from './sheet-field-operations'

const LIMITS = { maxCells: 50_000, maxBytes: 50 * 1024 * 1024 }

const documentOf = (cells: Record<string, SheetCell>) => ({
  version: 1,
  edits: [],
  sheets: [{ id: 'sheet1', name: 'Sheet1', rowCount: 1000, columnCount: 26, cells }],
})

const replaced = (
  cells: Record<string, SheetCell>,
  op: Omit<Extract<SheetOperation, { op: 'findReplace' }>, 'op'>
) => {
  const result = applySheetBatch(
    documentOf(cells),
    [{ op: 'findReplace', ...op }],
    LIMITS,
    keepFormulasAsStored,
    SHEET_ENGINES
  )
  return result.kind === 'applied' ? result.document.sheets[0]!.cells : result.code
}

/** The matches a find answers, or a failure when it ran out of steps. */
const listed = (found: ReturnType<typeof sheetMatchesOf>) => {
  if (found === 'over') throw new TypeError('the find ran out of steps')
  return found
}

const LYON = { A1: { v: 'Lyon' }, A2: { v: 'LYON 2e' }, A3: { v: 'Paris' } }

describe('sheetMatchesOf', () => {
  const scope = { sheet: 'sheet1' }
  const addresses = (query: Parameters<typeof sheetMatchesOf>[1]) =>
    listed(sheetMatchesOf(documentOf(LYON), query, scope)).map((match) => match.address)

  test('finds without letter case, with it, and the whole cell', () => {
    expect(addresses({ find: 'lyon' })).toEqual(['A1', 'A2'])
    expect(addresses({ find: 'lyon', matchCase: true })).toEqual([])
    expect(addresses({ find: 'lyon', matchEntireCell: true })).toEqual(['A1'])
  })

  test('a formula is found by its formula only when formulas are searched, by its value otherwise', () => {
    const cells = { B5: { f: '=SUM(B2:B4)', v: 24 } }
    const find = (query: Parameters<typeof sheetMatchesOf>[1]) =>
      listed(sheetMatchesOf(documentOf(cells), query, scope)).map((match) => match.replaceable)
    expect(find({ find: 'SUM' })).toEqual([])
    expect(find({ find: 'SUM', includeFormulas: true })).toEqual([true])
    expect(find({ find: '24' })).toEqual([false])
    expect(find({ find: '24', includeFormulas: true })).toEqual([])
  })

  test('replacementsOf counts the occurrences and the cells, as the status line says them', () => {
    const cells = { A1: { v: 'Lyon Lyon' }, A2: { v: 'Lyon' } }
    expect(replacementsOf(documentOf(cells), { find: 'Lyon' }, scope)).toEqual({
      occurrences: 3,
      cells: 2,
    })
  })
})

describe('findReplace', () => {
  test('a number stays a number, a switch becomes a text, a text stays a text', () => {
    expect(replaced({ A1: { v: 42 } }, { sheet: 'sheet1', find: '4', replacement: '5' })).toEqual({
      A1: { v: 52 },
    })
    expect(
      replaced({ A1: { v: true } }, { sheet: 'sheet1', find: 'TRUE', replacement: 'yes' })
    ).toEqual({ A1: { v: 'yes' } })
    expect(replaced({ A1: { v: '007' } }, { sheet: 'sheet1', find: '0', replacement: '' })).toEqual(
      { A1: { v: '7' } }
    )
  })

  test('capture groups are read in a pattern, never in a literal replacement', () => {
    expect(
      replaced(
        { A1: { v: 'ana@old.example' } },
        {
          sheet: 'sheet1',
          find: String.raw`(\w+)@old\.example`,
          replacement: '$1@new.example',
          searchByRegex: true,
        }
      )
    ).toEqual({ A1: { v: 'ana@new.example' } })
    expect(
      replaced({ A1: { v: 'carl' } }, { sheet: 'sheet1', find: 'carl', replacement: '$1' })
    ).toEqual({ A1: { v: '$1' } })
  })

  test.each([String.raw`(a)\1`, '(?=a)b', 'a*'])(
    'the pattern %s is refused by the precheck before any charge',
    (find) => {
      const refusal = sheetBatchPrecheck(
        documentOf({}),
        [{ op: 'findReplace', sheet: 'sheet1', find, replacement: 'b', searchByRegex: true }],
        LIMITS,
        SHEET_ENGINES
      )
      expect(refusal?.code).toBe('sheet-find-pattern')
    }
  )

  test(String.raw`\d+ is taken`, () => {
    expect(
      sheetBatchPrecheck(
        documentOf({}),
        [
          {
            op: 'findReplace',
            sheet: 'sheet1',
            find: String.raw`\d+`,
            replacement: 'n',
            searchByRegex: true,
          },
        ],
        LIMITS,
        SHEET_ENGINES
      )
    ).toBeUndefined()
  })
})

describe('what a replace writes', () => {
  test('32 x for each a of 1000 writes 32000 characters for 1000 units, and is stored', () => {
    const result = applySheetBatch(
      documentOf({ A1: { v: 'a'.repeat(1000) } }),
      [{ op: 'findReplace', sheet: 'sheet1', find: 'a', replacement: 'x'.repeat(32) }],
      LIMITS,
      keepFormulasAsStored,
      SHEET_ENGINES
    )
    if (result.kind !== 'applied') throw new Error(result.message)
    expect(result.document.sheets[0]!.cells['A1']).toEqual({ v: 'x'.repeat(32_000) })
  })

  test('1000 x for each a of 20000 is refused at sheet1!A1, the text built held to what the units paid', () => {
    const result = applySheetBatch(
      documentOf({ A1: { v: 'a'.repeat(20_000) } }),
      [{ op: 'findReplace', sheet: 'sheet1', find: 'a', replacement: 'x'.repeat(1000) }],
      LIMITS,
      keepFormulasAsStored,
      SHEET_ENGINES
    )
    expect(result.kind === 'refused' ? result.message : '').toContain(
      'would pass it at cell sheet1!A1'
    )
    const searcher = searcherOf({ find: 'a' })!
    const matches = searcher.find('a'.repeat(20_000), () => true)
    if (matches === 'over') throw new TypeError('a literal text never runs out')
    const seen = { longest: 0 }
    const budget = { left: 500_000 - 626 }
    const outcome = replacedTextOf(
      'a'.repeat(20_000),
      matches,
      replacementPartsOf('x'.repeat(1000), searcher, false),
      {
        take: (units: number) => {
          if (units > budget.left) return false
          budget.left -= units
          return true
        },
        seen,
      }
    )
    expect(outcome.kind).toBe('over')
    expect(seen.longest).toBeLessThanOrEqual((500_000 - 626) * 32)
  })
})

describe('a search that reads a text more than once', () => {
  const restarted = { find: 'a.*b|a', searchByRegex: true as const }

  test('the editor counts a.*b|a over 200 a, and answers over past its budget over 20000', () => {
    const counted = listed(
      sheetMatchesOf(documentOf({ A1: { v: 'a'.repeat(200) } }), restarted, { sheet: 'sheet1' })
    )
    expect(counted.map((match) => match.count)).toEqual([200])
    expect(
      sheetMatchesOf(documentOf({ A1: { v: 'a'.repeat(20_000) } }), restarted, { sheet: 'sheet1' })
    ).toBe('over')
  })

  test('over 200 a the passes after the first draw on the batch, and the replace is stored', () => {
    const text = 'a'.repeat(200)
    const searcher = searcherOf(restarted)!
    const counter = { steps: 0 }
    searcher.find(text, (steps) => ((counter.steps += steps), true))
    expect(counter.steps).toBeGreaterThan((text.length + 1) * searcher.size)
    expect(counter.steps).toBeLessThanOrEqual(500_000 * 32)
    expect(
      replaced({ A1: { v: text } }, { sheet: 'sheet1', ...restarted, replacement: 'b' })
    ).toEqual({
      A1: { v: 'b'.repeat(200) },
    })
  })

  test('over 20000 a they pass what a batch may reach: refused at sheet1!A1, nothing stored', () => {
    const result = applySheetBatch(
      documentOf({ A1: { v: 'a'.repeat(20_000) } }),
      [{ op: 'findReplace', sheet: 'sheet1', ...restarted, replacement: 'b' }],
      LIMITS,
      keepFormulasAsStored,
      SHEET_ENGINES
    )
    expect(result.kind === 'refused' ? result.message : '').toBe(
      'A batch may reach at most 500000 cells; the searches of this one would pass it at cell sheet1!A1, each 32 steps of a search past its first pass over a text counting one'
    )
  })
})
