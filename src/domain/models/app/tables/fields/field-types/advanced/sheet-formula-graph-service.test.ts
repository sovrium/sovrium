/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { applySheetBatch, type SheetBatchApplied } from './sheet-batch-service'
import { SHEET_ENGINES } from './sheet-engines-service'
import {
  componentsInOrder,
  dependentsOf,
  isCircle,
  readEdgesOf,
  readerIndexOf,
  readersOfCell,
  type GraphNode,
} from './sheet-formula-graph-service'
import { recalculateWorkingCopy, type SheetRecalculated } from './sheet-recalculation-service'
import { keyOf } from './sheet-working-copy-service'
import type { StoredSheetDocument } from './sheet-document-service'
import type { SheetCell } from './sheet-field-document'
import type { SheetOperation } from './sheet-field-operations'

const UNBOUNDED = { take: () => true }

/** A formula at column 3 of `row`, reading the one cell at column 3 of each row in `reads`. */
const node = (row: number, reads: readonly number[]): GraphNode => ({
  sheet: 's',
  key: keyOf(row, 3),
  reads: reads.map((read) => ({ sheet: 's', top: read, bottom: read, left: 3, right: 3 })),
})

describe('the formula graph', () => {
  test('marks the seeds and every formula reading a changed cell, transitively', () => {
    const nodes = [node(1, [9]), node(2, [1]), node(3, [])]
    const marked = dependentsOf(
      { nodes, index: readerIndexOf(nodes) },
      [],
      [{ sheet: 's', key: keyOf(9, 3) }],
      UNBOUNDED
    )
    expect([...(marked as Uint8Array)]).toEqual([1, 1, 0])
  })

  test('a range reader is marked by a change inside its rectangle', () => {
    const ranged: GraphNode = {
      sheet: 's',
      key: keyOf(1, 1),
      reads: [{ sheet: 's', top: 2, bottom: 4, left: 2, right: 2 }],
    }
    const marked = dependentsOf(
      { nodes: [ranged], index: readerIndexOf([ranged]) },
      [],
      [{ sheet: 's', key: keyOf(3, 2) }],
      UNBOUNDED
    )
    expect([...(marked as Uint8Array)]).toEqual([1])
  })

  test('stops at the reference past its counter', () => {
    const nodes = [node(1, [9]), node(2, [1])]
    const stopped = dependentsOf(
      { nodes, index: readerIndexOf(nodes) },
      [],
      [{ sheet: 's', key: keyOf(9, 3) }],
      {
        take: () => false,
      }
    )
    expect(stopped).toEqual({ stoppedAt: 0 })
  })

  test('orders each formula after what it reads, and groups a circle', () => {
    const nodes = [node(1, [2]), node(2, [1]), node(3, [1]), node(4, [4]), node(5, [])]
    const marked = new Uint8Array([1, 1, 1, 1, 1])
    const edges = readEdgesOf(nodes, marked, UNBOUNDED) as readonly (readonly number[])[]
    const components = componentsInOrder(marked, edges)
    const circles = components.filter((members) => isCircle(members, edges))
    expect(circles.map((members) => [...members].toSorted())).toEqual([[0, 1], [3]])
    const position = (index: number) => components.findIndex((group) => group.includes(index))
    expect(position(2)).toBeGreaterThan(position(0))
  })

  test('a chain of 200,000 formulas is ordered without recursing', () => {
    const nodes = Array.from({ length: 200_000 }, (_, index) =>
      node(index + 1, index === 0 ? [] : [index])
    )
    const marked = new Uint8Array(nodes.length).fill(1)
    const edges = readEdgesOf(nodes, marked, UNBOUNDED) as readonly (readonly number[])[]
    const components = componentsInOrder(marked, edges)
    expect(components).toHaveLength(200_000)
    expect(components[0]).toEqual([0])
  })
})

/** A batch applied with the server's recalculation: its outcome, and its steps by part. */
const measured = (stored: StoredSheetDocument, operations: readonly SheetOperation[]) => {
  const counted: { parts?: SheetRecalculated['parts']; steps?: number } = {}
  const result = applySheetBatch(
    stored,
    operations,
    LIMITS,
    (copy, ops) => {
      const recalculated = recalculateWorkingCopy(copy, ops)
      if (recalculated.kind === 'refused') return recalculated
      counted.parts = recalculated.parts
      counted.steps = recalculated.steps
      return undefined
    },
    SHEET_ENGINES
  )
  return { result, ...counted }
}

const LIMITS = { maxCells: 200_000, maxBytes: 50 * 1024 * 1024 }

const documentOf = (cells: Readonly<Record<string, SheetCell>>): StoredSheetDocument => ({
  version: 1,
  edits: [],
  sheets: [{ id: 'sheet1', name: 'Sheet1', rowCount: 1_048_576, columnCount: 16_384, cells }],
})

const writeValue = (address: string, value: number): SheetOperation => ({
  op: 'setCells',
  sheet: 'sheet1',
  cells: { [address]: { value } },
})

/** Heavy cases build documents of 50,000 formulas: a generous timeout, so load never reads as a failure. */
const HEAVY = { timeout: 60_000 }

/**
 * The budget a separation-sized run must meet, in milliseconds. The input is
 * sized so code of the wrong cost would take over ten seconds while the correct
 * code takes a few milliseconds alone, so a second tells the two apart with
 * load headroom.
 */
const SEPARATION_BUDGET_MS = 1000

/** One run of `work`, timed. */
const timedRun = (work: () => unknown): number => {
  const started = performance.now()
  work()
  return performance.now() - started
}

/**
 * The fastest of up to three timed runs, stopping at the first within the
 * budget (code that met it once has the right cost) or past ten times it (no
 * load explains that; only the wrong cost does).
 */
const fastestRun = (work: () => unknown, attemptsLeft = 3): number => {
  const ms = timedRun(work)
  if (attemptsLeft <= 1 || ms <= SEPARATION_BUDGET_MS || ms > SEPARATION_BUDGET_MS * 10) {
    return ms
  }
  return Math.min(ms, fastestRun(work, attemptsLeft - 1))
}

// What the graph costs is asserted as the steps it charges, and where no step tells the
// complexity classes apart as a separation budget: the time bounds are held by the opt-in
// bench, sheet-formula-bench.test.ts (RUN_SHEET_FORMULA_BENCH=1).
describe('the index of who reads what', () => {
  test('a look-up finds exactly the formulas whose references hold the cell, and visits no other', () => {
    const nodes: GraphNode[] = [
      {
        sheet: 's',
        key: keyOf(1, 9),
        reads: [{ sheet: 's', top: 2, bottom: 9, left: 2, right: 4 }],
      },
      {
        sheet: 's',
        key: keyOf(2, 9),
        reads: [{ sheet: 's', top: 5, bottom: 5, left: 3, right: 3 }],
      },
      {
        sheet: 's',
        key: keyOf(3, 9),
        reads: [{ sheet: 's', top: 6, bottom: 7, left: 1, right: 9 }],
      },
      {
        sheet: 't',
        key: keyOf(4, 9),
        reads: [{ sheet: 's', top: 1, bottom: 1, left: 3, right: 3 }],
      },
    ]
    const index = readerIndexOf(nodes)
    expect([...readersOfCell(index, { sheet: 's', key: keyOf(5, 3) })].toSorted()).toEqual([0, 1])
    expect([...readersOfCell(index, { sheet: 's', key: keyOf(6, 1) })]).toEqual([2])
    expect([...readersOfCell(index, { sheet: 's', key: keyOf(1, 3) })]).toEqual([3])
    expect([...readersOfCell(index, { sheet: 's', key: keyOf(10, 3) })]).toEqual([])
    expect([...readersOfCell(index, { sheet: 't', key: keyOf(5, 3) })]).toEqual([])
  })

  const sums = documentOf(
    Object.fromEntries(
      Array.from({ length: 49_999 }, (_, index) => [`C${index + 1}`, { f: '=SUM(A1:A2)', v: 0 }])
    )
  )

  test(
    '49,999 sums of A1:A2 and a write to A1: every one recomputed, each found once',
    () => {
      const { result, parts } = measured(sums, [writeValue('A1', 5)])
      expect(result.kind).toBe('applied')
      const cells = (result as SheetBatchApplied).document.sheets[0]!.cells
      expect(cells['C1']).toEqual({ f: '=SUM(A1:A2)', v: 5 })
      expect(cells['C49999']).toEqual({ f: '=SUM(A1:A2)', v: 5 })
      // Graph: 2 per formula indexed, A1 looked up and its 49,999 readers found, each reader's
      // cell looked up (none found), and one column ordered per reader.
      expect(parts).toEqual({ reading: 6 + 49_999, graph: 249_996, evaluating: 4 * 49_999 })
    },
    HEAVY
  )

  test(
    'the same document and a write to Z999: nothing recomputed, the graph its index and one look-up',
    () => {
      const { result, parts } = measured(sums, [writeValue('Z999', 5)])
      expect(result.kind).toBe('applied')
      expect(Object.keys((result as SheetBatchApplied).reached['sheet1'] ?? {})).toEqual(['Z999'])
      expect(parts).toEqual({ reading: 6 + 49_999, graph: 2 * 49_999 + 1, evaluating: 0 })
    },
    HEAVY
  )

  test(
    'the same text in 50,000 cells is read once: its tokens counted once, one step per cell',
    () => {
      const { parts } = measured(sums, [writeValue('Z999', 5)])
      expect(parts?.reading).toBe(6 + 49_999)
    },
    HEAVY
  )

  test(
    '10,000 row totals and a write to B2:B5001: 5,000 recomputed, the graph within 80,000 steps',
    () => {
      const totals = documentOf(
        Object.fromEntries(
          Array.from({ length: 10_000 }, (_, index) => [
            `E${index + 2}`,
            { f: `=SUM(B${index + 2}:D${index + 2})`, v: 0 },
          ])
        )
      )
      const writes: SheetOperation = {
        op: 'setCells',
        sheet: 'sheet1',
        cells: Object.fromEntries(
          Array.from({ length: 5000 }, (_, index) => [`B${index + 2}`, { value: 1 }])
        ),
      }
      const { result, parts } = measured(totals, [writes])
      expect(result.kind).toBe('applied')
      const reached = Object.keys((result as SheetBatchApplied).reached['sheet1'] ?? {})
      expect(reached.filter((address) => address.startsWith('E'))).toHaveLength(5000)
      // Graph: 4 per total indexed, 5,000 cells each finding one total, 5,000 totals' cells, and 3
      // columns ordered per recomputed total.
      expect(parts).toEqual({ reading: 70_000, graph: 70_000, evaluating: 25_000 })
    },
    HEAVY
  )

  // A look-up charges one step plus one per reader found, whatever it visits, so no count tells
  // a descent from a scan: a separation budget does. Scanning the 200,000 intervals on each of
  // 100,000 look-ups is 20 billion comparisons, about 40 s even as a tight loop over typed
  // arrays; descending the tree takes milliseconds.
  test(
    'a look-up costs the logarithm of the index, not its size: 100,000 look-ups over 200,000 intervals within the separation budget',
    () => {
      /** `count` formulas each reading a one-row interval of column C, none of them row 1. */
      const indexOver = (count: number) =>
        readerIndexOf(
          Array.from({ length: count }, (_, index) => ({
            sheet: 's',
            key: keyOf(index + 1, 9),
            reads: [{ sheet: 's', top: index + 2, bottom: index + 2, left: 3, right: 3 }],
          }))
        )
      const index = indexOver(200_000)
      expect(readersOfCell(index, { sheet: 's', key: keyOf(1, 3) })).toEqual([])
      expect(readersOfCell(index, { sheet: 's', key: keyOf(100_001, 3) })).toEqual([99_999])
      expect(readersOfCell(index, { sheet: 's', key: keyOf(210_000, 3) })).toEqual([])
      const ms = fastestRun(() => {
        for (let row = 0; row < 100_000; row += 1) {
          readersOfCell(index, { sheet: 's', key: keyOf(1 + (row % 2) * 210_000, 3) })
        }
      })
      expect(ms).toBeLessThan(SEPARATION_BUDGET_MS)
    },
    HEAVY
  )
})
