/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a drawing of a sheet reads of its layout, bounded by what it draws:
 * the lines of an axis that are drawn (neither hidden nor inside a collapsed
 * group), walked with one pointer over the sorted undrawn spans and stopped
 * once enough are found; where a drawn line sits among them, by halves; and
 * the merges meeting a drawn window, indexed once per drawing. A drawing's
 * work is at most the lines and columns it draws plus the sheet's spans,
 * groups and merges, never the sheet's extent. The server's table and the
 * editor's grid both read it. Pure, no I/O; `counter` counts the visits for
 * the tests that hold the bound.
 */

import { joinedSpans, lastOf, type AxisLayout, type LineSpan } from './sheet-layout-copy-service'
import type { SheetRectangle } from './sheet-address-service'

/* eslint-disable functional/immutable-data, functional/no-expression-statements, functional/no-let, functional/no-loop-statements, functional/prefer-immutable-types, no-restricted-syntax -- one walk per drawing, its lists and its counter local to the call */

/** What a drawing counts of its work: the lines and spans it visits, the merges it reads. */
export interface DrawnCounter {
  visits: number
}

/** Two lists of spans, each sorted by first line, merged into one sorted list. */
const mergedByFrom = (
  left: readonly LineSpan[],
  right: readonly LineSpan[],
  counter: DrawnCounter | undefined
): LineSpan[] => {
  const merged: LineSpan[] = []
  let i = 0
  let j = 0
  while (i < left.length || j < right.length) {
    if (counter !== undefined) counter.visits += 1
    const a = left[i]
    const b = right[j]
    if (b === undefined || (a !== undefined && a.from <= b.from)) {
      merged.push({ from: a!.from, count: a!.count })
      i += 1
    } else {
      merged.push({ from: b.from, count: b.count })
      j += 1
    }
  }
  return merged
}

/** The undrawn runs of an axis: its hidden spans and its collapsed groups, sorted and joined. */
export const undrawnSpansOf = (
  axis: Pick<AxisLayout, 'hidden' | 'groups'>,
  counter?: DrawnCounter
): readonly LineSpan[] =>
  joinedSpans(
    mergedByFrom(
      axis.hidden,
      axis.groups.filter((group) => group.collapsed),
      counter
    )
  )

/**
 * The first `most` drawn lines of an axis from line 1 to `last`, walked with
 * one pointer over the sorted undrawn runs: at most `most` lines and each run
 * once.
 */
export const firstDrawnLines = (
  undrawn: readonly LineSpan[],
  last: number,
  most: number,
  counter?: DrawnCounter
): readonly number[] => {
  const lines: number[] = []
  let line = 1
  let at = 0
  while (lines.length < most && line <= last) {
    if (counter !== undefined) counter.visits += 1
    const span = undrawn[at]
    if (span !== undefined && lastOf(span) < line) at += 1
    else if (span !== undefined && span.from <= line) {
      // Past the run in one step: each run is visited once.
      line = lastOf(span) + 1
      at += 1
    } else {
      lines.push(line)
      line += 1
    }
  }
  return lines
}

/** Where the drawn lines of an axis sit among its lines, read by halves. */
export interface DrawnIndex {
  /** The line drawn at index `index` (from 0). */
  readonly lineAt: (index: number) => number
  /** Where `line` is drawn (from 0); none when a run holds it. */
  readonly indexOf: (line: number) => number | undefined
}

/** Lines and their drawn places, each read in ⌈log₂(runs + 1)⌉ steps over the sorted runs. */
export const drawnIndexOf = (undrawn: readonly LineSpan[], counter?: DrawnCounter): DrawnIndex => {
  // hiddenBefore[k]: the lines runs 0 to k - 1 hide; one more entry than there are runs.
  const hiddenBefore: number[] = [0]
  for (const span of undrawn) hiddenBefore.push(hiddenBefore.at(-1)! + span.count)
  /** The first run of those meeting `holds`, found by halves. */
  const firstRun = (holds: (run: number) => boolean): number => {
    let low = 0
    let high = undrawn.length
    while (low < high) {
      if (counter !== undefined) counter.visits += 1
      const middle = (low + high) >> 1
      if (holds(middle)) high = middle
      else low = middle + 1
    }
    return low
  }
  // The drawn lines before run k: its first line less one, less what the runs before it hide.
  const drawnBefore = (run: number): number => undrawn[run]!.from - 1 - hiddenBefore[run]!
  const lineAt = (index: number): number =>
    index + 1 + hiddenBefore[firstRun((run) => drawnBefore(run) > index)]!
  const indexOf = (line: number): number | undefined => {
    const at = firstRun((run) => lastOf(undrawn[run]!) >= line)
    const span = undrawn[at]
    if (span !== undefined && span.from <= line) return undefined
    return line - 1 - hiddenBefore[at]!
  }
  return { lineAt, indexOf }
}

/** The merges meeting a drawn window, by the cells drawn inside them. */
export interface MergeWindow {
  /** The merge holding a drawn cell; none when none does. */
  readonly holding: (row: number, column: number) => SheetRectangle | undefined
}

/**
 * The merges meeting the window of `rows` by `columns` (drawn lines, sorted):
 * every merge read once, then each drawn cell inside one indexed, so a cell is
 * found in one step.
 */
export const mergeWindowOf = (
  merges: readonly SheetRectangle[],
  rows: readonly number[],
  columns: readonly number[],
  counter?: DrawnCounter
): MergeWindow => {
  const window = {
    top: rows[0] ?? 0,
    bottom: rows.at(-1) ?? -1,
    left: columns[0] ?? 0,
    right: columns.at(-1) ?? -1,
  }
  const meeting = merges.filter((merge) => {
    if (counter !== undefined) counter.visits += 1
    return meets(merge, window)
  })
  const byCell = new Map<string, SheetRectangle>(
    meeting.flatMap((merge) => {
      const cells = cellsInside(merge, rows, columns)
      if (counter !== undefined) counter.visits += cells.length
      return cells.map((cell) => [cell, merge] as const)
    })
  )
  return { holding: (row, column) => byCell.get(`${row}:${column}`) }
}

/** Whether two rectangles share a cell. */
const meets = (
  merge: SheetRectangle,
  window: {
    readonly top: number
    readonly bottom: number
    readonly left: number
    readonly right: number
  }
): boolean =>
  merge.bottom >= window.top &&
  merge.top <= window.bottom &&
  merge.right >= window.left &&
  merge.left <= window.right

/** The drawn cells a merge holds, as `row:column` keys. */
const cellsInside = (
  merge: SheetRectangle,
  rows: readonly number[],
  columns: readonly number[]
): readonly string[] => {
  const inRows = rows.filter((row) => row >= merge.top && row <= merge.bottom)
  const inColumns = columns.filter((column) => column >= merge.left && column <= merge.right)
  return inRows.flatMap((row) => inColumns.map((column) => `${row}:${column}`))
}
