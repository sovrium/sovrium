/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { analyticsRangeEnd } from './analytics-range-service'

const NOW = new Date('2026-11-17T08:30:00.000Z')
const iso = (to: string, endOfSecond = false) =>
  analyticsRangeEnd(to, NOW, { endOfSecond }).toISOString()

describe('analyticsRangeEnd', () => {
  test('a calendar day ends at the last instant of that UTC day', () => {
    expect(iso('2026-04-15')).toBe('2026-04-15T23:59:59.999Z')
  })

  test('a calendar day is not rounded on to the next second', () => {
    expect(iso('2026-04-15', true)).toBe('2026-04-15T23:59:59.999Z')
  })

  test('the last day of a month ends that day, not in the next month', () => {
    expect(iso('2026-04-30')).toBe('2026-04-30T23:59:59.999Z')
    expect(iso('2028-02-29')).toBe('2028-02-29T23:59:59.999Z')
  })

  test('the last day of a year ends that day, not in the next year', () => {
    expect(iso('2026-12-31')).toBe('2026-12-31T23:59:59.999Z')
  })

  test('a date-time ends at that instant', () => {
    expect(iso('2026-04-15T10:00:00.250Z')).toBe('2026-04-15T10:00:00.250Z')
    expect(iso('2026-04-15T10:00:00+02:00')).toBe('2026-04-15T08:00:00.000Z')
  })

  test('a date-time can be rounded up to the end of its second', () => {
    expect(iso('2026-04-15T10:00:00Z', true)).toBe('2026-04-15T10:00:00.999Z')
    expect(iso('2026-04-15T10:00:00.250Z', true)).toBe('2026-04-15T10:00:01.999Z')
  })

  test('an unreadable value reads as today, ending at the end of the UTC day', () => {
    expect(iso('not a date')).toBe('2026-11-17T23:59:59.999Z')
    expect(iso('')).toBe('2026-11-17T23:59:59.999Z')
  })

  test('a day that does not exist reads as today, never as a rolled-over day', () => {
    expect(iso('2026-02-30')).toBe('2026-11-17T23:59:59.999Z')
    expect(iso('2026-13-01')).toBe('2026-11-17T23:59:59.999Z')
  })
})
