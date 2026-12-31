/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { zonedDayOf, zonedDayStart } from './timeline-zone'

const DAY = 86_400_000
const dayNumber = (date: string): number => Date.parse(date) / DAY

describe('zonedDayOf', () => {
  test('reads the calendar day of an instant in the zone', () => {
    const late = Date.parse('2026-03-01T23:30:00Z')
    expect(zonedDayOf('Europe/Paris')(late)).toBe(dayNumber('2026-03-02'))
    expect(zonedDayOf('UTC')(late)).toBe(dayNumber('2026-03-01'))
    expect(zonedDayOf('America/New_York')(late)).toBe(dayNumber('2026-03-01'))
  })

  test('reads across a change of offset', () => {
    // Paris moves to summer time at 01:00 UTC that Sunday.
    expect(zonedDayOf('Europe/Paris')(Date.parse('2026-03-29T21:59:00Z'))).toBe(
      dayNumber('2026-03-29')
    )
    expect(zonedDayOf('Europe/Paris')(Date.parse('2026-03-29T22:00:00Z'))).toBe(
      dayNumber('2026-03-30')
    )
  })
})

describe('zonedDayStart', () => {
  test('is the midnight of the day in the zone, before and after a change of offset', () => {
    const start = zonedDayStart('Europe/Paris')
    expect(start(dayNumber('2026-03-29'))).toBe(Date.parse('2026-03-28T23:00:00Z'))
    expect(start(dayNumber('2026-03-30'))).toBe(Date.parse('2026-03-29T22:00:00Z'))
    expect(start(dayNumber('2026-10-25'))).toBe(Date.parse('2026-10-24T22:00:00Z'))
    expect(start(dayNumber('2026-10-26'))).toBe(Date.parse('2026-10-25T23:00:00Z'))
  })

  test('is UTC midnight in UTC', () => {
    expect(zonedDayStart('UTC')(dayNumber('2026-03-01'))).toBe(Date.parse('2026-03-01T00:00:00Z'))
  })
})
