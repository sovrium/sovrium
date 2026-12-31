/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { dayWindowParams, isMonthGrid, openingWindow } from './calendar-read-window'

describe('openingWindow', () => {
  test('holds the six weeks of the month grid, from the Monday on or before the first', () => {
    expect(openingWindow('2026-11-16')).toEqual({ start: '2026-10-26', end: '2026-12-07' })
    expect(openingWindow('2026-12-10', 'month')).toEqual({
      start: '2026-11-30',
      end: '2027-01-11',
    })
  })

  test("holds today's week, Monday to Sunday", () => {
    expect(openingWindow('2026-12-16', 'week')).toEqual({ start: '2026-12-14', end: '2026-12-21' })
    expect(openingWindow('2026-12-14', 'week')).toEqual({ start: '2026-12-14', end: '2026-12-21' })
  })

  test('holds today alone on the day view', () => {
    expect(openingWindow('2026-12-31', 'day')).toEqual({ start: '2026-12-31', end: '2027-01-01' })
  })
})

describe('isMonthGrid', () => {
  test('is true of six weeks, false of a week or a day', () => {
    expect(isMonthGrid({ start: '2026-11-30', end: '2027-01-11' })).toBe(true)
    expect(isMonthGrid({ start: '2026-12-14', end: '2026-12-21' })).toBe(false)
    expect(isMonthGrid({ start: '2026-12-14', end: '2026-12-15' })).toBe(false)
  })
})

describe('dayWindowParams', () => {
  const window = { start: '2026-11-30', end: '2027-01-11' }

  test("names the start and end fields, the days, and each day's first events", () => {
    expect(dayWindowParams(window, 'starts_at', 'ends_at', 12)).toEqual({
      dayField: 'starts_at,ends_at',
      days: '2026-11-30/2027-01-11',
      dayLimit: '12',
    })
  })

  test('asks every event of the days without a per-day limit', () => {
    expect(dayWindowParams(window, 'starts_at', undefined, undefined)).toEqual({
      dayField: 'starts_at',
      days: '2026-11-30/2027-01-11',
    })
  })
})
