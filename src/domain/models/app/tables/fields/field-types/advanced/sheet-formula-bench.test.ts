/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The wall-clock bench of a sheet's recalculation: the time bounds of the unit contract, each as
 * ruled, in the pure function. Opt-in, skipped by default (`RUN_SHEET_FORMULA_BENCH=1 bun test
 * <this file>`), because a time measured on a machine running other work is load, not a finding:
 * the gating unit tests assert what each case charges (its steps and their parts), the refusal
 * it reaches without the work, and a separation budget of one second where only time tells
 * linear from quadratic (docs/architecture/testing-strategy/22-wall-clock-assertions.md).
 * Run it on a quiet machine; every case is warmed once, then timed once.
 */

import { describe, expect, test } from 'bun:test'
import { txt } from '@/domain/models/app/tables/formula/catalogue/formula-value'
import { evaluateSheetFormula } from '@/domain/models/app/tables/formula/formula-evaluator'
import { parseSheetFormula } from '@/domain/models/app/tables/formula/formula-sheet-parser'
import { columnLettersOf } from './sheet-address-service'
import { applySheetBatch, type SheetBatchApplied } from './sheet-batch-service'
import { SHEET_ENGINES } from './sheet-engines-service'
import { recalculateSheet } from './sheet-recalculation-service'
import type { StoredSheetDocument } from './sheet-document-service'
import type { SheetCell } from './sheet-field-document'
import type { SheetOperation } from './sheet-field-operations'

const BENCH = Boolean(process.env['RUN_SHEET_FORMULA_BENCH'])

const LIMITS = { maxCells: 200_000, maxBytes: 50 * 1024 * 1024 }

/** `run` warmed once, then timed once, in milliseconds. */
const timed = <T>(run: () => T): { readonly result: T; readonly ms: number } => {
  run()
  const start = performance.now()
  const result = run()
  return { result, ms: performance.now() - start }
}

const apply = (stored: StoredSheetDocument, operations: readonly SheetOperation[]) =>
  applySheetBatch(stored, operations, LIMITS, recalculateSheet(stored), SHEET_ENGINES)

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

const column = <T>(letter: string, count: number, cellOf: (index: number) => T, from = 1) =>
  Object.fromEntries(
    Array.from({ length: count }, (_, index) => [`${letter}${index + from}`, cellOf(index)])
  )

/** The document of the unit contract: `Sheet1` of 1000 rows and 26 columns, and `Costs`. */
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

const wideSheet = (cells: Readonly<Record<string, SheetCell>>): StoredSheetDocument => ({
  version: 1,
  edits: [],
  sheets: [{ id: 'sheet1', name: 'Sheet1', rowCount: 1_048_576, columnCount: 16_384, cells }],
})

/** One sheet of `rows` rows filled on 200 columns. */
const largeDocument = (
  rows: number,
  cellOf: (row: number, column: number) => SheetCell
): StoredSheetDocument => {
  const letters = Array.from({ length: 200 }, (_, index) => columnLettersOf(index + 1))
  return wideSheet(
    Object.fromEntries(
      Array.from({ length: rows }, (_, row) =>
        letters.map((letter, at) => [`${letter}${row + 1}`, cellOf(row + 1, at + 1)])
      ).flat()
    )
  )
}

const totals = (count: number): readonly SheetOperation[] => [
  { op: 'addSheet', id: 'totals', name: 'Totals' },
  write(
    column('A', count, () => '=SUM(Sheet1!A1:Z1000)'),
    'totals'
  ),
]

const longFormulas = (first: number) =>
  write(column('E', 20, (index) => `=${'1+'.repeat(3999)}${1000 + first + index}`, first))

const BENCH_TIMEOUT = { timeout: 120_000 }

describe.skipIf(!BENCH)('the sheet formula bench: the unit contract’s time bounds', () => {
  test(
    'a recalculation’s cases, each under its bound',
    () => {
      const sums = wideSheet(column('C', 49_999, () => ({ f: '=SUM(A1:A2)', v: 0 })))
      const rows = wideSheet(
        column('E', 10_000, (index) => ({ f: `=SUM(B${index + 2}:D${index + 2})`, v: 0 }), 2)
      )
      const crowded = budget(
        column('E', 550, (index) => ({ f: `=${'1+'.repeat(3999)}${1000 + index}`, v: 0 }))
      )
      const fourth = [1, 21, 41, 61].reduce(
        (document, first) => (apply(document, [longFormulas(first)]) as SheetBatchApplied).document,
        budget()
      )
      const letters = Array.from({ length: 25 }, (_, index) => columnLettersOf(index + 1))
      const texts: StoredSheetDocument = {
        version: 1,
        edits: [],
        sheets: [
          {
            id: 'sheet1',
            name: 'Sheet1',
            rowCount: 4000,
            columnCount: 26,
            cells: Object.fromEntries(
              Array.from({ length: 4000 }, (_, row) =>
                letters.map((letter, at) => [
                  `${letter}${row + 1}`,
                  { v: `text-${String(row * 25 + at).padStart(25, '0')}` },
                ])
              ).flat()
            ),
          },
        ],
      }
      const chain = `=${Array.from({ length: 2701 }, () => 'A2').join('&')}`
      const cases: readonly (readonly [string, () => unknown, number])[] = [
        ['49,999 sums + A1', () => apply(sums, [write({ A1: 5 })]), 1000],
        ['49,999 sums + Z999', () => apply(sums, [write({ Z999: 5 })]), 300],
        [
          '10,000 row totals + B2:B5001',
          () => apply(rows, [write(column('B', 5000, () => 1, 2))]),
          500,
        ],
        [
          '550 stored long formulas + one value',
          () => apply(crowded, [write({ G1: 'note' })]),
          1000,
        ],
        ['the fifth batch of twenty long formulas', () => apply(fourth, [longFormulas(81)]), 1000],
        [
          'a formula of 1,000,000 characters',
          () => apply(budget(), [write({ C1: `=${'1'.repeat(1_000_000)}` })]),
          5,
        ],
        [
          'ten FIND',
          () =>
            apply(budget(), [
              write(column('F', 10, () => '=FIND(REPT("a",16000)&"b",REPT("a",32000))')),
            ]),
          100,
        ],
        [
          'ten SEARCH',
          () =>
            apply(budget(), [
              write(column('F', 10, () => '=SEARCH(REPT("a",16000)&"b",REPT("a",32000))')),
            ]),
          100,
        ],
        [
          'ten STRPOS',
          () =>
            apply(budget(), [
              write(column('F', 10, () => '=STRPOS(REPT("a",32000),REPT("a",16000)&"b")')),
            ]),
          100,
        ],
        [
          'UNIQUE over 100,000 texts',
          () => apply(texts, [write({ Z1: '=UNIQUE(A1:Y4000)' })]),
          300,
        ],
        [
          'a chain of 2,700 & in 100 cells',
          () => apply(budget(), [write(column('G', 100, () => chain))]),
          1000,
        ],
        [
          '(a) 50,000 chained formulas',
          () => {
            const stored = largeDocument(1000, (row, at) =>
              at <= 50 && !(row === 1 && at === 1)
                ? {
                    f: `=${at === 1 ? `${columnLettersOf(50)}${row - 1}` : `${columnLettersOf(at - 1)}${row}`}+1`,
                  }
                : { v: row }
            )
            return apply(stored, [write({ A1: 1 })])
          },
          1000,
        ],
        ['(d) the 40 sums refused', () => apply(budget(), totals(40)), 1000],
      ]
      const report = cases.map(([name, run, bound]) => ({ name, bound, ms: timed(run).ms }))
      console.table(report.map((each) => ({ ...each, ms: Number(each.ms.toFixed(2)) })))
      expect(report.filter((each) => each.ms >= each.bound)).toEqual([])
    },
    BENCH_TIMEOUT
  )

  test(
    'a text function past the cap, under 5 ms each',
    () => {
      const reader = {
        sheet: () => ({ rowCount: 1000, columnCount: 26 }),
        cell: () => ({ kind: 'blank' as const }),
      }
      const formulas = [
        '=SUBSTITUTE(REPT("a",32768),"a",REPT("b",32768))',
        '=REPLACE(REPT("a",32768),"a",REPT("b",32768))',
        '=PADSTART("a", 1E300, "x")',
        '=PADEND("a", 40000, "x")',
        '=LPAD("42", 32769, "*")',
        '=BASE(1, 2, 1E300)',
        '=BASE(255, 16, 32769)',
      ]
      const report = formulas.map((formula) => {
        const parsed = parseSheetFormula(formula.slice(1))
        if (!parsed.ok) throw new Error('unreadable')
        const { ms } = timed(() => evaluateSheetFormula(parsed.tree, reader, { take: () => true }))
        return { formula, ms }
      })
      const huge = 'a'.repeat(1_000_000)
      const all = [
        ...report,
        { formula: 'txt of 1,000,000 characters', ms: timed(() => txt(huge)).ms },
      ]
      console.table(all.map((each) => ({ ...each, ms: Number(each.ms.toFixed(3)) })))
      expect(all.filter((each) => each.ms >= 5)).toEqual([])
    },
    BENCH_TIMEOUT
  )

  test(
    '(b) 38 sums of 26,000 cells, and (c) a write and a clear on 10,000 unfed formulas, under 1000 ms each',
    () => {
      const sums = largeDocument(999, (row, at) => ({ v: row + at }))
      const unfed = largeDocument(1000, (row, at) =>
        at <= 10 ? { f: `=${columnLettersOf(at + 100)}${row}*2`, v: 0 } : { v: row }
      )
      const runs = [
        timed(() => apply(sums, [write(column('HA', 38, () => '=SUM(A1:Z1000)'))])).ms,
        timed(() =>
          apply(unfed, [
            write(
              Object.fromEntries(
                Array.from({ length: 5000 }, (_, index) => [`GR${(index % 1000) + 1}`, index])
              )
            ),
          ])
        ).ms,
        timed(() => apply(unfed, [{ op: 'clearRange', sheet: 'sheet1', range: 'GQ1:GR1000' }])).ms,
      ]
      console.table(runs.map((ms) => ({ ms: Number(ms.toFixed(2)) })))
      expect(runs.filter((ms) => ms >= 1000)).toEqual([])
    },
    BENCH_TIMEOUT
  )

  test(
    'a batch the work ceiling refuses, under 50 ms',
    () => {
      const fullGrid = (rows: number): StoredSheetDocument => {
        const letters = Array.from({ length: 200 }, (_, index) => columnLettersOf(index + 1))
        return wideSheet(
          Object.fromEntries(
            Array.from({ length: rows }, (_, row) =>
              letters.map((letter, at) => [`${letter}${row + 1}`, { v: row * 200 + at }])
            ).flat()
          )
        )
      }
      const clears = Array.from({ length: 5000 }, () => ({
        op: 'clearRange' as const,
        sheet: 'sheet1',
        range: 'XFD1:XFD1048576',
      }))
      const moves = Array.from({ length: 5000 }, () => ({
        op: 'moveRows' as const,
        sheet: 'sheet1',
        from: 1,
        count: 1,
        to: 2001,
      }))
      const fifty = fullGrid(250)
      const twoHundred = fullGrid(1000)
      const filled = wideSheet(
        Object.fromEntries(
          Array.from({ length: 2000 }, (_, row) =>
            Array.from({ length: 25 }, (_, at) => [
              `${String.fromCharCode(65 + at)}${row + 1}`,
              { v: row },
            ])
          ).flat()
        )
      )
      const runs = [
        timed(() => applySheetBatch(filled, moves, LIMITS, recalculateSheet(filled), SHEET_ENGINES))
          .ms,
        timed(() =>
          applySheetBatch(
            fifty,
            clears,
            { ...LIMITS, maxCells: 50_000 },
            recalculateSheet(fifty),
            SHEET_ENGINES
          )
        ).ms,
        timed(() =>
          applySheetBatch(twoHundred, clears, LIMITS, recalculateSheet(twoHundred), SHEET_ENGINES)
        ).ms,
      ]
      console.table(runs.map((ms) => ({ ms: Number(ms.toFixed(2)) })))
      expect(runs.filter((ms) => ms >= 50)).toEqual([])
    },
    BENCH_TIMEOUT
  )
})
