/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseSheetFormula } from '@/domain/models/app/tables/formula/formula-sheet-parser'
import { columnLettersOf } from './sheet-address-service'
import {
  applySheetBatch,
  keepFormulasAsStored,
  type SheetBatchApplied,
} from './sheet-batch-service'
import { SHEET_ENGINES } from './sheet-engines-service'
import {
  recalculateSheet,
  recalculateWorkingCopy,
  type SheetRecalculated,
} from './sheet-recalculation-service'
import { openWorkingCopy } from './sheet-working-copy-service'
import type { StoredSheetDocument } from './sheet-document-service'
import type { SheetCell } from './sheet-field-document'
import type { SheetOperation } from './sheet-field-operations'

const LIMITS = { maxCells: 200_000, maxBytes: 10 * 1024 * 1024 }

/** The document of the unit contract, at version 1. */
const budget = (extra: Readonly<Record<string, SheetCell>> = {}): StoredSheetDocument => ({
  version: 1,
  edits: [],
  sheets: [
    {
      id: 'sheet1',
      name: 'Sheet1',
      rowCount: 1000,
      columnCount: 26,
      cells: {
        A1: { v: 'Item' },
        B1: { v: 'Amount' },
        A2: { v: 'Rent' },
        B2: { v: 2400 },
        A3: { v: 'Internet' },
        B3: { v: 89.9 },
        A4: { v: 'Coffee' },
        B4: { v: 120 },
        B6: { v: '12' },
        B7: { v: true },
        ...extra,
      },
    },
    { id: 'costs', name: 'Costs', rowCount: 1000, columnCount: 26, cells: { B2: { v: 50 } } },
  ],
})

const apply = (stored: StoredSheetDocument, operations: readonly SheetOperation[]) =>
  applySheetBatch(stored, operations, LIMITS, recalculateSheet(stored), SHEET_ENGINES)

const applied = (
  stored: StoredSheetDocument,
  operations: readonly SheetOperation[]
): SheetBatchApplied => {
  const result = apply(stored, operations)
  if (result.kind !== 'applied') throw new Error(`refused: ${result.message}`)
  return result
}

const write = (cells: Readonly<Record<string, string | number>>, sheet = 'sheet1') =>
  ({
    op: 'setCells',
    sheet,
    cells: Object.fromEntries(
      Object.entries(cells).map(([address, input]) => [
        address,
        typeof input === 'string' && input.startsWith('=') ? { formula: input } : { value: input },
      ])
    ),
  }) as const satisfies SheetOperation

const cellsOf = (result: SheetBatchApplied, sheet = 0) => result.document.sheets[sheet]!.cells

describe('the recalculation of a batch', () => {
  test('a formula written is stored with its value, and the answer carries it', () => {
    const result = applied(budget(), [write({ B5: '=SUM(B2:B4)' })])
    expect(cellsOf(result)['B5']).toEqual({ f: '=SUM(B2:B4)', v: 2609.9 })
    expect(result.reached['sheet1']?.['B5']).toEqual({ f: '=SUM(B2:B4)', v: 2609.9 })
  })

  test('a written value recomputes every formula reading it, the edits log holding the written cell only', () => {
    const first = applied(budget(), [write({ B5: '=SUM(B2:B4)', C1: '=B5*2' })])
    const second = applied(first.document, [write({ B4: 200 })])
    expect(cellsOf(second)['B5']).toEqual({ f: '=SUM(B2:B4)', v: 2689.9 })
    expect(cellsOf(second)['C1']).toEqual({ f: '=B5*2', v: 5379.8 })
    expect(Object.keys(second.reached['sheet1'] ?? {}).toSorted()).toEqual(['B4', 'B5', 'C1'])
    expect(second.document.edits.at(-1)?.ranges).toEqual({ sheet1: ['B4'] })
  })

  test('a batch computes after its last operation, whatever the order of its writes', () => {
    expect(cellsOf(applied(budget(), [write({ C1: '=B4' }), write({ B4: 7 })]))['C1']?.v).toBe(7)
    expect(cellsOf(applied(budget(), [write({ B4: 7 }), write({ C1: '=B4' })]))['C1']?.v).toBe(7)
  })

  test('only dependents are recomputed, and a formula holding no value yet is computed', () => {
    const result = applied(budget({ D1: { f: '=B3', v: 1 }, D2: { f: '=B3' } }), [
      write({ A1: 'Line' }),
    ])
    expect(cellsOf(result)['D1']).toEqual({ f: '=B3', v: 1 })
    expect(cellsOf(result)['D2']).toEqual({ f: '=B3', v: 89.9 })
    const again = applied(budget({ D1: { f: '=B3', v: 1 } }), [write({ B4: 1 })])
    expect(cellsOf(again)['D1']).toEqual({ f: '=B3', v: 1 })
  })

  test('a cleared cell recomputes what reads it', () => {
    const first = applied(budget(), [write({ B5: '=SUM(B2:B4)', C3: '=B4' })])
    const cleared = applied(first.document, [{ op: 'clearRange', sheet: 'sheet1', range: 'B4' }])
    expect(cellsOf(cleared)['B5']?.v).toBe(2489.9)
    expect(cellsOf(cleared)['C3']).toEqual({ f: '=B4', v: null })
  })

  test('adding the sheet a formula names computes it again', () => {
    const first = applied(budget(), [write({ C4: '=Missing!A1' })])
    expect(cellsOf(first)['C4']).toEqual({ f: '=Missing!A1', v: '#REF!', e: 'ref' })
    const added = applied(first.document, [{ op: 'addSheet', id: 'missing', name: 'Missing' }])
    expect(cellsOf(added)['C4']).toEqual({ f: '=Missing!A1', v: null })
  })

  test('every cell on a circle, and a cell reading one, holds #REF! as a circle until it is broken', () => {
    const circled = applied(budget(), [
      write({ C1: '=C2', C2: '=C1+1', D1: '=C1', E1: '=E1', E2: '=IF(TRUE, 1, E2)' }),
    ])
    const circle = { v: '#REF!', e: 'cycle' }
    expect(cellsOf(circled)['C1']).toMatchObject(circle)
    expect(cellsOf(circled)['C2']).toMatchObject(circle)
    expect(cellsOf(circled)['D1']).toMatchObject(circle)
    expect(cellsOf(circled)['E1']).toMatchObject(circle)
    expect(cellsOf(circled)['E2']).toMatchObject(circle)
    const broken = applied(circled.document, [{ op: 'clearRange', sheet: 'sheet1', range: 'C2' }])
    expect(cellsOf(broken)['C1']).toEqual({ f: '=C2', v: null })
    expect(cellsOf(broken)['D1']).toEqual({ f: '=C1', v: null })
  })

  test('a batch made one version behind is rebased and computed on the newer document', () => {
    const first = applied(budget(), [write({ B5: '=SUM(B2:B4)' })])
    const newer = applied(first.document, [write({ B3: 10 })])
    const rebased = applied(newer.document, [write({ B4: 10 })])
    expect(cellsOf(rebased)['B5']?.v).toBe(2420)
  })

  test('a chain of 50,000 formulas is computed without overflowing the stack', () => {
    const chain = Object.fromEntries(
      Array.from({ length: 49_999 }, (_, index) => [`A${index + 2}`, { f: `=A${index + 1}+1` }])
    )
    const stored: StoredSheetDocument = {
      version: 1,
      edits: [],
      sheets: [{ id: 'sheet1', name: 'Sheet1', rowCount: 50_000, columnCount: 26, cells: chain }],
    }
    const result = applied(stored, [write({ A1: 1 })])
    expect(cellsOf(result)['A50000']).toEqual({ f: '=A49999+1', v: 50_000 })
  })
})

const totals = (count: number): readonly SheetOperation[] => [
  { op: 'addSheet', id: 'totals', name: 'Totals' },
  write(
    Object.fromEntries(
      Array.from({ length: count }, (_, index) => [`A${index + 1}`, '=SUM(Sheet1!A1:Z1000)'])
    ),
    'totals'
  ),
]

const nested = (levels: number) => `=${'-('.repeat(levels)}1${')'.repeat(levels)}`

describe('the ceilings of a batch’s formulas', () => {
  test('a formula over 8192 characters is refused, one of 8192 is stored', () => {
    expect(apply(budget(), [write({ C1: `=${'1+'.repeat(4096)}1` })])).toEqual({
      kind: 'refused',
      code: 'sheet-formula-length',
      message: 'Cell Sheet1!C1: a formula holds at most 8192 characters; this one holds 8193',
    })
    expect(cellsOf(applied(budget(), [write({ C1: `=${'1+'.repeat(4095)}11` })]))['C1']?.v).toBe(
      4106
    )
  })

  test('a formula nested 65 levels is refused, 64 is stored', () => {
    expect(apply(budget(), [write({ C2: nested(65) })])).toEqual({
      kind: 'refused',
      code: 'sheet-formula-depth',
      message: 'Cell Sheet1!C2: a formula nests at most 64 levels; this one nests 65',
    })
    expect(
      apply(budget(), [write({ C2: `=${'('.repeat(2100)}1${')'.repeat(2100)}` })])
    ).toMatchObject({
      message: 'Cell Sheet1!C2: a formula nests at most 64 levels; this one nests more than 2048',
    })
    expect(cellsOf(applied(budget(), [write({ C2: nested(64) })]))['C2']?.v).toBe(1)
  })

  test('a range over 100000 cells is refused, one of 100000 passes', () => {
    expect(apply(budget(), [write({ C3: '=SUM(A1:Z4000)' })])).toEqual({
      kind: 'refused',
      code: 'sheet-formula-range',
      message:
        'Cell Sheet1!C3: a range in a formula covers at most 100000 cells; A1:Z4000 covers 104000',
    })
    expect(cellsOf(applied(budget(), [write({ C3: '=SUM(A1:J10000)' })]))['C3']).toMatchObject({
      e: 'ref',
    })
  })

  test('40 sums of 26,000 cells cross the step ceiling and nothing is applied; 30 are stored', () => {
    const stored = budget()
    const before = JSON.stringify(stored)
    expect(apply(stored, totals(40))).toEqual({
      kind: 'refused',
      code: 'sheet-max-steps',
      message:
        'A batch may compute at most 1000000 steps of its formulas; this one needed more (it stopped at Totals!A39)',
    })
    expect(JSON.stringify(stored)).toBe(before)
    const thirty = applied(stored, totals(30))
    expect(cellsOf(thirty, 2)['A30']).toEqual({ f: '=SUM(Sheet1!A1:Z1000)', v: 2610.9 })
  })

  test('the steps of 30 sums count between 780,000 and 800,000', () => {
    const operations = totals(30)
    const uncomputed = applySheetBatch(
      budget(),
      operations,
      LIMITS,
      keepFormulasAsStored,
      SHEET_ENGINES
    )
    expect(uncomputed.kind).toBe('applied')
    const copy = openWorkingCopy((uncomputed as SheetBatchApplied).document.sheets)
    const result = recalculateWorkingCopy(copy, operations)
    expect(result.kind).toBe('computed')
    const steps = (result as { steps: number }).steps
    expect(steps).toBeGreaterThanOrEqual(780_000)
    expect(steps).toBeLessThanOrEqual(800_000)
  })
})

/** One sheet of `rows` rows filled on 200 columns, `formulaCells` of its cells formulas. */
const largeDocument = (
  rows: number,
  cellOf: (row: number, column: number) => SheetCell
): StoredSheetDocument => {
  const letters = Array.from({ length: 200 }, (_, index) => columnLettersOf(index + 1))
  const cells = Object.fromEntries(
    Array.from({ length: rows }, (_, row) =>
      letters.map((letter, column) => [`${letter}${row + 1}`, cellOf(row + 1, column + 1)])
    ).flat()
  )
  return {
    version: 1,
    edits: [],
    sheets: [{ id: 'sheet1', name: 'Sheet1', rowCount: 1_048_576, columnCount: 16_384, cells }],
  }
}

/** A batch applied with the server's recalculation, and the steps its last application counted, in all and by part. */
const measured = (stored: StoredSheetDocument, operations: readonly SheetOperation[]) => {
  const counted: { steps?: number; parts?: SheetRecalculated['parts'] } = {}
  const result = applySheetBatch(
    stored,
    operations,
    LIMITS,
    (copy, ops) => {
      const recalculated = recalculateWorkingCopy(copy, ops)
      if (recalculated.kind === 'refused') return recalculated
      counted.steps = recalculated.steps
      counted.parts = recalculated.parts
      return undefined
    },
    SHEET_ENGINES
  )
  return { result, ...counted }
}

/** Heavy cases build documents of 200,000 cells: a generous timeout, so load never reads as a failure. */
const HEAVY = { timeout: 60_000 }

// What each heavy batch costs is asserted as the steps it charges, never as a time: the time
// bounds are held by the opt-in bench, sheet-formula-bench.test.ts (RUN_SHEET_FORMULA_BENCH=1).
describe('what a large recalculation charges, in the pure function', () => {
  test(
    '(a) 50,000 chained formulas in 200,000 cells, recomputed from their first cell, each read, indexed and evaluated once',
    () => {
      const stored = largeDocument(1000, (row, column) =>
        column <= 50 && !(row === 1 && column === 1)
          ? {
              f: `=${column === 1 ? `${columnLettersOf(50)}${row - 1}` : `${columnLettersOf(column - 1)}${row}`}+1`,
            }
          : { v: row }
      )
      const { result, steps, parts } = measured(stored, [write({ A1: 1 })])
      expect(result.kind).toBe('applied')
      expect(cellsOf(result as SheetBatchApplied)['AX1000']?.v).toBe(50_000)
      expect(parts).toEqual({ reading: 4 * 49_999, graph: 299_994, evaluating: 4 * 49_999 })
      expect(steps).toBe(699_986)
    },
    HEAVY
  )

  test(
    '(b) 38 sums of 26,000 cells in 200,000 cells: their areas are the evaluation',
    () => {
      const stored = largeDocument(999, (row, column) => ({ v: row + column }))
      const sums = Object.fromEntries(
        Array.from({ length: 38 }, (_, index) => [`HA${index + 1}`, '=SUM(A1:Z1000)'])
      )
      const { result, parts } = measured(stored, [write(sums)])
      expect(result.kind).toBe('applied')
      expect(parts).toEqual({ reading: 44, graph: 2090, evaluating: 38 * 26_002 })
    },
    HEAVY
  )

  test(
    '(c) a write and a clear on 200,000 cells holding 10,000 formulas no batch cell feeds evaluate none; a move is refused',
    () => {
      const stored = largeDocument(1000, (row, column) =>
        column <= 10 ? { f: `=${columnLettersOf(column + 100)}${row}*2`, v: 0 } : { v: row }
      )
      const writes = Object.fromEntries(
        Array.from({ length: 5000 }, (_, index) => [`GR${(index % 1000) + 1}`, index])
      )
      const written = measured(stored, [write(writes)])
      expect(written.parts).toEqual({ reading: 40_000, graph: 21_000, evaluating: 0 })
      const cleared = measured(stored, [{ op: 'clearRange', sheet: 'sheet1', range: 'GQ1:GR1000' }])
      expect(cleared.parts).toEqual({ reading: 40_000, graph: 22_000, evaluating: 0 })
      const moved = measured(stored, [
        { op: 'moveRows', sheet: 'sheet1', from: 1, count: 1, to: 300 },
      ])
      expect(moved.result).toMatchObject({ code: 'sheet-formula-references' })
      expect(moved.parts).toBeUndefined()
    },
    HEAVY
  )

  test('(d) the 40 sums are refused at the step ceiling, at the 39th sum', () => {
    expect(apply(budget(), totals(40))).toMatchObject({
      code: 'sheet-max-steps',
      message:
        'A batch may compute at most 1000000 steps of its formulas; this one needed more (it stopped at Totals!A39)',
    })
  })
})

/** `count` cells of column D, each measuring a text of 32,000 characters it builds. */
const longTexts = (count: number) =>
  write(
    Object.fromEntries(
      Array.from({ length: count }, (_, index) => [`D${index + 1}`, '=LEN(REPT("abcdefgh", 4000))'])
    )
  )

describe('the texts a formula reads and writes count in its steps', () => {
  test('400 cells building and measuring 32,000 characters are stored, counting 800,000 to 805,000 steps', () => {
    const { result, steps } = measured(budget(), [longTexts(400)])
    expect(cellsOf(result as SheetBatchApplied)['D400']).toEqual({
      f: '=LEN(REPT("abcdefgh", 4000))',
      v: 32_000,
    })
    expect(steps).toBeGreaterThanOrEqual(800_000)
    expect(steps).toBeLessThanOrEqual(805_000)
  })

  test('600 such cells are refused with sheet-max-steps', () => {
    expect(apply(budget(), [longTexts(600)])).toMatchObject({ code: 'sheet-max-steps' })
  })

  test('ten FIND of a long needle in a long text are stored, each charged its texts once', () => {
    const finds = write(
      Object.fromEntries(
        Array.from({ length: 10 }, (_, index) => [
          `F${index + 1}`,
          '=FIND(REPT("a",16000)&"b",REPT("a",32000))',
        ])
      )
    )
    const { result, parts } = measured(budget(), [finds])
    expect(cellsOf(result as SheetBatchApplied)['F10']?.v).toBe(0)
    expect(parts).toEqual({ reading: 28, graph: 20, evaluating: 40_140 })
  })

  test('a chain of 2,700 & in 100 cells is refused with sheet-max-steps at its first cell', () => {
    const chain = `=${Array.from({ length: 2701 }, () => 'A2').join('&')}`
    const cells = write(
      Object.fromEntries(Array.from({ length: 100 }, (_, index) => [`G${index + 1}`, chain]))
    )
    expect(apply(budget(), [cells])).toMatchObject({
      code: 'sheet-max-steps',
      message: expect.stringContaining('(it stopped at Sheet1!G1)'),
    })
  })

  test(
    'UNIQUE over a range of 100,000 distinct texts charges the range, its texts and its elements once',
    () => {
      const rows = 4000
      const letters = Array.from({ length: 25 }, (_, index) => columnLettersOf(index + 1))
      const texts = Object.fromEntries(
        Array.from({ length: rows }, (_, row) =>
          letters.map((letter, column) => [
            `${letter}${row + 1}`,
            { v: `text-${String(row * 25 + column).padStart(25, '0')}` },
          ])
        ).flat()
      )
      const stored: StoredSheetDocument = {
        version: 1,
        edits: [],
        sheets: [{ id: 'sheet1', name: 'Sheet1', rowCount: rows, columnCount: 26, cells: texts }],
      }
      const { result, parts } = measured(stored, [write({ Z1: '=UNIQUE(A1:Y4000)' })])
      expect(cellsOf(result as SheetBatchApplied)['Z1']).toEqual({
        f: '=UNIQUE(A1:Y4000)',
        v: '#VALUE!',
        e: 'value',
      })
      // The range's area, then one step for each text of 30 characters, then the elements kept.
      expect(parts?.evaluating).toBe(2 + 100_000 + 100_000 + 100_000)
    },
    HEAVY
  )
})

/** Twenty distinct formulas of 7,999 tokens in column E from row `first`: 3,999 additions, then a number. */
const longFormulas = (first: number) =>
  write(
    Object.fromEntries(
      Array.from({ length: 20 }, (_, index) => [
        `E${first + index}`,
        `=${'1+'.repeat(3999)}${1000 + first + index}`,
      ])
    )
  )

/** A stored document of 550 distinct formulas of 7,999 tokens, in column E. */
const crowded = (): StoredSheetDocument =>
  budget(
    Object.fromEntries(
      Array.from({ length: 550 }, (_, index) => [
        `E${index + 1}`,
        { f: `=${'1+'.repeat(3999)}${1000 + index}`, v: 3999 + 1000 + index },
      ])
    )
  )

describe('every change reads every formula of the document', () => {
  test(
    'five batches of twenty long formulas are stored, the fifth counting 875,000 to 885,000; the sixth is refused',
    () => {
      const fifth = [1, 21, 41, 61].reduce(
        (document, first) => applied(document, [longFormulas(first)]).document,
        budget()
      )
      const { result, steps } = measured(fifth, [longFormulas(81)])
      expect(result.kind).toBe('applied')
      expect(steps).toBeGreaterThanOrEqual(875_000)
      expect(steps).toBeLessThanOrEqual(885_000)
      const sixth = apply((result as SheetBatchApplied).document, [longFormulas(101)])
      expect(sixth).toMatchObject({ code: 'sheet-max-steps' })
    },
    HEAVY
  )

  test(
    '550 stored long formulas and a batch writing one value elsewhere: refused while reading, at the 126th formula',
    () => {
      // 125 formulas of 7,999 tokens and their cells are exactly 1,000,000 steps of reading: the
      // 126th crosses the ceiling before any formula is indexed past it or evaluated.
      expect(apply(crowded(), [write({ G1: 'note' })])).toMatchObject({
        code: 'sheet-max-steps',
        message: expect.stringContaining('(it stopped at Sheet1!E126)'),
      })
    },
    HEAVY
  )

  test('the same document and a batch clearing them is stored', () => {
    const cleared = apply(crowded(), [{ op: 'clearRange', sheet: 'sheet1', range: 'E1:E550' }])
    expect(cleared.kind).toBe('applied')
  })

  test('a formula of 1,000,000 characters is refused by its length as it is read, before anything is evaluated', () => {
    const formula = `=${'1'.repeat(1_000_000)}`
    const refusal = {
      kind: 'refused',
      code: 'sheet-formula-length',
      message: 'Cell Sheet1!C1: a formula holds at most 8192 characters; this one holds 1000000',
    } as const
    expect(apply(budget(), [write({ C1: formula })])).toEqual(refusal)
    // Written beside 600 formulas whose evaluation alone would pass the step ceiling, first or
    // last: the length refuses the batch, so it was judged in the reading, before any evaluation.
    const heavy = Object.fromEntries(
      Array.from({ length: 600 }, (_, index) => [`D${index + 1}`, '=LEN(REPT("abcdefgh", 4000))'])
    )
    expect(apply(budget(), [write({ C1: formula, ...heavy })])).toEqual(refusal)
    expect(apply(budget(), [write({ ...heavy, C1: formula })])).toEqual(refusal)
  })
})

/** The functions of the unit contract over the budget's names. */
const FUNCTIONS = [
  { name: 'WITH_VAT', params: ['amount'], formula: '=amount*(1+vat_rate)' },
  { name: 'DOUBLE_VAT', params: ['amount'], formula: '=WITH_VAT(WITH_VAT(amount))' },
  { name: 'MY_TOTAL', params: ['values'], formula: '=SUM(values)' },
  {
    name: 'COMPOUND',
    params: ['amount', 'years'],
    formula: '=IF(years<=0, amount, COMPOUND(amount*1.1, years-1))',
  },
] as const

const NAMES = [
  { name: 'amounts', sheet: 'sheet1', range: 'B2:B4' },
  { name: 'vat_rate', sheet: 'sheet1', range: 'E1' },
  { name: 'Rent', sheet: 'sheet1', range: 'B2' },
] as const

const settingsOf = (settings: Extract<SheetOperation, { op: 'setSettings' }>['settings']) =>
  ({ op: 'setSettings', settings }) as const satisfies SheetOperation

/** The budget with its rate, its names, its functions and formulas over them, computed. */
const definedBudget = (): SheetBatchApplied =>
  applied(budget(), [
    write({ E1: 0.2 }),
    settingsOf({ names: NAMES, functions: FUNCTIONS }),
    write({
      C1: '=SUM(amounts)',
      C2: '=vat_rate*100',
      C3: '=rent*12',
      C4: '=WITH_VAT(B2)',
      C5: '=with_vat(B4)',
      C6: '=DOUBLE_VAT(100)',
      C7: '=MY_TOTAL(B2:B4)',
      C8: '=COMPOUND(100, 2)',
    }),
  ])

const reachedOf = (result: SheetBatchApplied) =>
  Object.keys(result.reached['sheet1'] ?? {}).toSorted()

describe('a document’s definitions, recomputed with their dependents', () => {
  test('the first batch computes every formula over the definitions', () => {
    const cells = cellsOf(definedBudget())
    expect(cells['C1']?.v).toBe(2609.9)
    expect(cells['C2']?.v).toBe(20)
    expect(cells['C3']?.v).toBe(28_800)
    expect(cells['C4']?.v).toBe(2880)
    expect(cells['C6']?.v).toBe(144)
    expect(cells['C8']?.v).toBe(121)
  })

  test('a cell of a named range recomputes the formulas reading the name', () => {
    const result = applied(definedBudget().document, [write({ B4: 200 })])
    expect(cellsOf(result)['C1']).toEqual({ f: '=SUM(amounts)', v: 2689.9 })
    expect(result.reached['sheet1']?.['C1']).toEqual({ f: '=SUM(amounts)', v: 2689.9 })
  })

  test('the cell of a name a function reads recomputes every call reaching it, and only those', () => {
    const result = applied(definedBudget().document, [write({ E1: 0.1 })])
    const cells = cellsOf(result)
    expect(cells['C4']?.v).toBe(2640)
    expect(cells['C5']?.v).toBe(132)
    expect(cells['C6']?.v).toBe(121)
    expect(reachedOf(result)).toEqual(['C2', 'C4', 'C5', 'C6', 'E1'])
  })

  test('narrowing a name recomputes every formula naming it and no other', () => {
    const result = applied(definedBudget().document, [
      settingsOf({ names: [{ ...NAMES[0], range: 'B2:B3' }, NAMES[1], NAMES[2]] }),
    ])
    expect(cellsOf(result)['C1']?.v).toBe(2489.9)
    expect(reachedOf(result)).toEqual(['C1'])
  })

  test('a removed name gives #NAME?', () => {
    const result = applied(definedBudget().document, [settingsOf({ names: [NAMES[0], NAMES[1]] })])
    expect(cellsOf(result)['C3']).toEqual({ f: '=rent*12', v: '#NAME?', e: 'name' })
    expect(reachedOf(result)).toEqual(['C3'])
  })

  test('a rewritten function recomputes its calls, directly and through another function', () => {
    const rewritten = [{ ...FUNCTIONS[0], formula: '=amount*2' }, ...FUNCTIONS.slice(1)]
    const result = applied(definedBudget().document, [settingsOf({ functions: rewritten })])
    expect(cellsOf(result)['C4']?.v).toBe(4800)
    expect(cellsOf(result)['C6']?.v).toBe(400)
    expect(reachedOf(result)).toEqual(['C4', 'C5', 'C6'])
  })

  test('a removed function gives #NAME? to its calls, directly and through another function', () => {
    const result = applied(definedBudget().document, [
      settingsOf({ functions: FUNCTIONS.slice(1) }),
    ])
    expect(cellsOf(result)['C4']?.e).toBe('name')
    expect(cellsOf(result)['C6']?.e).toBe('name')
  })

  test('one batch writing a formula and the name it reads, in either order, computes it', () => {
    const name = settingsOf({ names: [NAMES[0]] })
    const formula = write({ C1: '=SUM(amounts)' })
    expect(cellsOf(applied(budget(), [name, formula]))['C1']?.v).toBe(2609.9)
    expect(cellsOf(applied(budget(), [formula, name]))['C1']?.v).toBe(2609.9)
  })

  test('a name reading its own formula cell is a circle', () => {
    const result = applied(budget(), [
      settingsOf({ names: [{ name: 'total_c', sheet: 'sheet1', range: 'C1:C3' }] }),
      write({ C1: '=SUM(total_c)' }),
    ])
    expect(cellsOf(result)['C1']).toEqual({ f: '=SUM(total_c)', v: '#REF!', e: 'cycle' })
  })
})

const tall = (cells: Readonly<Record<string, SheetCell>> = {}): StoredSheetDocument => ({
  version: 1,
  edits: [],
  sheets: [{ id: 'sheet1', name: 'Sheet1', rowCount: 10_000, columnCount: 26, cells }],
})

const recalculated = (
  stored: StoredSheetDocument,
  operations: readonly SheetOperation[]
): SheetRecalculated => {
  const copy = openWorkingCopy(stored.sheets, stored.settings)
  operations.forEach((op) => {
    if (op.op === 'setSettings') copy.settings = { ...copy.settings, ...op.settings }
  })
  const result = recalculateWorkingCopy(copy, operations, stored.settings)
  if (result.kind !== 'computed') throw new Error(`refused: ${result.message}`)
  return result
}

const tokensOf = (formula: string): number => {
  const parsed = parseSheetFormula(formula.slice(1))
  return parsed.tokens
}

describe('what reading and computing the definitions charges', () => {
  test('a batch of 1,000 one-cell names and no formula charges 2,000 to 2,100 steps of reading', () => {
    const names = Array.from({ length: 1000 }, (_, index) => ({
      name: `name_${index}`,
      sheet: 'sheet1',
      range: `A${index + 1}`,
    }))
    const result = recalculated(tall(), [settingsOf({ names })])
    expect(result.parts.reading).toBeGreaterThanOrEqual(2000)
    expect(result.parts.reading).toBeLessThanOrEqual(2100)
  })

  test('a name over 100,000 cells is read cell by cell: 100,000 steps', () => {
    const stored = {
      ...tall({ L1: { f: '=SUM(history)' } }),
      settings: { names: [{ name: 'history', sheet: 'sheet1', range: 'A1:J10000' }] },
    }
    const result = recalculated(stored, [])
    expect(result.parts.evaluating).toBeGreaterThanOrEqual(100_000)
    expect(result.parts.evaluating).toBeLessThan(100_010)
  })

  test('FIB(10) is computed within 1,000 to 6,000 steps; FIB(25) is refused whole', () => {
    const fib = { name: 'FIB', params: ['n'], formula: '=IF(n<2, n, FIB(n-1)+FIB(n-2))' }
    const small = recalculated(
      { ...tall({ M1: { f: '=FIB(10)' } }), settings: { functions: [fib] } },
      []
    )
    expect(small.parts.evaluating).toBeGreaterThanOrEqual(1000)
    expect(small.parts.evaluating).toBeLessThanOrEqual(6000)
    const stored = { ...tall(), settings: { functions: [fib] } }
    const heavy = apply(stored, [write({ M2: '=FIB(25)' })])
    expect(heavy.kind === 'refused' ? heavy.code : 'applied').toBe('sheet-max-steps')
    expect(heavy.kind === 'refused' ? heavy.message : '').toContain('1000000')
  })

  test('a function no formula calls is not read by a batch changing no definition', () => {
    const used = { name: 'TWICE', params: ['x'], formula: '=x*2' }
    const unused = { name: 'UNUSED', params: [], formula: `=${'1+'.repeat(1000)}1` }
    const stored = { ...tall({ A1: { f: '=TWICE(1)' } }), settings: { functions: [used, unused] } }
    const result = recalculated(stored, [])
    // The cell, its tokens, the function read once, and the one entry of its reach.
    expect(result.parts.reading).toBe(
      tokensOf('=TWICE(1)') + 1 + (1 + 1 + tokensOf(used.formula)) + 1
    )
    expect(result.allocatedReachEntries).toBe(1)
  })

  test('a function called by 50,000 cells is read once per application', () => {
    const used = { name: 'TWICE', params: ['x'], formula: '=x*2' }
    const cells = Object.fromEntries(
      Array.from({ length: 50_000 }, (_, index) => [
        `${columnLettersOf((index % 5) + 1)}${Math.floor(index / 5) + 1}`,
        { f: '=TWICE(1)' },
      ])
    )
    const result = recalculated({ ...tall(cells), settings: { functions: [used] } }, [])
    expect(result.parts.reading).toBe(
      tokensOf('=TWICE(1)') + 50_000 + (1 + 1 + tokensOf(used.formula)) + 1
    )
    expect(result.allocatedReachEntries).toBe(1)
  })
})

/** One sheet holding `cells`, at version 1. */
const sheetWith = (cells: Readonly<Record<string, SheetCell>>): StoredSheetDocument => ({
  version: 1,
  edits: [],
  sheets: [{ id: 'sheet1', name: 'Sheet1', rowCount: 1000, columnCount: 26, cells }],
})

describe('formulas computed again after a merge or a replace', () => {
  test('a merge clearing a cell a formula reads costs the steps of a clearRange of that cell', () => {
    const stored = sheetWith({ A2: { v: 5 }, A3: { v: 7 }, C1: { f: '=A2+A3', v: 12 } })
    const merged = measured(stored, [
      { op: 'mergeCells', sheet: 'sheet1', range: 'A2:A3', how: 'all' },
    ])
    const cleared = measured(stored, [{ op: 'clearRange', sheet: 'sheet1', range: 'A3' }])
    if (merged.result.kind !== 'applied') throw new Error(merged.result.message)
    expect(merged.result.document.sheets[0]?.cells['C1']).toEqual({ f: '=A2+A3', v: 5 })
    expect(merged.steps).toBe(cleared.steps)
  })

  test('SUM replaced by MAX within formulas computes the formula as setting it would', () => {
    const stored = sheetWith({
      B2: { v: 1 },
      B3: { v: 7 },
      B4: { v: 3 },
      B5: { f: '=SUM(B2:B4)', v: 11 },
    })
    const replaced = measured(stored, [
      {
        op: 'findReplace',
        sheet: 'sheet1',
        find: 'SUM',
        replacement: 'MAX',
        includeFormulas: true,
      },
    ])
    const set = measured(stored, [
      { op: 'setCells', sheet: 'sheet1', cells: { B5: { formula: '=MAX(B2:B4)' } } },
    ])
    if (replaced.result.kind !== 'applied') throw new Error(replaced.result.message)
    expect(replaced.result.document.sheets[0]?.cells['B5']).toEqual({ f: '=MAX(B2:B4)', v: 7 })
    expect(replaced.steps).toBe(set.steps)
  })

  test('a formula a replace makes longer than 8192 characters is refused', () => {
    const stored = sheetWith({ B5: { f: '=SUM(B2:B4)', v: 0 } })
    const longer = measured(stored, [
      {
        op: 'findReplace',
        sheet: 'sheet1',
        find: 'SUM',
        replacement: 'S'.repeat(1000),
        includeFormulas: true,
      },
      {
        op: 'findReplace',
        sheet: 'sheet1',
        find: 'S',
        replacement: 'SSSSSSSSS',
        includeFormulas: true,
      },
    ])
    expect(longer.result.kind === 'refused' ? longer.result.code : '').toBe('sheet-formula-length')
  })
})
