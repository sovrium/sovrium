/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { dayNumberOf, parseRecurrenceRule } from './icalendar-rrule'

const day = (iso: string): number => {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number]
  return dayNumberOf(y, m, d)
}

describe('parseRecurrenceRule', () => {
  test('reads the parts the expander reads', () => {
    expect(parseRecurrenceRule('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR;WKST=SU;COUNT=4')).toEqual({
      freq: 'WEEKLY',
      interval: 2,
      count: 4,
      until: undefined,
      byDay: [
        { weekday: 1, ordinal: undefined },
        { weekday: 5, ordinal: undefined },
      ],
      byMonthDay: [],
      byMonth: [],
      bySetPos: [],
      weekStart: 0,
    })
  })

  test('an hourly rule, a part not read and a malformed part are not read', () => {
    for (const rule of [
      'FREQ=HOURLY',
      'FREQ=MINUTELY',
      'FREQ=WEEKLY;BYSETPOS=-1;BYDAY=MO',
      'FREQ=YEARLY;BYWEEKNO=20',
      'FREQ=DAILY;BYHOUR=9',
      'FREQ=DAILY;INTERVAL=0',
      'FREQ=MONTHLY;BYDAY=6MO',
      'FREQ=MONTHLY;BYMONTHDAY=32',
      'BYDAY=MO',
    ]) {
      expect(parseRecurrenceRule(rule), rule).toBeUndefined()
    }
  })

  test('UNTIL as a date, a UTC date-time and a floating date-time', () => {
    expect(parseRecurrenceRule('FREQ=DAILY;UNTIL=20261103')?.until).toEqual({
      kind: 'day',
      day: day('2026-11-03'),
    })
    expect(parseRecurrenceRule('FREQ=DAILY;UNTIL=20261103T120000Z')?.until).toEqual({
      kind: 'instant',
      epochMs: Date.parse('2026-11-03T12:00:00Z'),
    })
    expect(parseRecurrenceRule('FREQ=DAILY;UNTIL=20261103T120000')?.until?.kind).toBe('wall')
  })
})

describe('parseRecurrenceRule: lists written to cost', () => {
  test('a weekday repeated 500 times reads as that weekday', () => {
    const rule = parseRecurrenceRule(
      `FREQ=WEEKLY;BYDAY=${Array.from({ length: 500 }, () => 'MO').join(',')}`
    )
    expect(rule?.byDay).toEqual([{ weekday: 1, ordinal: undefined }])
  })

  test('78 distinct weekday entries are not read', () => {
    const days = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
    const entries = [
      ...days,
      ...[1, 2, 3, 4, 5, -1, -2, -3, -4, -5].flatMap((n) => days.map((d) => `${String(n)}${d}`)),
      '+1MO',
    ]
    expect(new Set(entries).size).toBe(78)
    expect(parseRecurrenceRule(`FREQ=MONTHLY;BYDAY=${entries.join(',')}`)).toBeUndefined()
    expect(
      parseRecurrenceRule(`FREQ=MONTHLY;BYDAY=${entries.slice(0, 77).join(',')}`)?.byDay
    ).toHaveLength(77)
  })

  test('days of the month and months are deduplicated, and too many distinct ones are not read', () => {
    expect(parseRecurrenceRule('FREQ=MONTHLY;BYMONTHDAY=1,1,1,15')?.byMonthDay).toEqual([1, 15])
    expect(parseRecurrenceRule('FREQ=YEARLY;BYMONTH=1,1,2')?.byMonth).toEqual([1, 2])
    const days = [
      ...Array.from({ length: 31 }, (_, i) => String(i + 1)),
      ...Array.from({ length: 31 }, (_, i) => String(-i - 1)),
    ]
    expect(
      parseRecurrenceRule(`FREQ=MONTHLY;BYMONTHDAY=${days.join(',')}`)?.byMonthDay
    ).toHaveLength(62)
    expect(
      parseRecurrenceRule(`FREQ=MONTHLY;BYMONTHDAY=${[...days, '01'].join(',')}`)
    ).toBeUndefined()
  })
})

describe('parseRecurrenceRule: BYSETPOS', () => {
  test('a position within a month or a year is read', () => {
    expect(parseRecurrenceRule('FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1')?.bySetPos).toEqual([
      -1,
    ])
    expect(parseRecurrenceRule('FREQ=YEARLY;BYMONTH=3;BYDAY=SU;BYSETPOS=1,1,-1')?.bySetPos).toEqual(
      [1, -1]
    )
  })

  test('a position past 366 is not read', () => {
    expect(parseRecurrenceRule('FREQ=MONTHLY;BYDAY=MO;BYSETPOS=367')).toBeUndefined()
  })
})
