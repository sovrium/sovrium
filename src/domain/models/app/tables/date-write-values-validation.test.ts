/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  dateValueMessage,
  dayOfDateValue,
  findDateValueViolations,
  normaliseDateDayValues,
} from './date-write-values-validation'

const visited = { name: 'visited_on', type: 'date' }
const AUCKLAND = 'Pacific/Auckland'

describe('dayOfDateValue', () => {
  test('a day is kept as written, and a day the calendar does not have is refused', () => {
    expect(dayOfDateValue(visited, '2026-09-25', AUCKLAND)).toBe('2026-09-25')
    expect(dayOfDateValue(visited, ' 2026-09-25 ', 'UTC')).toBe('2026-09-25')
    expect(dayOfDateValue(visited, '2026-02-30', 'UTC')).toBe('refused')
  })

  test('an instant becomes its day in the operator timezone', () => {
    // 21:00 UTC on the 24th is 09:00 on the 25th in Auckland.
    expect(dayOfDateValue(visited, '2026-09-24T21:00:00Z', AUCKLAND)).toBe('2026-09-25')
    expect(dayOfDateValue(visited, '2026-09-24T21:00:00Z', 'UTC')).toBe('2026-09-24')
    expect(dayOfDateValue(visited, '2026-09-25T08:00:00+12:00', 'UTC')).toBe('2026-09-24')
  })

  test("the field's own zone wins over the operator timezone, and `local` falls back to it", () => {
    const paris = { ...visited, timeZone: 'Europe/Paris' }
    expect(dayOfDateValue(paris, '2026-09-24T21:00:00Z', AUCKLAND)).toBe('2026-09-24')
    const local = { ...visited, timeZone: 'local' }
    expect(dayOfDateValue(local, '2026-09-24T21:00:00Z', AUCKLAND)).toBe('2026-09-25')
  })

  test('a clock time with no zone is a time on the day it is written on', () => {
    expect(dayOfDateValue(visited, '2026-09-24 21:00', AUCKLAND)).toBe('2026-09-24')
    expect(dayOfDateValue(visited, '2026-09-24T23:59:59.5', AUCKLAND)).toBe('2026-09-24')
  })

  test('a Date is an instant', () => {
    const instant = new Date('2026-09-24T22:30:00.000Z')
    expect(dayOfDateValue(visited, instant, AUCKLAND)).toBe('2026-09-25')
    expect(dayOfDateValue(visited, new Date('not a date'), AUCKLAND)).toBe('refused')
  })

  test('a day written the way the field writes one is that day; any other text is refused', () => {
    const european = { ...visited, format: 'DD/MM/YYYY' }
    expect(dayOfDateValue(european, '25/09/2026', 'UTC')).toBe('2026-09-25')
    expect(dayOfDateValue(visited, '25/09/2026', 'UTC')).toBe('refused')
    expect(dayOfDateValue(visited, 'next Tuesday', 'UTC')).toBe('refused')
    expect(dayOfDateValue(visited, '2026-09-24 notes', 'UTC')).toBe('refused')
  })

  test('nothing to judge: no value, null, blank text', () => {
    expect(dayOfDateValue(visited, undefined, 'UTC')).toBeUndefined()
    expect(dayOfDateValue(visited, null, 'UTC')).toBeUndefined()
    expect(dayOfDateValue(visited, '  ', 'UTC')).toBeUndefined()
  })

  test('a boolean, an object or a list names no day and is refused', () => {
    expect(dayOfDateValue(visited, true, 'UTC')).toBe('refused')
    expect(dayOfDateValue(visited, false, 'UTC')).toBe('refused')
    expect(dayOfDateValue(visited, { day: '2026-09-24' }, 'UTC')).toBe('refused')
    expect(dayOfDateValue(visited, ['2026-09-24'], 'UTC')).toBe('refused')
    expect(dayOfDateValue(visited, new Date('2026-09-24T00:00:00Z'), 'UTC')).toBe('2026-09-24')
  })

  test('a number is refused: digits, seconds, milliseconds and serials look alike', () => {
    expect(dayOfDateValue(visited, 20_260_924, 'UTC')).toBe('refused')
    expect(dayOfDateValue(visited, 1_790_208_000_000, 'UTC')).toBe('refused')
    expect(dayOfDateValue(visited, 46_289, 'UTC')).toBe('refused')
  })
})

describe('dayOfDateValue: an instant at exactly midnight UTC is a day', () => {
  const NEW_YORK = 'America/New_York'

  test.each([
    '2026-09-24T00:00:00.000Z',
    '2026-09-24T00:00:00Z',
    '2026-09-24T00:00Z',
    '2026-09-24T00:00:00.000000000Z',
    '2026-09-24T00:00:00+00:00',
    '2026-09-24T00:00:00-00:00',
    '2026-09-24T00:00:00+0000',
    '2026-09-24T00:00z',
  ])('%s is the 24th west of UTC', (written) => {
    expect(dayOfDateValue(visited, written, NEW_YORK)).toBe('2026-09-24')
  })

  test('a Date holding midnight UTC is its UTC day; any other instant is converted', () => {
    expect(dayOfDateValue(visited, new Date('2026-09-24T00:00:00.000Z'), NEW_YORK)).toBe(
      '2026-09-24'
    )
    expect(dayOfDateValue(visited, new Date('2026-09-24T00:00:00.001Z'), NEW_YORK)).toBe(
      '2026-09-23'
    )
  })

  test('a time of day, a non-zero fraction or a non-zero offset is converted to the zone', () => {
    expect(dayOfDateValue(visited, '2026-09-24T02:30:00Z', NEW_YORK)).toBe('2026-09-23')
    expect(dayOfDateValue(visited, '2026-09-24T00:00:00.5Z', NEW_YORK)).toBe('2026-09-23')
    expect(dayOfDateValue(visited, '2026-09-24T00:00:01Z', NEW_YORK)).toBe('2026-09-23')
    // Midnight in New York, written with its offset: its own day there.
    expect(dayOfDateValue(visited, '2026-09-24T00:00:00-04:00', NEW_YORK)).toBe('2026-09-24')
    // Midnight at UTC-4 is 04:00 UTC: the 24th in New York, the 24th in UTC.
    expect(dayOfDateValue(visited, '2026-09-24T00:00:00-04:00', 'Pacific/Auckland')).toBe(
      '2026-09-24'
    )
  })

  test('east of UTC both readings agree', () => {
    expect(dayOfDateValue(visited, '2026-09-24T00:00:00Z', 'Pacific/Auckland')).toBe('2026-09-24')
  })
})

describe('dayOfDateValue: what a date accepts and refuses', () => {
  const us = { ...visited, dateFormat: 'US' }
  const european = { ...visited, format: 'DD/MM/YYYY' }

  test.each([
    [visited, '2026-09-24', '2026-09-24'],
    [us, '9/24/2026', '2026-09-24'],
    [us, '09/24/2026', '2026-09-24'],
    [us, '10/2/2026', '2026-10-02'],
    [european, '24/9/2026', '2026-09-24'],
    [european, '2/10/2026', '2026-10-02'],
    [visited, 'Sep 24 2026', '2026-09-24'],
    [visited, 'September 24, 2026', '2026-09-24'],
    [visited, '24 September 2026', '2026-09-24'],
    [european, '2 Oct 2026', '2026-10-02'],
    [us, 'sep 24,2026', '2026-09-24'],
    [visited, '20260924', '2026-09-24'],
  ])('%o reads %s as %s', (field, written, day) => {
    expect(dayOfDateValue(field, written, 'UTC')).toBe(day)
  })

  test.each([
    [visited, '03/04/2026'],
    [visited, '9/24/2026'],
    [us, '24/9/2026'],
    [visited, 'today'],
    [visited, 'tomorrow'],
    [visited, 'epoch'],
    [visited, '2026/09/24'],
    [visited, '24.09.2026'],
    [visited, '24 septembre 2026'],
    [visited, 'Sept 24 2026'],
    [visited, 'Feb 30 2026'],
    [visited, '20260230'],
    [visited, '202609241'],
    [visited, '2026-09-24T99:99'],
    [visited, '2026-09-24 25:61'],
    [visited, '2026-09-24T10:00:60'],
    [visited, '2026-09-24T24:00'],
    [visited, '2026-09-24T24:00Z'],
    [visited, '0000-01-01'],
    [visited, '00000101'],
    [visited, 'Jan 1 0000'],
  ])('%o refuses %s', (field, written) => {
    expect(dayOfDateValue(field, written, 'UTC')).toBe('refused')
  })

  test('24:00 names no single day: refused in every zone, never the next day in one', () => {
    expect(dayOfDateValue(visited, '2026-09-24T24:00:00.000Z', 'America/New_York')).toBe('refused')
    expect(dayOfDateValue(visited, '2026-09-24T24:00:00.000Z', 'UTC')).toBe('refused')
  })

  test('a year below 100 is read as written in every form', () => {
    expect(dayOfDateValue(visited, '0026-01-01', 'UTC')).toBe('0026-01-01')
    expect(dayOfDateValue(visited, 'Jan 1 0026', 'UTC')).toBe('0026-01-01')
    expect(dayOfDateValue(visited, '00260101', 'UTC')).toBe('0026-01-01')
  })

  test('an instant whose day leaves 0001 to 9999 is refused, never read as another century', () => {
    // 00:30 at +02:00 on the first day of the year 1 is a moment of the year zero.
    expect(dayOfDateValue(visited, '0001-01-01 00:30+02:00', 'UTC')).toBe('refused')
    expect(dayOfDateValue(visited, '0001-01-01T00:30:00+02:00', 'UTC')).toBe('refused')
    expect(dayOfDateValue(visited, '0001-01-01T01:00:00+00:30', 'UTC')).toBe('0001-01-01')
    // The last hour of 9999 in UTC is already the year 10000 in Tokyo.
    expect(dayOfDateValue(visited, '9999-12-31T23:00:00+00:00', 'Asia/Tokyo')).toBe('refused')
    expect(dayOfDateValue(visited, '9999-12-31T23:00:00+00:00', 'UTC')).toBe('9999-12-31')
  })

  test('text longer than any day is refused before it is read', () => {
    expect(dayOfDateValue(visited, `${'1'.repeat(50_000)}x`, 'UTC')).toBe('refused')
    expect(dayOfDateValue(visited, `Sep${' '.repeat(60)}24 2026`, 'UTC')).toBe('refused')
    expect(dayOfDateValue(visited, `${'a '.repeat(30)}2026`, 'UTC')).toBe('refused')
  })
})

describe('normaliseDateDayValues and findDateValueViolations', () => {
  const fields = [
    { name: 'note', type: 'single-line-text' },
    visited,
    { name: 'starts_at', type: 'datetime' },
  ]

  test('only a supplied date is rewritten, as its day; other columns are untouched', () => {
    const values = { note: '2026-09-24T21:00:00Z', visited_on: '2026-09-24T21:00:00Z' }
    expect(normaliseDateDayValues(fields, values, AUCKLAND)).toEqual({
      note: '2026-09-24T21:00:00Z',
      visited_on: '2026-09-25',
    })
    const unchanged = { visited_on: '2026-09-25', starts_at: '2026-09-24T21:00:00Z' }
    expect(normaliseDateDayValues(fields, unchanged, AUCKLAND)).toBe(unchanged)
  })

  test('a refused value is left as written and named', () => {
    const values = { visited_on: 'next Tuesday' }
    expect(normaliseDateDayValues(fields, values, 'UTC')).toBe(values)
    expect(findDateValueViolations(fields, values, 'UTC')).toEqual([
      { field: 'visited_on', message: dateValueMessage('visited_on') },
    ])
    expect(dateValueMessage('visited_on')).toContain("'visited_on'")
    expect(findDateValueViolations(fields, { visited_on: '2026-09-25' }, 'UTC')).toEqual([])
  })
})
