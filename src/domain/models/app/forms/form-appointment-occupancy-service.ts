/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How many places of each candidate slot the live rows already hold, as one
 * sorted sweep.
 *
 * A row overlaps a slot's span `[from, to)` (the slot with its buffers) when
 * it starts before `to` and ends after `from`; every row ending by `from`
 * also starts before `to`, so the count is (rows starting before `to`) minus
 * (rows ending by `from`). The slots of one window never overlap and are
 * sorted, so both bounds only grow: two cursors over the rows sorted by start
 * and by end each move forward, never back. Each row is visited at most twice
 * and each candidate once, whatever their numbers.
 */

/* eslint-disable functional/no-let, functional/no-loop-statements, functional/no-expression-statements -- two cursors local to one call: a fold would copy its state per row, and a recursive walk exhausts the stack on a hundred thousand rows */

/** A span a slot takes, its buffers included, in epoch milliseconds. */
export interface SlotSpan {
  readonly from: number
  readonly to: number
}

/** A live row holding a place: when it starts and ends. */
export interface HeldSpan {
  readonly start: number
  readonly end: number
}

/**
 * The places each span holds, in the spans' order. The spans must be sorted
 * and must not overlap, as a window's slots are; `visit` is called once per
 * row a cursor passes and once per span (a seam for a cost test).
 */
export const placesHeld = (
  spans: ReadonlyArray<SlotSpan>,
  rows: ReadonlyArray<HeldSpan>,
  visit: () => void = () => undefined
): ReadonlyArray<number> => {
  const starts = rows.map((row) => row.start).toSorted((a, b) => a - b)
  const ends = rows.map((row) => row.end).toSorted((a, b) => a - b)
  let started = 0
  let ended = 0
  return spans.map((span) => {
    while (started < starts.length && starts[started]! < span.to) {
      started += 1
      visit()
    }
    while (ended < ends.length && ends[ended]! <= span.from) {
      ended += 1
      visit()
    }
    visit()
    return started - ended
  })
}
