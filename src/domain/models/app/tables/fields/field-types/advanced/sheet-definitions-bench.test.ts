/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The memory bench of a sheet's definitions: on a document of 99 functions
 * whose bodies hold 1,300 words that name nothing, and one function calling
 * them all, a batch of 300 formulas and an unrelated write over 1,000 stored
 * formulas must not grow the heap past 64 MB. Opt-in, skipped by default
 * (`SOVRIUM_BENCH=1 bun test <this file>`): a reading taken on a machine
 * running other work is load, not a finding, and the gating unit tests assert
 * the counts (the reach entries and the steps) instead. Run it on a quiet
 * machine; each case runs after a full garbage collection.
 */

import { describe, expect, test } from 'bun:test'
import { columnLettersOf } from './sheet-address-service'
import { applySheetBatch } from './sheet-batch-service'
import { SHEET_ENGINES } from './sheet-engines-service'
import { recalculateSheet } from './sheet-recalculation-service'
import type { StoredSheetDocument } from './sheet-document-service'
import type { SheetOperation } from './sheet-field-operations'

const BENCH = process.env['SOVRIUM_BENCH'] === '1'

const LIMITS = { maxCells: 200_000, maxBytes: 60 * 1024 * 1024 }

const MEGABYTE = 1024 * 1024

/** Four letters after a Q: a bare word that is no address and names nothing. */
const wordOf = (index: number): string =>
  `Q${Array.from({ length: 4 }, (_, at) => String.fromCodePoint(65 + (Math.floor(index / 26 ** at) % 26))).join('')}`

const FUNCTIONS = [
  {
    name: 'TOP',
    params: [],
    formula: `=${Array.from({ length: 99 }, (_, k) => `G${columnLettersOf(k + 1)}()`).join('+')}`,
  },
  ...Array.from({ length: 99 }, (_, k) => ({
    name: `G${columnLettersOf(k + 1)}`,
    params: [],
    formula: `=${Array.from({ length: 1300 }, (_, i) => wordOf(k * 1300 + i)).join('+')}`,
  })),
]

const documentOf = (
  cells: StoredSheetDocument['sheets'][number]['cells'],
  columnCount = 26
): StoredSheetDocument => ({
  version: 1,
  edits: [],
  settings: { functions: FUNCTIONS },
  sheets: [{ id: 'sheet1', name: 'Sheet1', rowCount: 1000, columnCount, cells }],
})

/** The heap a batch grows by, in megabytes, after a full collection before it. */
const heapGrowthOf = (stored: StoredSheetDocument, operations: readonly SheetOperation[]) => {
  Bun.gc(true)
  const before = process.memoryUsage()
  const result = applySheetBatch(
    stored,
    operations,
    LIMITS,
    recalculateSheet(stored),
    SHEET_ENGINES
  )
  const after = process.memoryUsage()
  return {
    kind: result.kind,
    heap: (after.heapUsed - before.heapUsed) / MEGABYTE,
    rss: (after.rss - before.rss) / MEGABYTE,
  }
}

describe.skipIf(!BENCH)('the sheet definitions bench: the heap a reach may take', () => {
  test('300 formulas in one batch grow the heap by at most 64 MB', () => {
    const cells = Object.fromEntries(
      Array.from({ length: 300 }, (_, i) => [`B${i + 1}`, { formula: `=IF(FALSE,TOP(),${i})` }])
    )
    const grown = heapGrowthOf(documentOf({}), [{ op: 'setCells', sheet: 'sheet1', cells }])
    console.log(`300 formulas: heap +${grown.heap.toFixed(1)} MB, rss +${grown.rss.toFixed(1)} MB`)
    expect(grown.kind).toBe('applied')
    expect(grown.heap).toBeLessThanOrEqual(64)
  })

  test('an unrelated write over 1,000 stored formulas grows the heap by at most 64 MB', () => {
    const cells = Object.fromEntries(
      Array.from({ length: 1000 }, (_, i) => [`B${i + 1}`, { f: `=TOP()+${i}`, v: 0 }])
    )
    const grown = heapGrowthOf(documentOf(cells, 4), [
      { op: 'setCells', sheet: 'sheet1', cells: { A1: { value: 1 } } },
    ])
    console.log(
      `1,000 formulas: heap +${grown.heap.toFixed(1)} MB, rss +${grown.rss.toFixed(1)} MB`
    )
    expect(grown.kind).toBe('applied')
    expect(grown.heap).toBeLessThanOrEqual(64)
  })
})
