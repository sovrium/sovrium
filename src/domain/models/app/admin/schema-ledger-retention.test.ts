/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DEFAULT_KEEP, resolvePruneSet, type VersionRow } from './schema-ledger-retention'

/**
 * Build a synthetic 1..N ledger with optional restore-chain wiring.
 */
const ledger = (
  count: number,
  restores: Readonly<Record<number, number>> = {}
): ReadonlyArray<VersionRow> =>
  Array.from({ length: count }, (_, idx) => {
    const n = idx + 1
    const target = restores[n]
    return target !== undefined
      ? { versionNumber: n, restoredFromVersion: target }
      : { versionNumber: n }
  })

describe('resolvePruneSet — schema-version retention', () => {
  test('keeps v1, active, restore-chain rows, and newest `keep`', () => {
    // 12 versions, v5 restored from v2, v12 active, keep: 5
    const rows = ledger(12, { 5: 2 })
    const { toKeep, toPrune } = resolvePruneSet(rows, 5)

    // v1 (rule 1) + active v12 (rule 2) + v2 + v5 (rule 3) + v8..v12 (rule 4)
    expect([...toKeep].sort((a, b) => a - b)).toEqual([1, 2, 5, 8, 9, 10, 11, 12])
    expect([...toPrune].sort((a, b) => a - b)).toEqual([3, 4, 6, 7])
  })

  test('empty ledger produces empty sets', () => {
    const { toKeep, toPrune } = resolvePruneSet([], 5)
    expect(toKeep.size).toBe(0)
    expect(toPrune.size).toBe(0)
  })

  test('single version (v1) is always retained', () => {
    const { toKeep, toPrune } = resolvePruneSet(ledger(1), 5)
    expect([...toKeep]).toEqual([1])
    expect(toPrune.size).toBe(0)
  })

  test('keep larger than ledger size retains everything', () => {
    const { toKeep, toPrune } = resolvePruneSet(ledger(3), 99)
    expect([...toKeep].sort((a, b) => a - b)).toEqual([1, 2, 3])
    expect(toPrune.size).toBe(0)
  })

  test('keep=1 with no restore chain retains only v1 + active', () => {
    const { toKeep, toPrune } = resolvePruneSet(ledger(5), 1)
    expect([...toKeep].sort((a, b) => a - b)).toEqual([1, 5])
    expect([...toPrune].sort((a, b) => a - b)).toEqual([2, 3, 4])
  })

  test('4 versions, v4 active as a restore of v1, keep=2', () => {
    // v4 active (restored from v1), keep: 2. Expected retention: {1, 3, 4}.
    const rows = ledger(4, { 4: 1 })
    const { toKeep } = resolvePruneSet(rows, 2)
    expect(toKeep.has(1)).toBe(true)
    expect(toKeep.has(3)).toBe(true)
    expect(toKeep.has(4)).toBe(true)
  })

  test('defaults to DEFAULT_KEEP when keep omitted', () => {
    const rows = ledger(15)
    const { toKeep } = resolvePruneSet(rows)
    // Newest 10 = v6..v15, plus v1 = 11 retained.
    expect(toKeep.size).toBe(DEFAULT_KEEP + 1)
    expect(toKeep.has(1)).toBe(true)
    for (let n = 6; n <= 15; n++) expect(toKeep.has(n)).toBe(true)
  })

  test('floors fractional keep and coerces non-finite to default', () => {
    const rows = ledger(20)
    expect(resolvePruneSet(rows, 3.7).toKeep.size).toBe(4) // v1 + newest 3
    expect(resolvePruneSet(rows, Number.NaN).toKeep.size).toBe(DEFAULT_KEEP + 1)
  })

  test('clamps keep < 1 up to 1', () => {
    const { toKeep } = resolvePruneSet(ledger(5), 0)
    // keep=1 means newest 1 (v5) + v1
    expect([...toKeep].sort((a, b) => a - b)).toEqual([1, 5])
  })

  test('ignores non-integer / non-positive version numbers in input', () => {
    const rows: ReadonlyArray<VersionRow> = [
      { versionNumber: 1 },
      { versionNumber: 2 },
      { versionNumber: 0 },
      { versionNumber: -1 },
      { versionNumber: 1.5 },
    ]
    const { toKeep, toPrune } = resolvePruneSet(rows, 1)
    // Only v1 + v2 are integers ≥ 1; keep=1 → v2 (newest) + v1 (always).
    expect([...toKeep].sort((a, b) => a - b)).toEqual([1, 2])
    expect(toPrune.size).toBe(0)
  })

  test('toKeep and toPrune are disjoint partitions', () => {
    const rows = ledger(10, { 7: 3 })
    const { toKeep, toPrune } = resolvePruneSet(rows, 4)
    for (const n of toKeep) expect(toPrune.has(n)).toBe(false)
    expect(toKeep.size + toPrune.size).toBe(10)
  })

  test('keeps multiple restore chains', () => {
    // v3 restored from v1, v6 restored from v2. v8 active, keep=1.
    const rows = ledger(8, { 3: 1, 6: 2 })
    const { toKeep } = resolvePruneSet(rows, 1)
    // Rule 1 (v1), Rule 2 (v8), Rule 3 (1, 2, 3, 6), Rule 4 (v8)
    expect(toKeep.has(1)).toBe(true)
    expect(toKeep.has(2)).toBe(true)
    expect(toKeep.has(3)).toBe(true)
    expect(toKeep.has(6)).toBe(true)
    expect(toKeep.has(8)).toBe(true)
  })
})
