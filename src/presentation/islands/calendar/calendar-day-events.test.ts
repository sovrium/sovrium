/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { answerOrder, coversDay, eventsOnDay } from './calendar-day-events'

describe('coversDay', () => {
  test('an event covers its start day, timed or a whole day', () => {
    expect(coversDay({ id: '1', start: '2026-12-16T09:00:00' }, '2026-12-16')).toBe(true)
    expect(coversDay({ id: '1', start: '2026-12-16' }, '2026-12-16')).toBe(true)
    expect(coversDay({ id: '1', start: '2026-12-16T09:00:00' }, '2026-12-17')).toBe(false)
  })

  test('a span covers each day up to its end, excluded: an end at midnight adds no day', () => {
    const night = { id: '1', start: '2026-12-15T22:00:00', end: '2026-12-16T00:30:00' }
    expect(coversDay(night, '2026-12-16')).toBe(true)
    const toMidnight = { id: '2', start: '2026-12-15T22:00:00', end: '2026-12-16T00:00:00' }
    expect(coversDay(toMidnight, '2026-12-16')).toBe(false)
    const days = { id: '3', start: '2026-12-14', end: '2026-12-17' }
    expect(
      ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17'].map((d) => coversDay(days, d))
    ).toEqual([true, true, true, false])
  })

  test('an event ending before the day starts, or starting after it, does not cover it', () => {
    expect(
      coversDay({ id: '1', start: '2026-12-14T09:00:00', end: '2026-12-14T10:00:00' }, '2026-12-15')
    ).toBe(false)
    expect(
      coversDay({ id: '1', start: '2026-12-16T09:00:00', end: '2026-12-18T10:00:00' }, '2026-12-15')
    ).toBe(false)
  })
})

describe('eventsOnDay and answerOrder', () => {
  const events = [
    { id: '7', start: '2026-12-15T09:00:00', end: '2026-12-16T10:00:00' },
    { id: '2', start: '2026-12-16T09:00:00' },
    { id: '9', start: '2026-12-16T09:00:00' },
    { id: '1', start: '2026-12-17T09:00:00' },
  ]

  test("a day's events keep the order the server answered them in, the spanning one included", () => {
    expect(eventsOnDay(events, '2026-12-16').map((event) => event.id)).toEqual(['7', '2', '9'])
  })

  test('the start orders first, then the longer, then the answer, never the id or title', () => {
    const order = answerOrder(events)
    expect(order({ id: '1', start: 1 }, { id: '7', start: 2 })).toBeLessThan(0)
    expect(
      order({ id: '7', start: 1, duration: 60 }, { id: 'pending-1', start: 1, duration: 30 })
    ).toBeLessThan(0)
    expect(
      order({ id: '9', start: 1, duration: 30 }, { id: '2', start: 1, duration: 30 })
    ).toBeGreaterThan(0)
    expect(
      order({ id: '2', start: 1, duration: 30 }, { id: '9', start: 1, duration: 30 })
    ).toBeLessThan(0)
  })

  test('an event with no end comes after a shorter one with an end, as the server orders it', () => {
    const day = [
      { id: 'short', start: '2026-12-16T09:00:00', end: '2026-12-16T09:30:00' },
      { id: 'instant', start: '2026-12-16T09:00:00', end: '2026-12-16T09:00:00' },
      { id: 'open', start: '2026-12-16T09:00:00' },
    ]
    const order = answerOrder(day)
    // FullCalendar gives the event with no end its default hour.
    const open = { id: 'open', start: 1, duration: 3_600_000 }
    expect(order(open, { id: 'short', start: 1, duration: 1_800_000 })).toBeGreaterThan(0)
    expect(order(open, { id: 'instant', start: 1, duration: 0 })).toBeGreaterThan(0)
    expect(order({ id: 'short', start: 1, duration: 1_800_000 }, open)).toBeLessThan(0)
    // Two events with an end: the longer first.
    expect(
      order(
        { id: 'short', start: 1, duration: 1_800_000 },
        { id: 'instant', start: 1, duration: 0 }
      )
    ).toBeLessThan(0)
    // An earlier start still comes first, end or not.
    expect(
      order({ ...open, start: 0 }, { id: 'short', start: 1, duration: 1_800_000 })
    ).toBeLessThan(0)
  })

  test('an event the server did not answer comes after the answered ones at a tie', () => {
    const order = answerOrder(events)
    expect(order({ id: 'pending-1', start: 1 }, { id: '1', start: 1 })).toBeGreaterThan(0)
    expect(order({ id: '7', start: 1 }, { id: '7', start: 1 })).toBe(0)
  })
})
