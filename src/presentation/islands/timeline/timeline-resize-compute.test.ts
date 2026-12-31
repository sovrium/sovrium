/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resizedValue, snappedDays } from './timeline-resize-compute'

describe('snappedDays', () => {
  test('rounds a drag to the nearest whole day', () => {
    expect(snappedDays(34, 10)).toBe(3)
    expect(snappedDays(36, 10)).toBe(4)
    expect(snappedDays(-26, 10)).toBe(-3)
    expect(snappedDays(-2, 10)).toBe(0)
  })

  test('an axis with no width moves nothing', () => {
    expect(snappedDays(50, 0)).toBe(0)
  })
})

describe('resizedValue', () => {
  const plan = { start: '2026-04-01', end: '2026-04-10' }

  test('moves a calendar day by whole days and keeps it a calendar day', () => {
    expect(resizedValue({ ...plan, edge: 'end', days: 3 })).toBe('2026-04-13')
    expect(resizedValue({ ...plan, edge: 'start', days: -2 })).toBe('2026-03-30')
  })

  test('a datetime keeps its time of day', () => {
    const timed = { start: '2026-04-01T09:30:00.000Z', end: '2026-04-02T17:00:00.000Z' }
    expect(resizedValue({ ...timed, edge: 'end', days: 1 })).toBe('2026-04-03T17:00:00.000Z')
  })

  test('an end never crosses its start, nor a start its end', () => {
    expect(resizedValue({ ...plan, edge: 'end', days: -20 })).toBe('2026-04-01')
    expect(resizedValue({ ...plan, edge: 'start', days: 20 })).toBe('2026-04-10')
  })

  test('nothing to save when the date would not change or cannot be read', () => {
    expect(resizedValue({ ...plan, edge: 'end', days: 0 })).toBeUndefined()
    expect(resizedValue({ start: '2026-04-10', end: '2026-04-10', edge: 'end', days: -1 })).toBe(
      undefined
    )
    expect(resizedValue({ start: undefined, end: '2026-04-10', edge: 'end', days: 1 })).toBe(
      undefined
    )
  })
})
