/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  drawnIndexOf,
  firstDrawnLines,
  mergeWindowOf,
  undrawnSpansOf,
} from './sheet-drawn-window-service'

/** 1,000 hidden rows and 1,000 collapsed groups, one line each, over a sheet of 1,048,576 rows. */
const AUDITED = {
  hidden: Array.from({ length: 1000 }, (_span, i) => ({ from: 10 + i * 4, count: 1 })),
  groups: Array.from({ length: 1000 }, (_group, i) => ({
    from: 12 + i * 4,
    count: 1,
    collapsed: true,
  })),
}

/** The drawn lines, the slow way: every line tested against every run. */
const naive = (undrawn: readonly { from: number; count: number }[], last: number) =>
  Array.from({ length: last }, (_line, i) => i + 1).filter(
    (line) => !undrawn.some((span) => span.from <= line && line < span.from + span.count)
  )

describe('the drawn lines of an axis', () => {
  test('1,000 hidden rows and 1,000 collapsed groups over 1,048,576 rows: at most 31 + 4,000 visits', () => {
    const counter = { visits: 0 }
    const undrawn = undrawnSpansOf(AUDITED, counter)
    const lines = firstDrawnLines(undrawn, 1_048_576, 31, counter)
    expect(lines).toEqual(naive(undrawn, 200).slice(0, 31))
    expect(counter.visits).toBeLessThanOrEqual(31 + 4000)
  })

  test('the walk stops at the extent and visits each run once when the runs come first', () => {
    const counter = { visits: 0 }
    const undrawn = undrawnSpansOf(AUDITED)
    const lines = firstDrawnLines(undrawn, 8000, 5000, counter)
    expect(lines).toEqual(naive(undrawn, 8000).slice(0, 5000))
    expect(counter.visits).toBeLessThanOrEqual(5000 + undrawn.length)
  })

  test('a drawn line is placed by halves, in at most ⌈log₂(runs + 1)⌉ steps', () => {
    const undrawn = undrawnSpansOf(AUDITED)
    const drawn = naive(undrawn, 5000)
    const counter = { visits: 0 }
    const index = drawnIndexOf(undrawn, counter)
    const steps = Math.ceil(Math.log2(undrawn.length + 1))
    for (const at of [0, 1, 7, 500, 1500, drawn.length - 1]) {
      counter.visits = 0
      expect(index.lineAt(at)).toBe(drawn[at]!)
      expect(index.indexOf(drawn[at]!)).toBe(at)
      expect(counter.visits).toBeLessThanOrEqual(2 * steps)
    }
    expect(index.indexOf(10)).toBeUndefined()
  })
})

describe('the merges meeting a drawn window', () => {
  test('a sheet of 5,000 merges, a window of 30 rows by 26 columns: at most 5,000 + 780 visits', () => {
    const merges = Array.from({ length: 5000 }, (_merge, i) => ({
      top: 1 + Math.floor(i / 13) * 2,
      bottom: 2 + Math.floor(i / 13) * 2,
      left: 1 + (i % 13) * 2,
      right: 2 + (i % 13) * 2,
    }))
    const rows = Array.from({ length: 30 }, (_row, i) => i + 1)
    const columns = Array.from({ length: 26 }, (_column, i) => i + 1)
    const counter = { visits: 0 }
    const window = mergeWindowOf(merges, rows, columns, counter)
    expect(counter.visits).toBeLessThanOrEqual(5000 + 780)
    expect(window.holding(2, 2)).toEqual({ top: 1, bottom: 2, left: 1, right: 2 })
    expect(window.holding(30, 26)).toEqual({ top: 29, bottom: 30, left: 25, right: 26 })
    expect(mergeWindowOf([], rows, columns).holding(1, 1)).toBeUndefined()
  })
})
