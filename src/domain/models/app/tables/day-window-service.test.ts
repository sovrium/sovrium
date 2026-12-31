/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  MAX_RECORDS_PER_DAY,
  boundedPerDay,
  dayOffsetOf,
  dayWindowPage,
} from './day-window-service'

describe('dayWindowPage', () => {
  test("a period's answer is one page as wide as a day's most, its offset unread", () => {
    expect(dayWindowPage({ perDay: 5, offset: 40 }, 150)).toEqual({
      page: 1,
      limit: 5,
      offset: 0,
      total: 150,
      totalPages: 1,
      hasNextPage: false,
      hasPreviousPage: false,
    })
    expect(dayWindowPage({}, 150).limit).toBe(MAX_RECORDS_PER_DAY)
  })

  test("a day's answer is a page of that day's list", () => {
    expect(dayWindowPage({ day: '2026-12-16', limit: 50, offset: 50 }, 130)).toEqual({
      page: 2,
      limit: 50,
      offset: 50,
      total: 130,
      totalPages: 3,
      hasNextPage: true,
      hasPreviousPage: true,
    })
    const last = dayWindowPage({ day: '2026-12-16', limit: 50, offset: 100 }, 130)
    expect([last.page, last.hasNextPage]).toEqual([3, false])
    expect(dayWindowPage({ day: '2026-12-16' }, 130).limit).toBe(MAX_RECORDS_PER_DAY)
  })

  test('an offset is a whole number, never below zero', () => {
    expect(dayOffsetOf(undefined)).toBe(0)
    expect(dayOffsetOf(-3)).toBe(0)
    expect(dayOffsetOf(7.9)).toBe(7)
  })
})

describe('boundedPerDay', () => {
  test('the ceiling when nothing is asked', () => {
    expect(MAX_RECORDS_PER_DAY).toBe(100)
    expect(boundedPerDay(undefined)).toBe(MAX_RECORDS_PER_DAY)
  })

  test('what is asked, up to the ceiling and never past it', () => {
    expect(boundedPerDay(1)).toBe(1)
    expect(boundedPerDay(42)).toBe(42)
    expect(boundedPerDay(MAX_RECORDS_PER_DAY)).toBe(MAX_RECORDS_PER_DAY)
    expect(boundedPerDay(MAX_RECORDS_PER_DAY + 1)).toBe(MAX_RECORDS_PER_DAY)
  })
})
