/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which written cell a merge covers, found in one sweep down the rows. The
 * merges spanning the row reached sit in fixed slots, one per distinct left
 * column (merges spanning one row are disjoint, so no two share a left
 * column), and a Fenwick tree counts the occupied slots. A merge entering or
 * leaving writes one slot and updates the tree; a cell finds the occupied slot
 * of greatest left column at or before its own by a prefix count and a
 * descent of the tree. Each costs O(log M); nothing is moved. The batch
 * charges M for the sweep. Pure for its callers: no I/O, no Effect.
 */

import { columnOfKey, rowOfKey } from './sheet-working-copy-service'
import type { SheetRectangle } from './sheet-address-service'

/* eslint-disable functional/immutable-data, functional/no-expression-statements, functional/no-let, functional/no-loop-statements, functional/prefer-immutable-types -- a sweep's slots and tree, local to one call */

/** What the sweep counts: slot writes and tree steps. */
export interface SweepCounter {
  operations: number
  entries: number
}

/** A Fenwick tree over slots 1 to `size`, counting the occupied ones. */
interface Fenwick {
  readonly tree: Int32Array
  readonly size: number
  readonly counter: SweepCounter | undefined
}

const tick = (fenwick: Fenwick): void => {
  if (fenwick.counter !== undefined) fenwick.counter.operations += 1
}

/** Adds `by` (1 or -1) at slot `at`. */
const update = (fenwick: Fenwick, at: number, by: number): void => {
  for (let index = at; index <= fenwick.size; index += index & -index) {
    tick(fenwick)
    fenwick.tree[index] = (fenwick.tree[index] ?? 0) + by
  }
}

/** How many slots from 1 to `at` are occupied. */
const prefix = (fenwick: Fenwick, at: number): number => {
  let total = 0
  for (let index = at; index > 0; index -= index & -index) {
    tick(fenwick)
    total += fenwick.tree[index] ?? 0
  }
  return total
}

/** The slot holding the `k`-th occupied one, counting from 1. */
const kth = (fenwick: Fenwick, k: number): number => {
  let at = 0
  let left = k
  for (let step = 1 << Math.floor(Math.log2(Math.max(fenwick.size, 1))); step > 0; step >>= 1) {
    tick(fenwick)
    const next = at + step
    if (next <= fenwick.size && (fenwick.tree[next] ?? 0) < left) {
      at = next
      left -= fenwick.tree[next] ?? 0
    }
  }
  return at + 1
}

/** The number of `sorted` at or below `value`. */
const countAtMost = (sorted: readonly number[], value: number): number => {
  let low = 0
  let high = sorted.length
  while (low < high) {
    const middle = (low + high) >> 1
    if ((sorted[middle] ?? 0) <= value) low = middle + 1
    else high = middle
  }
  return low
}

/** Whether a merge covers a cell: it holds it, and the cell is not its top-left one. */
const covers = (merge: SheetRectangle, row: number, column: number): boolean =>
  column >= merge.left &&
  column <= merge.right &&
  row >= merge.top &&
  row <= merge.bottom &&
  (row !== merge.top || column !== merge.left)

/** The sweep's state: the merges by first and last row, the slots by left column, the tree. */
interface Sweep {
  readonly byTop: readonly SheetRectangle[]
  readonly byBottom: readonly SheetRectangle[]
  readonly lefts: readonly number[]
  readonly slots: (SheetRectangle | undefined)[]
  readonly fenwick: Fenwick
  entering: number
  leaving: number
}

/** Writes a merge into its slot, or empties the slot, and counts it in the tree. */
const place = (sweep: Sweep, merge: SheetRectangle, enter: boolean): void => {
  const rank = countAtMost(sweep.lefts, merge.left)
  if (enter === (sweep.slots[rank] === merge)) return
  tick(sweep.fenwick)
  sweep.slots[rank] = enter ? merge : undefined
  update(sweep.fenwick, rank, enter ? 1 : -1)
  if (enter && sweep.fenwick.counter !== undefined) sweep.fenwick.counter.entries += 1
}

/** The sweep moved down to `row`: the merges ended above it leave, those started by it enter. */
const sweepTo = (sweep: Sweep, row: number): void => {
  for (; sweep.leaving < sweep.byBottom.length; sweep.leaving++) {
    const gone = sweep.byBottom[sweep.leaving]!
    if (gone.bottom >= row) break
    place(sweep, gone, false)
  }
  for (; sweep.entering < sweep.byTop.length; sweep.entering++) {
    const merge = sweep.byTop[sweep.entering]!
    if (merge.top > row) break
    if (merge.bottom >= row) place(sweep, merge, true)
  }
}

/** The merge spanning the sweep's row whose left column is the greatest at or before `column`. */
const spanningAt = (sweep: Sweep, column: number): SheetRectangle | undefined => {
  const rank = countAtMost(sweep.lefts, column)
  const occupied = rank === 0 ? 0 : prefix(sweep.fenwick, rank)
  return occupied === 0 ? undefined : sweep.slots[kth(sweep.fenwick, occupied)]
}

/**
 * The first of `keys` (cell keys) a merge covers, with that merge; none when
 * none is covered. `counter`, when given, counts the slot writes and tree
 * steps, and each merge's entries into the slots.
 */
export const coveredCellOf = (
  merges: readonly SheetRectangle[],
  keys: readonly number[],
  counter?: SweepCounter
): { readonly key: number; readonly merge: SheetRectangle } | undefined => {
  const lefts = [...new Set(merges.map((merge) => merge.left))].toSorted((a, b) => a - b)
  const sweep: Sweep = {
    byTop: merges.toSorted((a, b) => a.top - b.top),
    byBottom: merges.toSorted((a, b) => a.bottom - b.bottom),
    lefts,
    slots: Array.from({ length: lefts.length + 1 }, () => undefined),
    fenwick: { tree: new Int32Array(lefts.length + 1), size: lefts.length, counter },
    entering: 0,
    leaving: 0,
  }
  for (const key of keys.toSorted((a, b) => a - b)) {
    const row = rowOfKey(key)
    sweepTo(sweep, row)
    const column = columnOfKey(key)
    const candidate = spanningAt(sweep, column)
    if (candidate !== undefined && covers(candidate, row, column)) return { key, merge: candidate }
  }
  return undefined
}
