/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { matchAll } from '@/domain/kernel/matching/linear-pattern'
import {
  compilePattern,
  isProgram,
  type PatternProgram,
} from '@/domain/kernel/matching/linear-pattern-program'
import { columnLettersOf } from './sheet-address-service'
import {
  applySheetBatch,
  mayApplyOn,
  sheetRereadRefusal,
  SHEET_MAX_WORK,
  sheetBatchPrecheck,
  sheetBatchWork,
  sheetCellsWritten,
  isStructuralOperation,
  sheetEditOf,
  tooManyOperationsRefusal,
  keepFormulasAsStored,
  type SheetBatchApplied,
  type SheetBatchRefusal,
} from './sheet-batch-service'
import {
  emptySheetDocument,
  type SheetEdit,
  type StoredSheetDocument,
} from './sheet-document-service'
import { SHEET_ENGINES } from './sheet-engines-service'
import { sheetPatternProgramSize } from './sheet-find-pattern-service'
import { SHEET_FIND_ENGINE } from './sheet-find-service'
import { applyOperation } from './sheet-operation-service'
import { openWorkingCopy } from './sheet-working-copy-service'
import type { SheetOperation } from './sheet-field-operations'

/** A pattern's program, case folded as a search's default; a test fails when it is none. */
const programOf = (find: string): PatternProgram => {
  const compiled = compilePattern(find, true)
  if (!isProgram(compiled)) throw new TypeError(`${find} did not compile`)
  return compiled
}

const LIMITS = { maxCells: 50_000, maxBytes: 5 * 1024 * 1024 }

/** Item / Amount, Rent 2400, Internet 89.9, Coffee 120, at version 1. */
const budget = (): StoredSheetDocument => {
  const [sheet] = emptySheetDocument().sheets
  return {
    version: 1,
    edits: [],
    sheets: [
      {
        ...sheet!,
        cells: {
          A1: { v: 'Item' },
          B1: { v: 'Amount' },
          A2: { v: 'Rent' },
          B2: { v: 2400 },
          A3: { v: 'Internet' },
          B3: { v: 89.9 },
          A4: { v: 'Coffee' },
          B4: { v: 120 },
        },
      },
    ],
  }
}

const applied = (
  stored: StoredSheetDocument,
  operations: readonly SheetOperation[],
  limits = LIMITS
): SheetBatchApplied => {
  const result = applySheetBatch(stored, operations, limits, keepFormulasAsStored, SHEET_ENGINES)
  if (result.kind !== 'applied') throw new Error(`refused: ${result.message}`)
  return result
}

const values = (stored: StoredSheetDocument, sheet = 0) =>
  Object.fromEntries(Object.entries(stored.sheets[sheet]!.cells).map(([a, c]) => [a, c.v]))

describe('applySheetBatch', () => {
  test('writes values and formulas, a value beginning with = staying a value', () => {
    const { document, reached } = applied({ ...emptySheetDocument(), edits: [] }, [
      {
        op: 'setCells',
        sheet: 'sheet1',
        cells: { A1: { value: '=1+1' }, A2: { formula: '=1+1' } },
      },
    ])
    expect(document.version).toBe(1)
    expect(document.sheets[0]!.cells).toEqual({ A1: { v: '=1+1' }, A2: { f: '=1+1' } })
    expect(reached['sheet1']).toEqual({ A1: { v: '=1+1' }, A2: { f: '=1+1' } })
  })

  test('rows inserted, deleted and moved carry their cells', () => {
    const { document } = applied(budget(), [
      { op: 'insertRows', sheet: 'sheet1', at: 3, count: 1 },
      { op: 'deleteRows', sheet: 'sheet1', at: 2, count: 1 },
      { op: 'moveRows', sheet: 'sheet1', from: 4, count: 1, to: 2 },
    ])
    expect(values(document)).toEqual({
      A1: 'Item',
      B1: 'Amount',
      A2: 'Coffee',
      B2: 120,
      A4: 'Internet',
      B4: 89.9,
    })
    expect(document.sheets[0]!.rowCount).toBe(1000)
  })

  test('columns inserted, deleted and moved carry their cells', () => {
    const { document } = applied(budget(), [
      { op: 'insertColumns', sheet: 'sheet1', at: 'B', count: 1 },
      { op: 'deleteColumns', sheet: 'sheet1', at: 'A', count: 1 },
      { op: 'moveColumns', sheet: 'sheet1', from: 'B', count: 1, to: 'A' },
    ])
    expect(values(document)).toEqual({ A1: 'Amount', A2: 2400, A3: 89.9, A4: 120 })
    expect(document.sheets[0]!.columnCount).toBe(26)
  })

  test('cells inserted, deleted and moved shift the others as told', () => {
    const { document } = applied(budget(), [
      { op: 'insertCells', sheet: 'sheet1', range: 'B2', shift: 'down' },
      { op: 'deleteCells', sheet: 'sheet1', range: 'A3', shift: 'left' },
      { op: 'moveRange', sheet: 'sheet1', range: 'A1:A2', to: 'D1' },
    ])
    expect(values(document)).toEqual({
      B1: 'Amount',
      A3: 2400,
      A4: 'Coffee',
      B4: 89.9,
      B5: 120,
      D1: 'Item',
      D2: 'Rent',
    })
  })

  test('a moved row placed below its run moves past the rows between', () => {
    const { document } = applied(budget(), [
      { op: 'moveRows', sheet: 'sheet1', from: 2, count: 1, to: 5 },
    ])
    expect(values(document)['A4']).toBe('Rent')
    expect(values(document)['A2']).toBe('Internet')
  })

  test('a cleared range answers its emptied cells as null', () => {
    const { document, reached } = applied(budget(), [
      { op: 'clearRange', sheet: 'sheet1', range: 'B2:B3' },
    ])
    expect(values(document)).not.toHaveProperty('B2')
    expect(reached['sheet1']).toEqual({ B2: null, B3: null })
  })

  test('sheets are added, renamed and deleted, the last one kept', () => {
    const added = applied(budget(), [
      { op: 'addSheet', id: 'notes', name: 'Notes' },
      { op: 'renameSheet', sheet: 'sheet1', name: 'Costs' },
    ]).document
    expect(added.sheets.map((sheet) => sheet.name)).toEqual(['Costs', 'Notes'])
    const one = applied(added, [{ op: 'deleteSheet', sheet: 'notes' }]).document
    expect(one.sheets.map((sheet) => sheet.id)).toEqual(['sheet1'])
    expect(
      applySheetBatch(
        one,
        [{ op: 'deleteSheet', sheet: 'sheet1' }],
        LIMITS,
        keepFormulasAsStored,
        SHEET_ENGINES
      )
    ).toMatchObject({
      kind: 'refused',
    })
  })

  test('refuses an unknown sheet, a taken name and a cell outside the sheet', () => {
    const stored = budget()
    expect(
      applySheetBatch(
        stored,
        [{ op: 'clearRange', sheet: 'nope', range: 'A1' }],
        LIMITS,
        keepFormulasAsStored,
        SHEET_ENGINES
      )
    ).toMatchObject({ kind: 'refused' })
    expect(
      applySheetBatch(
        stored,
        [{ op: 'addSheet', id: 'x', name: 'sheet1' }],
        LIMITS,
        keepFormulasAsStored,
        SHEET_ENGINES
      )
    ).toMatchObject({ kind: 'refused' })
    expect(
      applySheetBatch(
        stored,
        [{ op: 'setCells', sheet: 'sheet1', cells: { A1001: { value: 1 } } }],
        LIMITS,
        keepFormulasAsStored,
        SHEET_ENGINES
      )
    ).toMatchObject({ kind: 'refused' })
  })

  test('refuses the batch whole at each ceiling, naming it', () => {
    const stored = budget()
    const twoMore = [{ op: 'setCells', sheet: 'sheet1', cells: { C1: { value: 1 } } }] as const
    expect(
      applySheetBatch(
        stored,
        twoMore,
        { ...LIMITS, maxCells: 8 },
        keepFormulasAsStored,
        SHEET_ENGINES
      )
    ).toMatchObject({
      code: 'sheet-max-cells',
    })
    expect(
      applySheetBatch(
        stored,
        twoMore,
        { ...LIMITS, maxBytes: 100 },
        keepFormulasAsStored,
        SHEET_ENGINES
      )
    ).toMatchObject({
      code: 'sheet-max-bytes',
    })
    const many = Array.from({ length: 200 }, (_, index) => ({
      op: 'addSheet' as const,
      id: `s${index}`,
      name: `S${index}`,
    }))
    expect(
      applySheetBatch(stored, many, LIMITS, keepFormulasAsStored, SHEET_ENGINES)
    ).toMatchObject({
      code: 'sheet-max-sheets',
    })
    expect(tooManyOperationsRefusal(5001)).toMatchObject({ code: 'sheet-max-operations' })
    expect(tooManyOperationsRefusal(5000)).toBeUndefined()
  })

  test('logs what the batch changed, keeping the last 32 batches', () => {
    const logged = Array.from({ length: 40 }).reduce<StoredSheetDocument>(
      (stored, _, index) =>
        applied(stored, [
          { op: 'setCells', sheet: 'sheet1', cells: { [`C${index + 1}`]: { value: index } } },
        ]).document,
      budget()
    )
    expect(logged.edits).toHaveLength(32)
    expect(logged.edits.at(-1)).toEqual({
      version: 41,
      structural: false,
      ranges: { sheet1: ['C40'] },
    })
  })
})

describe('sheetEditOf', () => {
  test('keeps addresses one by one up to a bound, then their bounding range', () => {
    const cells = Object.fromEntries(
      Array.from({ length: 70 }, (_, index) => [`B${index + 1}`, { value: index }])
    )
    expect(sheetEditOf([{ op: 'setCells', sheet: 'sheet1', cells }], 2).ranges).toEqual({
      sheet1: ['B1:B70'],
    })
    expect(
      sheetEditOf([{ op: 'insertRows', sheet: 'sheet1', at: 2, count: 1 }], 3).structural
    ).toBe(true)
  })
})

const after = (operations: readonly SheetOperation[]) => applied(budget(), operations).document

describe('mayApplyOn', () => {
  const rent = [{ op: 'setCells', sheet: 'sheet1', cells: { B2: { value: 2500 } } }] as const

  test('a batch on the current version always applies', () => {
    expect(mayApplyOn(budget(), 1, [{ op: 'insertRows', sheet: 'sheet1', at: 1, count: 1 }])).toBe(
      true
    )
  })

  test('a content batch whose cells nobody touched since is rebased', () => {
    const internet = [{ op: 'setCells', sheet: 'sheet1', cells: { B3: { value: 95 } } }] as const
    expect(mayApplyOn(after(rent), 1, internet)).toBe(true)
  })

  test('a batch touching a cell changed since conflicts', () => {
    const late = [{ op: 'clearRange', sheet: 'sheet1', range: 'A1:C9' }] as const
    expect(mayApplyOn(after(rent), 1, late)).toBe(false)
  })

  test('a structural batch, or one after a structural batch, conflicts', () => {
    expect(
      mayApplyOn(after(rent), 1, [{ op: 'insertRows', sheet: 'sheet1', at: 20, count: 2 }])
    ).toBe(false)
    const moved = after([{ op: 'insertRows', sheet: 'sheet1', at: 20, count: 2 }])
    expect(
      mayApplyOn(moved, 1, [{ op: 'setCells', sheet: 'sheet1', cells: { Z1: { value: 1 } } }])
    ).toBe(false)
  })

  test('a batch older than the edits log, or newer than the document, conflicts', () => {
    const forgotten = { ...after(rent), edits: [] }
    expect(
      mayApplyOn(forgotten, 1, [{ op: 'setCells', sheet: 'sheet1', cells: { Z1: { value: 1 } } }])
    ).toBe(false)
    expect(mayApplyOn(budget(), 5, rent)).toBe(false)
  })
})

/** A document of one sheet whose cells fill `columns` × `rows` from A1, each a number. */
const filled = (columns: number, rows: number): StoredSheetDocument => {
  const letters = Array.from({ length: columns }, (_, index) => String.fromCharCode(65 + index))
  const cells = Object.fromEntries(
    Array.from({ length: rows }, (_, row) =>
      letters.map((letter, column) => [`${letter}${row + 1}`, { v: row * columns + column }])
    ).flat()
  )
  return {
    version: 3,
    edits: [],
    sheets: [{ id: 'sheet1', name: 'Sheet1', rowCount: rows, columnCount: 26, cells }],
  }
}

const moves = (count: number, to: number): readonly SheetOperation[] =>
  Array.from({ length: count }, () => ({
    op: 'moveRows' as const,
    sheet: 'sheet1',
    from: 1,
    count: 1,
    to,
  }))

/**
 * A batch applied with a recalculation that counts its calls: a batch refused before any
 * operation applies never reaches it, so `recalculated` stays 0.
 */
const countingRecalculation = () => {
  const calls = { recalculated: 0 }
  return {
    calls,
    recalculate: (() => {
      calls.recalculated += 1
      return undefined
    }) as typeof keepFormulasAsStored,
  }
}

/**
 * The time one batch may take in the pure function, the sheet story's own figure: each case of
 * that contract is asserted under it, and it leaves more than ten times what a case costs
 * alone.
 */
const ONE_BATCH_MS = 1000

/** One run of `run`, timed in milliseconds. */
const timedOnce = <T>(run: () => T): { readonly result: T; readonly ms: number } => {
  const start = performance.now()
  const result = run()
  return { result, ms: performance.now() - start }
}

/**
 * The fastest of up to three timed runs of a pure `run`, stopping at the first within {@link
 * ONE_BATCH_MS} (code that met it once has the right cost) or past ten times it (no load
 * explains that).
 */
const timed = <T>(run: () => T, attemptsLeft = 3): { readonly result: T; readonly ms: number } => {
  const once = timedOnce(run)
  if (attemptsLeft <= 1 || once.ms <= ONE_BATCH_MS || once.ms > ONE_BATCH_MS * 10) return once
  const next = timed(run, attemptsLeft - 1)
  return next.ms < once.ms ? next : once
}

describe('the work of a batch', () => {
  test('charges each moving operation the cells held plus written, and each clear the smaller of its area and those', () => {
    const stored = budget()
    expect(
      sheetBatchWork(
        stored,
        [
          { op: 'setCells', sheet: 'sheet1', cells: { C1: { value: 1 }, C2: { value: 2 } } },
          { op: 'setCells', sheet: 'sheet1', cells: { C1: { value: 3 } } },
          { op: 'insertRows', sheet: 'sheet1', at: 1, count: 1 },
          { op: 'moveRange', sheet: 'sheet1', range: 'A1', to: 'D1' },
          { op: 'addSheet', id: 'notes', name: 'Notes' },
          { op: 'clearRange', sheet: 'sheet1', range: 'A1' },
        ],
        SHEET_ENGINES
      )
    ).toBe(2 * (8 + 3) + 1)
    expect(SHEET_MAX_WORK).toBe(500_000)
  })

  test('above the ceiling, the batch is refused before any operation applies', () => {
    const stored = filled(10, 1000)
    const over = applySheetBatch(
      stored,
      moves(51, 1001),
      LIMITS,
      keepFormulasAsStored,
      SHEET_ENGINES
    )
    expect(over).toEqual({
      kind: 'refused',
      code: 'sheet-max-work',
      message:
        'A batch may reach at most 500000 cells; this one would reach 510000 (51 operations that move cells and 0 that clear or clean them, in a document of 10000 cells)',
    })
    expect(
      applySheetBatch(stored, moves(50, 1001), LIMITS, keepFormulasAsStored, SHEET_ENGINES).kind
    ).toBe('applied')
  })

  test('a batch writing more cells than maxCells is refused first, a cell written twice counting twice', () => {
    const twice: readonly SheetOperation[] = [
      { op: 'setCells', sheet: 'sheet1', cells: { A1: { value: 'a' }, A2: { value: 'b' } } },
      { op: 'setCells', sheet: 'sheet1', cells: { A1: { value: 'c' } } },
    ]
    expect(
      applySheetBatch(
        budget(),
        twice,
        { ...LIMITS, maxCells: 2 },
        keepFormulasAsStored,
        SHEET_ENGINES
      )
    ).toEqual({
      kind: 'refused',
      code: 'sheet-max-cells',
      message: "A batch writes at most 2 cells, the field's maxCells; this one writes 3",
    })
    expect(
      applySheetBatch(
        budget(),
        [...twice, ...moves(1, 10)],
        { ...LIMITS, maxCells: 2 },
        keepFormulasAsStored,
        SHEET_ENGINES
      )
    ).toMatchObject({ code: 'sheet-max-cells' })
  })
})

// A red here under a loaded machine that passes when this file runs alone is load, not a finding.
describe('the time one batch may take, in the pure function', () => {
  test('(a) 10 row moves over 50,000 cells, the work ceiling, apply under 1000 ms', () => {
    const stored = filled(25, 2000)
    expect(sheetBatchWork(stored, moves(10, 2001), SHEET_ENGINES)).toBe(SHEET_MAX_WORK)
    const { result, ms } = timed(() =>
      applySheetBatch(stored, moves(10, 2001), LIMITS, keepFormulasAsStored, SHEET_ENGINES)
    )
    expect(result.kind).toBe('applied')
    expect(ms).toBeLessThan(ONE_BATCH_MS)
  })

  test('(b) 250 row moves over 2,000 cells, the work ceiling, apply under 1000 ms', () => {
    const stored = filled(20, 100)
    expect(sheetBatchWork(stored, moves(250, 101), SHEET_ENGINES)).toBe(SHEET_MAX_WORK)
    const { result, ms } = timed(() =>
      applySheetBatch(stored, moves(250, 101), LIMITS, keepFormulasAsStored, SHEET_ENGINES)
    )
    expect(result.kind).toBe('applied')
    expect(ms).toBeLessThan(ONE_BATCH_MS)
  })

  test('(c) 5000 one-cell writes on 50,000 cells apply under 1000 ms', () => {
    const stored = filled(25, 2000)
    const writes = Array.from({ length: 5000 }, (_, index) => ({
      op: 'setCells' as const,
      sheet: 'sheet1',
      cells: { [`Z${(index % 2000) + 1}`]: { value: index } },
    }))
    const { result, ms } = timed(() =>
      applySheetBatch(
        stored,
        writes,
        { ...LIMITS, maxCells: 200_000 },
        keepFormulasAsStored,
        SHEET_ENGINES
      )
    )
    expect(result.kind).toBe('applied')
    expect(ms).toBeLessThan(ONE_BATCH_MS)
  })

  // The work refusal is charged from the batch's shape by the precheck, before
  // any operation runs: the refusal, no recalculation and an unchanged document
  // are the whole proof.
  test('(d) 5000 row moves over 50,000 cells are refused by the precheck, nothing applied', () => {
    const stored = filled(25, 2000)
    const before = JSON.stringify(stored)
    const { calls, recalculate } = countingRecalculation()
    const result = applySheetBatch(stored, moves(5000, 2001), LIMITS, recalculate, SHEET_ENGINES)
    expect(result).toMatchObject({ kind: 'refused', code: 'sheet-max-work' })
    expect(sheetBatchPrecheck(stored, moves(5000, 2001), LIMITS, SHEET_ENGINES)).toEqual(
      result as SheetBatchRefusal
    )
    expect(calls.recalculated).toBe(0)
    expect(JSON.stringify(stored)).toBe(before)
  }, 60_000)
})

/**
 * One sheet of 1,048,576 rows and 16,384 columns whose cells fill A1:GR`rows`
 * (200 columns), at version 7.
 */
const fullGrid = (rows: number): StoredSheetDocument => {
  const letters = Array.from({ length: 200 }, (_, index) => columnLettersOf(index + 1))
  const cells = Object.fromEntries(
    Array.from({ length: rows }, (_, row) =>
      letters.map((letter, column) => [`${letter}${row + 1}`, { v: row * 200 + column }])
    ).flat()
  )
  return {
    version: 7,
    edits: [],
    sheets: [{ id: 'sheet1', name: 'Sheet1', rowCount: 1_048_576, columnCount: 16_384, cells }],
  }
}

const clears = (count: number, range: string): readonly SheetOperation[] =>
  Array.from({ length: count }, () => ({ op: 'clearRange' as const, sheet: 'sheet1', range }))

const WIDE = { maxBytes: 10_485_760 }

const reach = (work: number, moving: number, clearing: number, cells: number) =>
  `A batch may reach at most 500000 cells; this one would reach ${work} (${moving} operations that move cells and ${clearing} that clear or clean them, in a document of ${cells} cells)`

// A red here under a loaded machine that passes when this file runs alone is load, not a finding.
describe('every operation is charged for the cells it reaches', () => {
  const fifty = fullGrid(250)
  const twoHundred = fullGrid(1000)

  // Each refusal names the cells the batch would reach, a figure charged from
  // its ranges (250 million here) and never by visiting them.
  test('(a) 5000 clears of an empty column on 50,000 cells are refused by the precheck, nothing applied', () => {
    const before = JSON.stringify(fifty)
    const { calls, recalculate } = countingRecalculation()
    const limits = { ...WIDE, maxCells: 50_000 }
    const result = applySheetBatch(
      fifty,
      clears(5000, 'XFD1:XFD1048576'),
      limits,
      recalculate,
      SHEET_ENGINES
    )
    expect(result).toEqual({
      kind: 'refused',
      code: 'sheet-max-work',
      message: reach(250_000_000, 0, 5000, 50_000),
    })
    expect(
      sheetBatchPrecheck(fifty, clears(5000, 'XFD1:XFD1048576'), limits, SHEET_ENGINES)
    ).toEqual(result as SheetBatchRefusal)
    expect(calls.recalculated).toBe(0)
    expect(JSON.stringify(fifty)).toBe(before)
  }, 60_000)

  test('(b) the same batch on 200,000 cells is refused by the precheck, nothing applied', () => {
    const before = JSON.stringify(twoHundred)
    const { calls, recalculate } = countingRecalculation()
    const limits = { ...WIDE, maxCells: 200_000 }
    const batch = clears(5000, 'XFD1:XFD1048576')
    const result = applySheetBatch(twoHundred, batch, limits, recalculate, SHEET_ENGINES)
    expect(result).toMatchObject({ kind: 'refused', code: 'sheet-max-work' })
    expect((result as { message: string }).message).toContain('this one would reach 1000000000')
    expect(sheetBatchPrecheck(twoHundred, batch, limits, SHEET_ENGINES)).toEqual(
      result as SheetBatchRefusal
    )
    expect(calls.recalculated).toBe(0)
    expect(JSON.stringify(twoHundred)).toBe(before)
  }, 60_000)

  test('(c) two clears of 199,998 empty cells on 200,000 cells apply under 1000 ms; three are refused', () => {
    const limits = { ...WIDE, maxCells: 200_000 }
    expect(sheetBatchWork(twoHundred, clears(2, 'XFC1:XFD99999'), SHEET_ENGINES)).toBe(399_996)
    const { result, ms } = timed(() =>
      applySheetBatch(
        twoHundred,
        clears(2, 'XFC1:XFD99999'),
        limits,
        keepFormulasAsStored,
        SHEET_ENGINES
      )
    )
    expect(ms).toBeLessThan(ONE_BATCH_MS)
    expect(result.kind).toBe('applied')
    const stored = (result as SheetBatchApplied).document
    expect(stored.version).toBe(8)
    expect(stored.sheets[0]!.cells).toEqual(twoHundred.sheets[0]!.cells)
    expect((result as SheetBatchApplied).reached).toEqual({})
    const three = applySheetBatch(
      twoHundred,
      clears(3, 'XFC1:XFD99999'),
      limits,
      keepFormulasAsStored,
      SHEET_ENGINES
    )
    expect((three as { message: string }).message).toContain('this one would reach 599994')
  })

  test('(d) 5000 clears of A1 on 50,000 cells apply, A1 emptied', () => {
    expect(sheetBatchWork(fifty, clears(5000, 'A1'), SHEET_ENGINES)).toBe(5000)
    const result = applied(fifty, clears(5000, 'A1'), { ...WIDE, maxCells: 50_000 })
    expect(result.document.sheets[0]!.cells['A1']).toBeUndefined()
  })

  test('(e) 9 row moves and a clear of every cell reach exactly the ceiling; one more clear is refused', () => {
    const limits = { ...WIDE, maxCells: 50_000 }
    const batch: readonly SheetOperation[] = [
      ...Array.from({ length: 9 }, () => ({
        op: 'moveRows' as const,
        sheet: 'sheet1',
        from: 1,
        count: 1,
        to: 300,
      })),
      { op: 'clearRange', sheet: 'sheet1', range: 'A1:GR250' },
    ]
    expect(sheetBatchWork(fifty, batch, SHEET_ENGINES)).toBe(500_000)
    const { result, ms } = timed(() =>
      applySheetBatch(fifty, batch, limits, keepFormulasAsStored, SHEET_ENGINES)
    )
    expect(result.kind).toBe('applied')
    expect(ms).toBeLessThan(ONE_BATCH_MS)
    const over = applySheetBatch(
      fifty,
      [...batch, ...clears(1, 'A1')],
      limits,
      keepFormulasAsStored,
      SHEET_ENGINES
    )
    expect(over).toMatchObject({ code: 'sheet-max-work' })
    expect((over as { message: string }).message).toContain('this one would reach 500001')
  })

  test('(f) on 200 sheets, 5000 renames and 2500 deletions and additions apply under 1000 ms each', () => {
    const sheets = Array.from({ length: 200 }, (_, index) => ({
      id: `s${index}`,
      name: `Ledger ${index}`,
      rowCount: 1000,
      columnCount: 26,
      cells: {},
    }))
    const stored: StoredSheetDocument = { version: 1, edits: [], sheets }
    const renames: readonly SheetOperation[] = Array.from({ length: 5000 }, (_, index) => ({
      op: 'renameSheet',
      sheet: `s${index % 200}`,
      name: `Book ${index}`,
    }))
    const renamed = timed(() =>
      applySheetBatch(stored, renames, LIMITS, keepFormulasAsStored, SHEET_ENGINES)
    )
    expect(renamed.result.kind).toBe('applied')
    expect(renamed.ms).toBeLessThan(ONE_BATCH_MS)
    const pairs: readonly SheetOperation[] = Array.from({ length: 2500 }, (_, index) => [
      { op: 'deleteSheet' as const, sheet: index < 200 ? `s${index}` : `n${index - 200}` },
      { op: 'addSheet' as const, id: `n${index}`, name: `New ${index}` },
    ]).flat()
    const churned = timed(() =>
      applySheetBatch(stored, pairs, LIMITS, keepFormulasAsStored, SHEET_ENGINES)
    )
    expect(churned.result.kind).toBe('applied')
    expect(churned.ms).toBeLessThan(ONE_BATCH_MS)
  })

  test('(g) the precheck refuses 70,000 cells written on a field of 50,000, whatever the version', () => {
    const cells = Object.fromEntries(
      Array.from({ length: 70_000 }, (_, index) => [`A${index + 1}`, { value: index }])
    )
    const batch: readonly SheetOperation[] = [{ op: 'setCells', sheet: 'sheet1', cells }]
    expect(sheetBatchPrecheck(budget(), batch, LIMITS, SHEET_ENGINES)).toEqual({
      kind: 'refused',
      code: 'sheet-max-cells',
      message: "A batch writes at most 50000 cells, the field's maxCells; this one writes 70000",
    })
    expect(mayApplyOn(budget(), 1 - 1, batch)).toBe(false)
  })
})

/** A1 holding 1 and C1 reading it, beside a second sheet of notes. */
const withFormula = (): StoredSheetDocument => ({
  version: 2,
  edits: [],
  sheets: [
    {
      id: 'sheet1',
      name: 'Sheet1',
      rowCount: 1000,
      columnCount: 26,
      cells: { A1: { v: 1 }, C1: { f: '=A1' } },
    },
    { id: 'notes', name: 'Notes', rowCount: 1000, columnCount: 26, cells: {} },
  ],
})

describe('a document holding a formula', () => {
  const FORMULA_REFUSAL = {
    kind: 'refused' as const,
    code: 'sheet-formula-references' as const,
    message:
      'This document holds formulas, and their references are not rewritten yet: rows, columns and cells cannot be inserted, deleted or moved, nor sheets renamed or deleted, while it holds one',
  }

  test.each([
    [{ op: 'insertRows', sheet: 'sheet1', at: 1, count: 1 }],
    [{ op: 'renameSheet', sheet: 'notes', name: 'Ideas' }],
    [{ op: 'deleteSheet', sheet: 'notes' }],
  ] as const)('refuses %o, nothing applied', (op) => {
    const stored = withFormula()
    const before = JSON.stringify(stored)
    expect(
      applySheetBatch(stored, [op as SheetOperation], LIMITS, keepFormulasAsStored, SHEET_ENGINES)
    ).toEqual(FORMULA_REFUSAL)
    expect(JSON.stringify(stored)).toBe(before)
  })

  test('adding a sheet, writing and clearing cells still apply', () => {
    expect(applied(withFormula(), [{ op: 'addSheet', id: 'plan', name: 'Plan' }]).kind).toBe(
      'applied'
    )
    const written = applied(withFormula(), [
      { op: 'setCells', sheet: 'sheet1', cells: { B1: { value: 2 } } },
    ])
    expect(written.document.sheets[0]!.cells['B1']).toEqual({ v: 2 })
    expect(applied(withFormula(), [{ op: 'clearRange', sheet: 'sheet1', range: 'A1' }]).kind).toBe(
      'applied'
    )
  })

  test('a batch clearing the last formula, then inserting a row, applies', () => {
    const result = applied(withFormula(), [
      { op: 'clearRange', sheet: 'sheet1', range: 'C1' },
      { op: 'insertRows', sheet: 'sheet1', at: 1, count: 1 },
    ])
    expect(result.document.sheets[0]!.cells).toEqual({ A2: { v: 1 } })
  })

  test('without a formula a row is inserted; a formula written first refuses the insertion', () => {
    const plain = budget()
    expect(applied(plain, [{ op: 'insertRows', sheet: 'sheet1', at: 1, count: 1 }]).kind).toBe(
      'applied'
    )
    expect(
      applySheetBatch(
        withFormula(),
        [
          { op: 'clearRange', sheet: 'sheet1', range: 'C1' },
          { op: 'setCells', sheet: 'sheet1', cells: { C2: { formula: '=A1' } } },
          { op: 'insertRows', sheet: 'sheet1', at: 1, count: 1 },
        ],
        LIMITS,
        keepFormulasAsStored,
        SHEET_ENGINES
      )
    ).toEqual(FORMULA_REFUSAL)
    expect(
      applySheetBatch(
        withFormula(),
        [
          { op: 'setCells', sheet: 'sheet1', cells: { C2: { formula: '=A1' } } },
          { op: 'insertRows', sheet: 'sheet1', at: 1, count: 1 },
        ],
        LIMITS,
        keepFormulasAsStored,
        SHEET_ENGINES
      )
    ).toEqual(FORMULA_REFUSAL)
  })

  test('overwriting the formula with a value lifts the guard', () => {
    expect(
      applied(withFormula(), [
        { op: 'setCells', sheet: 'sheet1', cells: { C1: { value: 3 } } },
        { op: 'deleteSheet', sheet: 'notes' },
      ]).document.sheets
    ).toHaveLength(1)
  })
})

/** A sheet grown to the last row and column, its last row and column holding something. */
const atTheEdges = (): StoredSheetDocument => ({
  version: 2,
  edits: [],
  sheets: [
    {
      id: 'sheet1',
      name: 'Sheet1',
      rowCount: 1_048_576,
      columnCount: 16_384,
      cells: { A1048576: { v: 'Closing balance' }, XFD1: { v: 'Year end' } },
    },
  ],
})

describe('nothing is pushed off the grid', () => {
  const lastRow = 'Cell A1048576 would be pushed past the last row a sheet may have (1048576)'
  const lastColumn = 'Cell XFD1 would be pushed past the last column a sheet may have (XFD)'

  test.each([
    [{ op: 'insertRows', sheet: 'sheet1', at: 1, count: 1 }, lastRow],
    [{ op: 'insertCells', sheet: 'sheet1', range: 'A1', shift: 'down' }, lastRow],
    [{ op: 'insertColumns', sheet: 'sheet1', at: 'B', count: 1 }, lastColumn],
    [{ op: 'insertCells', sheet: 'sheet1', range: 'A1', shift: 'right' }, lastColumn],
  ] as const)('%o is refused, naming the cell', (op, message) => {
    expect(
      applySheetBatch(
        atTheEdges(),
        [op as SheetOperation],
        LIMITS,
        keepFormulasAsStored,
        SHEET_ENGINES
      )
    ).toEqual({
      kind: 'refused',
      code: 'sheet-off-grid',
      message,
    })
  })

  test('empty rows and columns pushed past the edge still go, the counts held at the edge', () => {
    const emptied = applied(atTheEdges(), [
      { op: 'clearRange', sheet: 'sheet1', range: 'A1048576' },
      { op: 'setCells', sheet: 'sheet1', cells: { XFD1: { value: null } } },
      { op: 'insertRows', sheet: 'sheet1', at: 1, count: 3 },
      { op: 'insertColumns', sheet: 'sheet1', at: 'A', count: 2 },
    ]).document
    expect(emptied.sheets[0]!.cells).toEqual({})
    expect([emptied.sheets[0]!.rowCount, emptied.sheets[0]!.columnCount]).toEqual([
      1_048_576, 16_384,
    ])
  })
})

describe('sheet ids every object inherits', () => {
  const INHERITED = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf'] as const
  const into = (address: string): readonly SheetOperation[] =>
    INHERITED.map((sheet) => ({ op: 'setCells', sheet, cells: { [address]: { value: sheet } } }))

  test('are written, logged and answered as the document’s own', () => {
    const added = applied(budget(), [
      ...INHERITED.map((id, index) => ({ op: 'addSheet' as const, id, name: `Branch ${index}` })),
      ...into('A1'),
    ])
    expect(added.document.sheets.map((sheet) => sheet.id)).toEqual(['sheet1', ...INHERITED])
    expect(Object.keys(added.reached).toSorted()).toEqual([...INHERITED].toSorted())
    INHERITED.forEach((sheet) => {
      expect(Object.hasOwn(added.reached, sheet)).toBe(true)
      expect(added.reached[sheet]).toEqual({ A1: { v: sheet } })
      expect(Object.hasOwn(added.document.edits.at(-1)!.ranges, sheet)).toBe(true)
    })
    const read = JSON.parse(JSON.stringify(added.document)) as StoredSheetDocument
    expect(read.sheets.find((sheet) => sheet.id === '__proto__')?.cells).toEqual({
      A1: { v: '__proto__' },
    })
  })

  test('are rebased as any id, and a batch touching a cell changed since conflicts', () => {
    const base = applied(budget(), [
      ...INHERITED.map((id, index) => ({ op: 'addSheet' as const, id, name: `Branch ${index}` })),
    ]).document
    const counted = applied(base, into('B1')).document
    expect(mayApplyOn(counted, base.version, into('C1'))).toBe(true)
    expect(mayApplyOn(counted, base.version, into('B1'))).toBe(false)
    expect(
      applySheetBatch(counted, into('C1'), LIMITS, keepFormulasAsStored, SHEET_ENGINES).kind
    ).toBe('applied')
  })
})

describe('a batch serialises its document once', () => {
  test('serialized is the stored text and bytes its UTF-8 length', () => {
    const result = applied(budget(), [
      { op: 'setCells', sheet: 'sheet1', cells: { C1: { value: 'Café ☕' } } },
    ])
    expect(result.serialized).toBe(JSON.stringify(result.document))
    expect(result.bytes).toBe(new TextEncoder().encode(result.serialized).length)
    expect(result.bytes).toBeGreaterThan(result.serialized.length)
  })
})

describe('every refusal carries a code', () => {
  test.each([
    [[{ op: 'setCells', sheet: 'sheet1', cells: { AB1: { value: 1 } } }], 'sheet-outside'],
    [[{ op: 'clearRange', sheet: 'sheet1', range: 'B2:A' }], 'sheet-not-a-range'],
    [[{ op: 'deleteColumns', sheet: 'sheet1', at: 'A', count: 26 }], 'sheet-keeps-one-line'],
    [[{ op: 'deleteSheet', sheet: 'sheet1' }], 'sheet-keeps-one-sheet'],
    [[{ op: 'addSheet', id: 'sheet1', name: 'Other' }], 'sheet-id-taken'],
    [[{ op: 'addSheet', id: 'other', name: 'SHEET1' }], 'sheet-name-taken'],
    [[{ op: 'renameSheet', sheet: 'gone', name: 'Gone' }], 'sheet-not-found'],
  ] as const)('%o is refused with %s', (operations, code) => {
    expect(
      applySheetBatch(
        budget(),
        operations as readonly SheetOperation[],
        LIMITS,
        keepFormulasAsStored,
        SHEET_ENGINES
      )
    ).toMatchObject({ kind: 'refused', code })
  })
})

describe('a sheet name a batch gives', () => {
  test.each([
    [{ op: 'addSheet', id: 'q3', name: 'Q3\u202Etxt' }, 'sheet-name-characters'],
    [{ op: 'renameSheet', sheet: 'sheet1', name: 'Q3\n' }, 'sheet-name-characters'],
    [{ op: 'renameSheet', sheet: 'sheet1', name: ' Costs' }, 'sheet-name-spaces'],
  ] as const)('%o is refused with %s', (op, code) => {
    expect(
      applySheetBatch(budget(), [op as SheetOperation], LIMITS, keepFormulasAsStored, SHEET_ENGINES)
    ).toMatchObject({
      kind: 'refused',
      code,
    })
  })
})

describe('sheet names', () => {
  test('two names equal after NFKC and lowercasing are the same name', () => {
    expect(
      applySheetBatch(
        budget(),
        [{ op: 'addSheet', id: 'wide', name: 'ＳＨＥＥＴ1' }],
        LIMITS,
        keepFormulasAsStored,
        SHEET_ENGINES
      )
    ).toMatchObject({
      kind: 'refused',
      message: 'The document already has a sheet named "ＳＨＥＥＴ1"',
    })
    expect(
      applySheetBatch(
        budget(),
        [
          { op: 'addSheet', id: 'files', name: 'ﬁles' },
          { op: 'addSheet', id: 'other', name: 'Files' },
        ],
        LIMITS,
        keepFormulasAsStored,
        SHEET_ENGINES
      )
    ).toMatchObject({ kind: 'refused' })
  })
})

/** An attendance sheet of 10,000 cells, A1:J1000. */
const tenThousand = () => filled(10, 1000)

/** A split of `range` at a space into four columns. */
const splitAtSpace = (range: string): SheetOperation => ({
  op: 'splitText',
  sheet: 'sheet1',
  range,
  separator: 'space',
  columns: 4,
})

describe('the clean-up operations are charged before any work', () => {
  test.each(['trimWhitespace', 'removeDuplicates', 'splitText'] as const)(
    'one %p of A1:J1000 on 10,000 cells is 10,000; of A1:A3, 3',
    (op) => {
      const of = (range: string): SheetOperation =>
        op === 'splitText'
          ? { op, sheet: 'sheet1', range, separator: 'comma', columns: 2 }
          : { op, sheet: 'sheet1', range }
      expect(sheetBatchWork(tenThousand(), [of('A1:J1000')], SHEET_ENGINES)).toBe(10_000)
      expect(sheetBatchWork(tenThousand(), [of('A1:A3')], SHEET_ENGINES)).toBe(3)
    }
  )

  test('a randomizeRange of A1:J1000 is its 1,000 rows plus 10,000 cells; setSettings is 0', () => {
    expect(
      sheetBatchWork(
        tenThousand(),
        [{ op: 'randomizeRange', sheet: 'sheet1', range: 'A1:J1000', seed: 1 }],
        SHEET_ENGINES
      )
    ).toBe(11_000)
    expect(
      sheetBatchWork(
        tenThousand(),
        [{ op: 'setSettings', settings: { spellcheck: false } }],
        SHEET_ENGINES
      )
    ).toBe(0)
  })

  test('a split writes at most the smaller of its area and the cells, times columns - 1', () => {
    expect(sheetCellsWritten(tenThousand(), [splitAtSpace('A1:A1000')])).toBe(3000)
    expect(sheetCellsWritten(tenThousand(), [splitAtSpace('A1:A1048576')])).toBe(30_000)
  })

  test('the work sentence counts the operations that clear or clean cells', () => {
    const batch: readonly SheetOperation[] = [
      ...Array.from({ length: 49 }, () => ({
        op: 'trimWhitespace' as const,
        sheet: 'sheet1',
        range: 'A1:J1000',
      })),
      ...moves(2, 1001),
    ]
    expect(sheetBatchPrecheck(tenThousand(), batch, LIMITS, SHEET_ENGINES)).toEqual({
      kind: 'refused',
      code: 'sheet-max-work',
      message:
        "A batch may reach at most 500000 cells; this one would reach 510000 (2 operations that move cells and 49 that clear or clean them, in a document of 10000 cells; each that splits, trims or removes duplicates also counts one cell for every 32 of the document's 0 characters of text)",
    })
  })

  test('a split refused for its cells is refused before its first cell is read', () => {
    // read, A1 refuses the split for its pieces; under a lower cell ceiling, it is never read
    const stored = {
      ...tenThousand(),
      sheets: [{ ...tenThousand().sheets[0]!, cells: { A1: { v: 'a b c d e' } } }],
    }
    const split: readonly SheetOperation[] = [
      { op: 'splitText', sheet: 'sheet1', range: 'A1', separator: 'space', columns: 2 },
    ]
    const counting = countingRecalculation()
    const read = applySheetBatch(
      stored,
      split,
      LIMITS,
      counting.recalculate,
      SHEET_ENGINES
    ) as SheetBatchRefusal
    expect(read.code).toBe('sheet-split-columns')
    const unread = applySheetBatch(
      stored,
      split,
      { ...LIMITS, maxCells: 0 },
      counting.recalculate,
      SHEET_ENGINES
    ) as SheetBatchRefusal
    expect(unread.code).toBe('sheet-max-cells')
    const wide = applySheetBatch(
      tenThousand(),
      [{ op: 'splitText', sheet: 'sheet1', range: 'A1:A1000', separator: 'space', columns: 1000 }],
      LIMITS,
      counting.recalculate,
      SHEET_ENGINES
    ) as SheetBatchRefusal
    expect(wide).toEqual({
      kind: 'refused',
      code: 'sheet-max-cells',
      message: "A batch writes at most 50000 cells, the field's maxCells; this one writes 999000",
    })
    expect(counting.calls.recalculated).toBe(0)
  })
})

/** The budget at version 5, the batch of version 5 having written `address`. */
const fiveWriting = (address: string): StoredSheetDocument => ({
  ...budget(),
  version: 5,
  edits: [2, 3, 4, 5].map((version): SheetEdit => ({
    version,
    structural: false,
    ranges: version === 5 ? { sheet1: [address] } : {},
  })),
})

describe('the clean-up operations rebase', () => {
  test('they are content operations', () => {
    const operations: readonly SheetOperation[] = [
      { op: 'trimWhitespace', sheet: 'sheet1', range: 'A1' },
      { op: 'removeDuplicates', sheet: 'sheet1', range: 'A1' },
      { op: 'randomizeRange', sheet: 'sheet1', range: 'A1', seed: 1 },
      { op: 'splitText', sheet: 'sheet1', range: 'A1', separator: 'comma', columns: 2 },
      { op: 'setSettings', settings: { spellcheck: true } },
    ]
    expect(operations.map(isStructuralOperation)).toEqual([false, false, false, false, false])
  })

  test('a trim of A1:A9 made on version 4 lands past C2 and conflicts with A3', () => {
    const trim = [{ op: 'trimWhitespace', sheet: 'sheet1', range: 'A1:A9' }] as const
    expect(mayApplyOn(fiveWriting('C2'), 4, trim)).toBe(true)
    expect(mayApplyOn(fiveWriting('A3'), 4, trim)).toBe(false)
  })

  test('a split of A2:A9 into 3 columns conflicts with a later write of C5', () => {
    const split = [
      { op: 'splitText', sheet: 'sheet1', range: 'A2:A9', separator: 'comma', columns: 3 },
    ] as const
    expect(mayApplyOn(fiveWriting('C5'), 4, split)).toBe(false)
    expect(mayApplyOn(fiveWriting('D5'), 4, split)).toBe(true)
    expect(sheetEditOf(split, 6).ranges).toEqual({ sheet1: ['A2:C9'] })
  })

  test('setSettings lands on any later version made of content batches, and logs no cell', () => {
    const settings = [{ op: 'setSettings', settings: { spellcheck: false } }] as const
    expect(mayApplyOn(fiveWriting('A1'), 1, settings)).toBe(true)
    expect(sheetEditOf(settings, 6)).toEqual({ version: 6, structural: false, ranges: {} })
  })
})

/** Four transcripts of 400,000 characters each in A1:A4: T = 1,600,000. */
const transcripts = (): StoredSheetDocument => ({
  version: 1,
  edits: [],
  sheets: [
    {
      ...{ id: 'sheet1', name: 'Sheet1', rowCount: 1000, columnCount: 26 },
      cells: Object.fromEntries(
        [1, 2, 3, 4].map((row) => [`A${row}`, { v: 'x '.repeat(200_000) }])
      ),
    },
  ],
})

/** Text of `row N X` in every cell of A1:J1000: T = 88,930. */
const attendance = (): StoredSheetDocument => {
  const cells = Object.fromEntries(
    Array.from({ length: 1000 }, (_row, r) =>
      'ABCDEFGHIJ'.split('').map((column) => [`${column}${r + 1}`, { v: `row ${r + 1} ${column}` }])
    ).flat()
  )
  return { ...filled(10, 1000), sheets: [{ ...filled(10, 1000).sheets[0]!, cells }] }
}

const trimsOf = (count: number, range: string): readonly SheetOperation[] =>
  Array.from({ length: count }, () => ({ op: 'trimWhitespace' as const, sheet: 'sheet1', range }))

describe('the text a clean-up reads is charged before it runs', () => {
  test.each(['trimWhitespace', 'removeDuplicates', 'splitText'] as const)(
    'one %p of A1:A4 over 1,600,000 characters is 4 cells plus 50,000',
    (op) => {
      const operation: SheetOperation =
        op === 'splitText'
          ? { op, sheet: 'sheet1', range: 'A1:A4', separator: 'comma', columns: 2 }
          : { op, sheet: 'sheet1', range: 'A1:A4' }
      expect(sheetBatchWork(transcripts(), [operation], SHEET_ENGINES)).toBe(50_004)
    }
  )

  test('a shuffle and a clear read no text', () => {
    expect(
      sheetBatchWork(
        transcripts(),
        [{ op: 'randomizeRange', sheet: 'sheet1', range: 'A1:A4', seed: 1 }],
        SHEET_ENGINES
      )
    ).toBe(8)
    expect(
      sheetBatchWork(
        transcripts(),
        [{ op: 'clearRange', sheet: 'sheet1', range: 'A1:A4' }],
        SHEET_ENGINES
      )
    ).toBe(4)
  })

  test('ten trims are refused naming the text, nine are charged 450,036', () => {
    expect(sheetBatchWork(transcripts(), trimsOf(9, 'A1:A4'), SHEET_ENGINES)).toBe(450_036)
    expect(sheetBatchPrecheck(transcripts(), trimsOf(10, 'A1:A4'), LIMITS, SHEET_ENGINES)).toEqual({
      kind: 'refused',
      code: 'sheet-max-work',
      message:
        "A batch may reach at most 500000 cells; this one would reach 500040 (0 operations that move cells and 10 that clear or clean them, in a document of 4 cells; each that splits, trims or removes duplicates also counts one cell for every 32 of the document's 1600000 characters of text)",
    })
  })

  test('the text a setCells of the batch writes counts too', () => {
    expect(
      sheetBatchWork(
        transcripts(),
        [
          { op: 'setCells', sheet: 'sheet1', cells: { B1: { value: 'y'.repeat(32_000) } } },
          { op: 'trimWhitespace', sheet: 'sheet1', range: 'A1' },
        ],
        SHEET_ENGINES
      )
    ).toBe(51_001)
  })

  test('on the attendance sheet, a trim of A1:J1000 is 12,780; 39 are 498,420; 40 are 511,200', () => {
    expect(sheetBatchWork(attendance(), trimsOf(1, 'A1:J1000'), SHEET_ENGINES)).toBe(12_780)
    expect(sheetBatchWork(attendance(), trimsOf(39, 'A1:J1000'), SHEET_ENGINES)).toBe(498_420)
    expect(sheetBatchWork(attendance(), trimsOf(40, 'A1:J1000'), SHEET_ENGINES)).toBe(511_200)
  })

  test('a split over two columns refuses the batch in the precheck, before any trim runs', () => {
    const batch: readonly SheetOperation[] = [
      ...trimsOf(10, 'A1:A4'),
      { op: 'splitText', sheet: 'sheet1', range: 'A1:B4', separator: 'space', columns: 2 },
    ]
    expect(sheetBatchPrecheck(transcripts(), batch, LIMITS, SHEET_ENGINES)?.code).toBe(
      'sheet-split-one-column'
    )
    const counting = countingRecalculation()
    const refused = applySheetBatch(
      transcripts(),
      batch,
      LIMITS,
      counting.recalculate,
      SHEET_ENGINES
    )
    expect(refused.kind === 'refused' && refused.code).toBe('sheet-split-one-column')
    expect(counting.calls.recalculated).toBe(0)
  })
})

describe('a goal seek in a batch', () => {
  const seek = {
    op: 'goalSeek',
    sheet: 'sheet1',
    set: 'B5',
    to: 1200,
    changing: 'B2',
  } as const satisfies SheetOperation

  test.each([
    [[{ op: 'setCells', sheet: 'sheet1', cells: { D1: { value: 'Agreed' } } }, seek]],
    [[seek, { ...seek, to: 1800 }]],
  ] as const)('is sent alone, refused before any charge (%#)', (operations) => {
    expect(
      sheetBatchPrecheck(budget(), operations, { maxCells: 0, maxBytes: 0 }, SHEET_ENGINES)
    ).toEqual({
      kind: 'refused',
      message: 'A goal seek is sent in a batch of its own',
      code: 'sheet-goal-alone',
    })
  })

  test('reaches no cell before it runs, writes one, and changes content', () => {
    expect(sheetBatchWork(budget(), [seek], SHEET_ENGINES)).toBe(0)
    expect(sheetCellsWritten(budget(), [seek])).toBe(1)
    expect(isStructuralOperation(seek)).toBe(false)
    expect(sheetEditOf([seek], 6).ranges).toEqual({ sheet1: ['B2'] })
  })

  test('made on version 4, it lands past a write of B3 and conflicts with a write of B2', () => {
    expect(mayApplyOn(fiveWriting('B3'), 4, [seek])).toBe(true)
    expect(mayApplyOn(fiveWriting('B2'), 4, [seek])).toBe(false)
  })
})

/** One sheet of 1000 rows and 26 columns holding 10 cells, with the merge A1:B1 or without. */
const tenCells = (merged: boolean): StoredSheetDocument => ({
  version: 1,
  edits: [],
  sheets: [
    {
      id: 'sheet1',
      name: 'Sheet1',
      rowCount: 1000,
      columnCount: 26,
      cells: Object.fromEntries(
        Array.from({ length: 10 }, (_cell, row) => [`A${row + 2}`, { v: row }])
      ),
      ...(merged ? { merges: ['A1:B1'] } : {}),
    },
  ],
})
const textDocument = (cells: Record<string, { v?: string; f?: string }>): StoredSheetDocument => ({
  version: 1,
  edits: [],
  sheets: [{ id: 'sheet1', name: 'Sheet1', rowCount: 1000, columnCount: 26, cells }],
})
const replace = (extra: Record<string, unknown> = {}) =>
  ({
    op: 'findReplace',
    sheet: 'sheet1',
    find: 'zz',
    replacement: 'y',
    ...extra,
  }) as SheetOperation
/** sheet1 and sheet2 at version 5, the log holding what version 5 changed. */
const atFive = (edit: SheetEdit): StoredSheetDocument => ({
  version: 5,
  edits: [edit],
  sheets: ['sheet1', 'sheet2'].map((id) => ({
    id,
    name: id,
    rowCount: 1000,
    columnCount: 26,
    cells: {},
  })),
})
/** One sheet holding one text of `length` characters. */
const oneText = (length: number) => textDocument({ A1: { v: 'q'.repeat(length) } })

/** A store whose version 5 wrote Z900 of `sheet`. */
const wroteOn = (sheet: string) =>
  atFive(sheetEditOf([{ op: 'setCells', sheet, cells: { Z900: { value: 1 } } }], 5))

/** The work of a batch on {@link tenCells}. */
const work = (operations: readonly SheetOperation[], merged = true) =>
  sheetBatchWork(tenCells(merged), operations, SHEET_ENGINES)

describe('what a layout change and a replace may reach', () => {
  const on = { sheet: 'sheet1' } as const

  test('each layout change counts one cell and the merges and spans of its sheet', () => {
    expect(work([{ op: 'setFrozen', ...on, rows: 1 }])).toBe(2)
    expect(work([{ op: 'unmergeCells', ...on, range: 'A1:D9' }])).toBe(2)
    for (const op of [
      { op: 'hideRows', ...on, at: 3, count: 1 },
      { op: 'showRows', ...on, at: 3, count: 1 },
      { op: 'hideColumns', ...on, at: 'C', count: 1 },
      { op: 'showColumns', ...on, at: 'C', count: 1 },
      { op: 'groupRows', ...on, at: 3, count: 1 },
      { op: 'ungroupRows', ...on, at: 3, count: 1 },
      { op: 'groupColumns', ...on, at: 'C', count: 1 },
      { op: 'ungroupColumns', ...on, at: 'C', count: 1 },
      { op: 'setGroupCollapsed', ...on, dimension: 'rows', at: 3, count: 1, collapsed: true },
      { op: 'resizeRows', ...on, at: 3, count: 1, size: 40 },
      { op: 'resizeColumns', ...on, at: 'C', count: 1, size: 40 },
    ] as const) {
      expect(work([op])).toBe(2)
    }
    expect(
      work([
        { op: 'hideRows', ...on, at: 3, count: 1 },
        { op: 'groupRows', ...on, at: 3, count: 1 },
      ])
    ).toBe(6)
  })

  test('a merge counts the cells it may clear, the merges and spans, and the merges it makes', () => {
    expect(work([{ op: 'mergeCells', ...on, range: 'A2:C5', how: 'all' }])).toBe(12)
    expect(work([{ op: 'mergeCells', ...on, range: 'A2:C5', how: 'horizontally' }])).toBe(15)
    expect(work([{ op: 'mergeCells', ...on, range: 'A2:C5', how: 'vertically' }])).toBe(14)
  })

  test('a move counts the merges and spans it carries, and nothing more on a sheet without them', () => {
    const move = [{ op: 'moveRows', ...on, from: 2, count: 1, to: 5 }] as const
    expect(work(move)).toBe(11)
    expect(work(move, false)).toBe(10)
    const many = Array.from({ length: 2501 }, () => move[0])
    const sentence = sheetBatchPrecheck(
      { ...tenCells(false), sheets: [{ ...tenCells(false).sheets[0]!, cells: bigCells(200) }] },
      many,
      LIMITS,
      SHEET_ENGINES
    )?.message
    expect(sentence).toBe(
      'A batch may reach at most 500000 cells; this one would reach 500200 (2501 operations that move cells and 0 that clear or clean them, in a document of 200 cells)'
    )
  })
})

/** `count` cells of text in column A. */
const bigCells = (count: number) =>
  Object.fromEntries(Array.from({ length: count }, (_cell, row) => [`A${row + 1}`, { v: 'x' }]))

describe('what a replace reads', () => {
  test('four texts of 400000 characters: 50004 for the sheet, 50002 for two cells; ten refused', () => {
    const document = textDocument(
      Object.fromEntries(
        ['A1', 'A2', 'A3', 'A4'].map((address) => [address, { v: 'q'.repeat(400_000) }])
      )
    )
    expect(sheetBatchWork(document, [replace()], SHEET_ENGINES)).toBe(50_004)
    expect(sheetBatchWork(document, [replace({ range: 'A1:A2' })], SHEET_ENGINES)).toBe(50_002)
    expect(
      sheetBatchWork(
        document,
        Array.from({ length: 9 }, () => replace()),
        SHEET_ENGINES
      )
    ).toBe(450_036)
    const refusal = sheetBatchPrecheck(
      document,
      Array.from({ length: 10 }, () => replace()),
      {
        maxCells: 50_000,
        maxBytes: 50 * 1024 * 1024,
      },
      SHEET_ENGINES
    )
    expect(refusal?.message).toContain('this one would reach 500040')
    expect(refusal?.message).toContain('1600000 characters of text')
    expect(refusal?.message).toContain('trims, removes duplicates or replaces')
  })

  test('texts of 32, 33 and 640 characters: 26 for a plain replace; a pattern each (L + 1) × P', () => {
    const document = textDocument({
      A1: { v: 'q'.repeat(32) },
      A2: { v: 'q'.repeat(33) },
      A3: { v: 'q'.repeat(640) },
    })
    expect(sheetBatchWork(document, [replace()], SHEET_ENGINES)).toBe(26)
    const size = sheetPatternProgramSize({ find: 'zz', searchByRegex: true })
    const units = [33, 34, 641].reduce((total, n) => total + Math.ceil((n * size) / 32), 0)
    expect(sheetBatchWork(document, [replace({ searchByRegex: true })], SHEET_ENGINES)).toBe(
      3 + units
    )
  })

  test('one text of 400000 characters searched with a+ costs 1 + ⌈400001 × P / 32⌉, refused past the ceiling before any search', () => {
    const size = sheetPatternProgramSize({ find: 'a+', searchByRegex: true })
    const charge = (length: number) => 1 + Math.ceil(((length + 1) * size) / 32)
    const search = [replace({ searchByRegex: true, find: 'a+' })]
    expect(sheetBatchWork(oneText(400_000), search, SHEET_ENGINES)).toBe(charge(400_000))
    const longest = Math.floor((499_999 * 32) / size) - 1
    expect(charge(longest)).toBeLessThanOrEqual(500_000)
    expect(
      sheetBatchPrecheck(
        oneText(longest + 64),
        search,
        {
          maxCells: 50_000,
          maxBytes: 50 * 1024 * 1024,
        },
        SHEET_ENGINES
      )?.code
    ).toBe('sheet-max-work')
  })

  test.each([
    ['.*a.*a.*a.*b', 'a'.repeat(600)],
    [String.raw`\d*\d*x`, '7'.repeat(20_000)],
  ])(
    '%s over its text is stored, the matcher taking no more steps than the units charged',
    (find, text) => {
      const document = textDocument({ A1: { v: text } })
      const search = [replace({ searchByRegex: true, find })]
      const charged = sheetBatchWork(document, search, SHEET_ENGINES) - 1
      const program = programOf(find)
      const counter = { steps: 0 }
      matchAll(program, text, (steps) => ((counter.steps += steps), true))
      expect(counter.steps).toBeLessThanOrEqual(charged * 32)
      expect(
        applySheetBatch(document, search, LIMITS, keepFormulasAsStored, SHEET_ENGINES).kind
      ).toBe('applied')
    }
  )

  test('50,000 texts of 10 characters searched by 500 patterns: the cells are read once, each pattern summing over their one length', () => {
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
    const plain = Object.fromEntries(
      Array.from({ length: 50_000 }, (_cell, index) => [
        `${letters[index % 26]}${Math.floor(index / 26) + 1}`,
        { v: 'abcdefghij' },
      ])
    )
    const reads = { count: 0 }
    const cells = new Proxy(plain, {
      get: (target, key) => {
        reads.count += 1
        return Reflect.get(target, key)
      },
    })
    const document: StoredSheetDocument = {
      version: 1,
      edits: [],
      sheets: [{ id: 'sheet1', name: 'Sheet1', rowCount: 2000, columnCount: 26, cells }],
    }
    const searches = Array.from({ length: 500 }, () => replace({ searchByRegex: true, find: 'b+' }))
    const size = SHEET_FIND_ENGINE.programSize(
      searches[0] as Extract<SheetOperation, { op: 'findReplace' }>
    )
    const work = sheetBatchWork(document, searches, SHEET_ENGINES)
    expect(reads.count).toBe(50_000)
    // Each pattern: the 50,000 cells it may reach, and each text's ⌈(L + 1) × P / 32⌉.
    expect(work).toBe(500 * (50_000 + 50_000 * Math.ceil(((10 + 1) * size) / 32)))
  })

  test('(a|a)+$ over 22 a and a b is stored, the matcher taking at most 32 times the units charged', () => {
    const text = `${'a'.repeat(22)}b`
    const document = textDocument({ A1: { v: text } })
    const search = [replace({ searchByRegex: true, find: '(a|a)+$' })]
    const charged = sheetBatchWork(document, search, SHEET_ENGINES) - 1
    const counter = { steps: 0 }
    matchAll(programOf('(a|a)+$'), text, (steps) => ((counter.steps += steps), true))
    expect(counter.steps).toBeLessThanOrEqual(charged * 32)
    expect(
      applySheetBatch(document, search, LIMITS, keepFormulasAsStored, SHEET_ENGINES).kind
    ).toBe('applied')
  })

  test('(a|a)*$ passes the shared shape check, and is refused for matching an empty text', () => {
    const refusal = sheetBatchPrecheck(
      textDocument({ A1: { v: `${'a'.repeat(22)}b` } }),
      [replace({ searchByRegex: true, find: '(a|a)*$' })],
      LIMITS,
      SHEET_ENGINES
    )
    expect(refusal?.message).toContain('can match without reading a character')
  })

  test('formulas are read when searched: 4 with them, 3 without', () => {
    const document = textDocument({ A1: { v: 'Lyon' }, B5: { f: '=SUM(B2:B4)' } })
    expect(sheetBatchWork(document, [replace({ includeFormulas: true })], SHEET_ENGINES)).toBe(4)
    expect(sheetBatchWork(document, [replace()], SHEET_ENGINES)).toBe(3)
  })
})

describe('rebase of a layout change and a replace', () => {
  test('a hide lands over a write of other cells; a write into a later merge does not', () => {
    const wrote = atFive(
      sheetEditOf([{ op: 'setCells', sheet: 'sheet1', cells: { C2: { value: 1 } } }], 5)
    )
    expect(mayApplyOn(wrote, 4, [{ op: 'hideRows', sheet: 'sheet1', at: 3, count: 1 }])).toBe(true)
    const merged = atFive(
      sheetEditOf([{ op: 'mergeCells', sheet: 'sheet1', range: 'A1:C1', how: 'all' }], 5)
    )
    expect(
      mayApplyOn(merged, 4, [{ op: 'setCells', sheet: 'sheet1', cells: { B1: { value: 1 } } }])
    ).toBe(false)
  })

  test('a replace of a sheet conflicts with any write of that sheet, never of another', () => {
    const op = [{ op: 'findReplace', sheet: 'sheet1', find: 'a', replacement: 'b' }] as const
    expect(mayApplyOn(wroteOn('sheet1'), 4, op)).toBe(false)
    expect(mayApplyOn(wroteOn('sheet2'), 4, op)).toBe(true)
    expect(isStructuralOperation(op[0])).toBe(false)
  })
})

describe('what checking the merges costs (M)', () => {
  const on = { sheet: 'sheet1' } as const
  const merge = { op: 'mergeCells', ...on, range: 'A3:B4', how: 'all' } as const
  const ops = [
    { op: 'splitText', ...on, range: 'C2:C11', separator: 'comma', columns: 2 },
    { op: 'removeDuplicates', ...on, range: 'A2:B11' },
    { op: 'randomizeRange', ...on, range: 'A2:B11', seed: 7 },
  ] as const

  test('a write checks the merges it might land in: 1 with the merge A1:B1, 0 without', () => {
    const write = [
      { op: 'setCells', ...on, cells: { C3: { value: 1 }, C4: { value: 2 } } },
    ] as const
    expect(work(write)).toBe(1)
    expect(work(write, false)).toBe(0)
  })

  test.each(ops)(
    '$op is its charge without merges plus M: 1, and 2 after a merge made earlier in the batch',
    (op) => {
      const today = work([op], false)
      expect(work([op])).toBe(today + 1)
      const mergeAlone = work([merge])
      expect(work([merge, op])).toBe(mergeAlone + today + 2)
    }
  )

  test('on a sheet without merges, the charge and its sentence leave merges out', () => {
    const document = {
      ...tenCells(false),
      sheets: [{ ...tenCells(false).sheets[0]!, cells: bigCells(200) }],
    }
    const removal = { op: 'removeDuplicates', ...on, range: 'A1:A200' } as const
    expect(sheetBatchWork(document, [removal], SHEET_ENGINES)).toBe(207)
    expect(
      sheetBatchPrecheck(
        document,
        Array.from({ length: 2416 }, () => removal),
        LIMITS,
        SHEET_ENGINES
      )?.message
    ).toBe(
      "A batch may reach at most 500000 cells; this one would reach 500112 (0 operations that move cells and 2416 that clear or clean them, in a document of 200 cells; each that splits, trims or removes duplicates also counts one cell for every 32 of the document's 200 characters of text)"
    )
  })
})

const grownDocument = (): StoredSheetDocument => ({
  version: 1,
  edits: [],
  sheets: [
    { id: 'sheet1', name: 'Sheet1', rowCount: 1000, columnCount: 26, cells: { A1: { v: 'a' } } },
  ],
})
const grow = (by: string) =>
  ({
    op: 'findReplace',
    sheet: 'sheet1',
    range: 'A1',
    find: 'a',
    replacement: by,
  }) as SheetOperation
const regex = {
  op: 'findReplace',
  sheet: 'sheet1',
  range: 'A1',
  find: 'b',
  replacement: 'c',
  searchByRegex: true,
} as SheetOperation
const trim = { op: 'trimWhitespace', sheet: 'sheet1', range: 'A1' } as SheetOperation

const thousand = 'a'.repeat(1000)

const trims = (k: number) => [
  grow(thousand),
  grow(thousand),
  ...Array.from({ length: k }, () => trim),
]

const one = (v: number | boolean): StoredSheetDocument => ({
  version: 1,
  edits: [],
  sheets: [{ id: 'sheet1', name: 'Sheet1', rowCount: 1000, columnCount: 26, cells: { A1: { v } } }],
})

/** A batch run as `applySheetBatch` runs it, answering the units left or the refusal. */
const run = (operations: readonly SheetOperation[]) => {
  const stored = grownDocument()
  const work = sheetBatchWork(stored, operations, SHEET_ENGINES)
  const copy = openWorkingCopy(stored.sheets, undefined, SHEET_MAX_WORK - work, SHEET_ENGINES)
  const refused = operations.reduce<SheetBatchRefusal | undefined>(
    (refusal, op, index) =>
      refusal ?? sheetRereadRefusal(copy, op, index) ?? applyOperation(copy, op),
    undefined
  )
  return refused === undefined ? { left: copy.replaceUnits, copy } : refused
}

describe('text a batch grew, charged when a later operation reads it again', () => {
  test('two replaces grow A1 to 1000000 characters; one pattern search after them leaves 218680 units', () => {
    expect(sheetPatternProgramSize({ find: 'b', searchByRegex: true })).toBe(8)
    const done = run([grow(thousand), grow(thousand), regex])
    if ('kind' in done) throw new TypeError(done.message)
    expect(done.left).toBe(218_680)
    expect(
      applySheetBatch(
        grownDocument(),
        [grow(thousand), grow(thousand), regex],
        LIMITS_LARGE,
        keepFormulasAsStored,
        SHEET_ENGINES
      ).kind
    ).toBe('applied')
  })

  test.each([2, 5, 25])('%i pattern searches after them are refused at operation 4', (k) => {
    const result = applySheetBatch(
      grownDocument(),
      [grow(thousand), grow(thousand), ...Array.from({ length: k }, () => regex)],
      LIMITS_LARGE,
      keepFormulasAsStored,
      SHEET_ENGINES
    )
    expect(result.kind === 'refused' ? result.message : '').toBe(
      "A batch may reach at most 500000 cells; operation 4 of this one would pass it reading again the text earlier replacements of the batch wrote, each 32 characters read, or 32 steps of a regular expression's search, counting one"
    )
  })

  test('14 trims after them are stored, 15 refused at operation 17', () => {
    expect(
      applySheetBatch(grownDocument(), trims(14), LIMITS_LARGE, keepFormulasAsStored, SHEET_ENGINES)
        .kind
    ).toBe('applied')
    const refused = applySheetBatch(
      grownDocument(),
      trims(15),
      LIMITS_LARGE,
      keepFormulasAsStored,
      SHEET_ENGINES
    )
    expect(refused.kind === 'refused' ? refused.message : '').toContain('operation 17 of this one')
  })

  test('replaces that grow nothing draw nothing: the batch spends its precheck and its writes exactly', () => {
    const operations = [grow('a'), grow('a'), regex, regex]
    const done = run(operations)
    if ('kind' in done) throw new TypeError(done.message)
    // Each replace writes A1's one character, one unit as it writes it; nothing is read again.
    const writes = 2
    expect(done.left).toBe(
      SHEET_MAX_WORK - sheetBatchWork(grownDocument(), operations, SHEET_ENGINES) - writes
    )
  })

  test('a pattern reads a number and a switch by their text: 12345 is 1 + ⌈6P/32⌉, TRUE 1 + ⌈5P/32⌉', () => {
    const size = sheetPatternProgramSize({ find: String.raw`\d+`, searchByRegex: true })
    const search = [
      {
        op: 'findReplace',
        sheet: 'sheet1',
        find: String.raw`\d+`,
        replacement: 'n',
        searchByRegex: true,
      },
    ] as SheetOperation[]
    expect(sheetBatchWork(one(12_345), search, SHEET_ENGINES)).toBe(1 + Math.ceil((6 * size) / 32))
    expect(sheetBatchWork(one(true), search, SHEET_ENGINES)).toBe(1 + Math.ceil((5 * size) / 32))
  })
})

const LIMITS_LARGE = { maxCells: 50_000, maxBytes: 50 * 1024 * 1024 }
