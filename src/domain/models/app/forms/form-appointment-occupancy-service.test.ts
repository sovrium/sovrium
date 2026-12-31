/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { placesHeld } from './form-appointment-occupancy-service'

const MINUTE = 60_000

/** What the rows overlapping each span number, counted one span at a time. */
const naive = (
  spans: ReadonlyArray<{ readonly from: number; readonly to: number }>,
  rows: ReadonlyArray<{ readonly start: number; readonly end: number }>
) => spans.map((span) => rows.filter((row) => row.start < span.to && row.end > span.from).length)

/** Spans of `length` minutes every `step` minutes, from 0. */
const spansOf = (count: number, length: number, step: number) =>
  Array.from({ length: count }, (_, index) => ({
    from: index * step * MINUTE,
    to: (index * step + length) * MINUTE,
  }))

describe('placesHeld', () => {
  test('counts the rows overlapping each span, an off-grid and a long row included', () => {
    const spans = spansOf(8, 45, 45)
    const rows = [
      { start: 15 * MINUTE, end: 45 * MINUTE },
      { start: 50 * MINUTE, end: 200 * MINUTE },
      { start: 90 * MINUTE, end: 135 * MINUTE },
      { start: 400 * MINUTE, end: 410 * MINUTE },
    ]
    expect(placesHeld(spans, rows)).toEqual(naive(spans, rows))
    expect(placesHeld(spans, rows)).toEqual([1, 1, 2, 1, 1, 0, 0, 0])
  })

  test('answers as the one-span-at-a-time count over the slot fixtures', () => {
    const fixtures = [
      { spans: spansOf(8, 45, 45), rows: [{ start: 0, end: 30 * MINUTE }] },
      { spans: spansOf(8, 30, 30), rows: [] },
      {
        spans: spansOf(4, 45, 45),
        rows: [
          { start: 0, end: 30 * MINUTE },
          { start: 0, end: 30 * MINUTE },
        ],
      },
    ]
    for (const { spans, rows } of fixtures)
      expect(placesHeld(spans, rows)).toEqual(naive(spans, rows))
  })

  test('visits each row at most twice and each span once: 8,928 spans against 100,000 rows', () => {
    const spans = spansOf(8928, 5, 5)
    const rows = Array.from({ length: 100_000 }, (_, index) => ({
      start: (index % 44_640) * MINUTE,
      end: ((index % 44_640) + 5) * MINUTE,
    }))
    let visits = 0
    placesHeld(spans, rows, () => {
      visits += 1
    })
    expect(visits).toBeLessThanOrEqual(208_928)
  })
})
