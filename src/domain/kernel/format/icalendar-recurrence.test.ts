/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { expandRecurrence, weekdayOf } from './icalendar-recurrence'
import { dayNumberOf, parseRecurrenceRule, type RecurrenceRule } from './icalendar-rrule'

const day = (iso: string): number => {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number]
  return dayNumberOf(y, m, d)
}

const dateOf = (n: number): string => new Date(n * 86_400_000).toISOString().slice(0, 10)

const expand = (
  rule: RecurrenceRule,
  days: { readonly start: string; readonly from: string; readonly to: string },
  budget = 200_000
) =>
  expandRecurrence({
    rule,
    startDay: day(days.start),
    timeOfDayMs: 9 * 3_600_000,
    fromDay: day(days.from),
    toDay: day(days.to),
    toEpoch: (wallMs) => wallMs,
    budget,
  })

const datesOf = (rule: string, start: string, from: string, to: string): readonly string[] => {
  const parsed = parseRecurrenceRule(rule)
  if (parsed === undefined) throw new Error(`unread: ${rule}`)
  const result = expand(parsed, { start, from, to })
  if (!result.ok) throw new Error('over budget')
  return result.days.map(dateOf)
}

describe('expandRecurrence', () => {
  test('weekdays count from Sunday', () => {
    expect(weekdayOf(day('2026-10-16'))).toBe(5)
    expect(weekdayOf(day('1969-12-28'))).toBe(0)
  })

  test('a weekly rule with an interval and a week start', () => {
    expect(
      datesOf(
        'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH;WKST=MO',
        '2026-10-20',
        '2026-10-01',
        '2026-11-20'
      )
    ).toEqual(['2026-10-20', '2026-10-22', '2026-11-03', '2026-11-05', '2026-11-17', '2026-11-19'])
  })

  test('COUNT counts from the first occurrence even before the window', () => {
    expect(datesOf('FREQ=DAILY;COUNT=5', '2026-10-01', '2026-10-04', '2026-12-31')).toEqual([
      '2026-10-04',
      '2026-10-05',
    ])
  })

  test('UNTIL is inclusive', () => {
    expect(datesOf('FREQ=DAILY;UNTIL=20261003', '2026-10-01', '2026-10-01', '2026-12-31')).toEqual([
      '2026-10-01',
      '2026-10-02',
      '2026-10-03',
    ])
  })

  test('a rule without COUNT starts at the window by arithmetic, not from its first date', () => {
    const rule = parseRecurrenceRule('FREQ=DAILY')!
    const result = expand(rule, { start: '1900-01-01', from: '2026-10-20', to: '2026-10-22' })
    expect(result).toEqual({
      ok: true,
      days: [day('2026-10-20'), day('2026-10-21'), day('2026-10-22')],
      steps: expect.any(Number),
    })
    expect(result.steps).toBeLessThan(200)
  })

  test('the last Friday of each month, and the second Tuesday', () => {
    expect(datesOf('FREQ=MONTHLY;BYDAY=-1FR', '2026-10-30', '2026-10-01', '2027-01-31')).toEqual([
      '2026-10-30',
      '2026-11-27',
      '2026-12-25',
      '2027-01-29',
    ])
    expect(
      datesOf('FREQ=MONTHLY;BYDAY=2TU;COUNT=2', '2026-10-13', '2026-10-01', '2027-01-31')
    ).toEqual(['2026-10-13', '2026-11-10'])
  })

  test('a day of the month some months lack is skipped, and one counted from the end is read', () => {
    expect(datesOf('FREQ=MONTHLY;BYMONTHDAY=31', '2026-10-31', '2026-10-01', '2027-01-31')).toEqual(
      ['2026-10-31', '2026-12-31', '2027-01-31']
    )
    expect(datesOf('FREQ=MONTHLY;BYMONTHDAY=-1', '2026-10-31', '2026-10-01', '2027-01-31')).toEqual(
      ['2026-10-31', '2026-11-30', '2026-12-31', '2027-01-31']
    )
  })

  test('a yearly rule by month and by date, and Thanksgiving', () => {
    expect(datesOf('FREQ=YEARLY', '2024-11-12', '2026-01-01', '2028-12-31')).toEqual([
      '2026-11-12',
      '2027-11-12',
      '2028-11-12',
    ])
    expect(
      datesOf('FREQ=YEARLY;BYMONTH=11;BYDAY=4TH', '2026-11-26', '2026-01-01', '2027-12-31')
    ).toEqual(['2026-11-26', '2027-11-25'])
  })

  test('a daily rule kept to some months and weekdays', () => {
    expect(
      datesOf('FREQ=DAILY;BYMONTH=11;BYDAY=SA,SU', '2026-10-30', '2026-10-30', '2026-11-09')
    ).toEqual(['2026-10-30', '2026-11-01', '2026-11-07', '2026-11-08'])
  })

  test('past its budget of steps the expansion fails, as a value', () => {
    const rule = parseRecurrenceRule('FREQ=DAILY;COUNT=1000')!
    expect(
      expand(rule, { start: '2020-01-01', from: '2026-01-01', to: '2026-12-31' }, 500)
    ).toEqual({
      ok: false,
      steps: expect.any(Number),
    })
  })

  test('an UNTIL instant is compared in the series’ zone', () => {
    const rule = parseRecurrenceRule('FREQ=DAILY;UNTIL=20261102T080000Z')!
    // A series at 09:00 in a zone one hour ahead of UTC: 08:00Z is its 09:00.
    const result = expandRecurrence({
      rule,
      startDay: day('2026-11-01'),
      timeOfDayMs: 9 * 3_600_000,
      fromDay: day('2026-11-01'),
      toDay: day('2026-11-10'),
      toEpoch: (wallMs) => wallMs - 3_600_000,
      budget: 1000,
    })
    expect(result.ok && result.days.map(dateOf)).toEqual(['2026-11-01', '2026-11-02'])
  })
})

describe('expandRecurrence: BYSETPOS', () => {
  test('the last weekday of each month, as Outlook writes it', () => {
    expect(
      datesOf(
        'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1',
        '2026-10-30',
        '2026-10-01',
        '2027-02-28'
      )
    ).toEqual(['2026-10-30', '2026-11-30', '2026-12-31', '2027-01-29', '2027-02-26'])
  })

  test('the first and the second-to-last Sunday of March, each year', () => {
    expect(
      datesOf(
        'FREQ=YEARLY;BYMONTH=3;BYDAY=SU;BYSETPOS=1,-2',
        '2027-03-07',
        '2027-01-01',
        '2028-12-31'
      )
    ).toEqual(['2027-03-07', '2027-03-21', '2028-03-05', '2028-03-19'])
  })
})
