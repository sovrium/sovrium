/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { dayMoreCount, moreCount, nextDayOffset, unreadByDay } from './calendar-unread-days'

/** Event 99, read on the 13th's page and placed by the calendar on the 14th too. */
const placedOnFourteenth = (day: string) => (day === '2026-03-14' ? ['99'] : [])

describe('unreadByDay', () => {
  test("a packed day's rest is its count less the records read for it", () => {
    const period = [{ day: '2026-03-13', count: 20, ids: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] }]
    const unread = unreadByDay([period]).get('2026-03-13') ?? 0
    // FullCalendar draws 8 of the 12 it holds and hides 4: 8 drawn + 12 more = the day's 20.
    expect(unread).toBe(8)
    expect(8 + moreCount(4, unread)).toBe(20)
  })

  test('an event kept on another day is named on each day it covers, so it is never counted twice', () => {
    // Event 99 spans both days: kept among the 13th's first, it is held, and named on the 14th too.
    const period = [
      { day: '2026-03-13', count: 3, ids: [99, 1, 2] },
      { day: '2026-03-14', count: 5, ids: [99, 3] },
    ]
    const unread = unreadByDay([period])
    expect(unread.get('2026-03-13')).toBe(0)
    // On the 14th FullCalendar holds 99 and 3 (drawn or hidden); the 3 others are the rest.
    expect(unread.get('2026-03-14')).toBe(3)
  })

  test("an opened day's answer adds its records to the period's: nothing of the day is left unread", () => {
    const period = [{ day: '2026-03-13', count: 5, ids: [1, 2] }]
    const opened = [
      { day: '2026-03-13', count: 5, ids: [1, 2, 3, 4, 5] },
      { day: '2026-03-14', count: 1, ids: [] },
    ]
    const unread = unreadByDay([period, opened])
    expect(unread.get('2026-03-13')).toBe(0)
    expect(unread.get('2026-03-14')).toBe(1)
  })

  test('the same record named as a number and as a string is one record', () => {
    expect(
      unreadByDay([[{ day: 'd', count: 2, ids: [7] }], [{ day: 'd', count: 2, ids: ['7'] }]]).get(
        'd'
      )
    ).toBe(1)
  })

  test('the rest is never negative, and a day without an answer has none', () => {
    const unread = unreadByDay([[{ day: 'd', count: 1, ids: [1, 2] }], undefined])
    expect(unread.get('d')).toBe(0)
    expect(unread.get('other')).toBeUndefined()
  })

  test("a record an opened day's page carries is held on every other day the calendar places it on", () => {
    // Event 99 spans the 13th and the 14th, beyond the period's first records on both.
    const period = [
      { day: '2026-03-13', count: 3, ids: [1, 2] },
      { day: '2026-03-14', count: 3, ids: [3, 4] },
    ]
    // The 13th's page counts and names the 13th alone: the 14th learns nothing of 99 from it.
    const opened = [{ day: '2026-03-13', count: 3, ids: [99] }]
    expect(unreadByDay([period, opened]).get('2026-03-14')).toBe(1)
    // Placed on the 14th by the calendar, 99 is held there: nothing of the 14th is left unread.
    const unread = unreadByDay([period, opened], placedOnFourteenth)
    expect(unread.get('2026-03-14')).toBe(0)
    expect(unread.get('2026-03-13')).toBe(0)
  })
})

describe('the +N more of a week or a day view', () => {
  test('a day holding more than one answer carries counts the events not drawn under its date', () => {
    // 130 night shifts, 100 held and drawn in their slots: the day's own "+30 more".
    const unread =
      unreadByDay([
        [{ day: '2026-12-16', count: 130, ids: Array.from({ length: 100 }, (_, i) => i + 1) }],
      ]).get('2026-12-16') ?? 0
    expect(dayMoreCount(unread, 'timeGridWeek')).toBe(30)
    expect(100 + dayMoreCount(unread, 'timeGridDay')).toBe(130)
  })

  test("the all-day row's link counts only what it hides there, never the day's rest twice", () => {
    expect(moreCount(2, 30, 'timeGridWeek')).toBe(2)
    expect(moreCount(2, 30, 'dayGridMonth')).toBe(32)
    expect(moreCount(2, 30)).toBe(32)
  })

  test('a month cell shows no day-level link: its own link counts the rest', () => {
    expect(dayMoreCount(30, 'dayGridMonth')).toBe(0)
    expect(dayMoreCount(0, 'timeGridWeek')).toBe(0)
  })
})

describe('nextDayOffset', () => {
  const counted = [{ day: '2026-12-16', count: 130, ids: [] }]

  test("an opened day's pages follow one another until its count is read", () => {
    expect(nextDayOffset(counted, '2026-12-16', 0, 100)).toBe(100)
    expect(nextDayOffset(counted, '2026-12-16', 100, 30)).toBeUndefined()
    expect(nextDayOffset(counted, '2026-12-16', 12, 100)).toBe(112)
  })

  test('an empty page, or a day the answer does not count, ends the reading', () => {
    expect(nextDayOffset(counted, '2026-12-16', 100, 0)).toBeUndefined()
    expect(nextDayOffset(counted, '2026-12-17', 0, 5)).toBeUndefined()
    expect(nextDayOffset(undefined, '2026-12-16', 0, 5)).toBeUndefined()
  })
})
