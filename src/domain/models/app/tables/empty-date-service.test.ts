/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isEmptyDateValue,
  normalizeDateValues,
  normalizeDateValuesIn,
  toClockTime,
  toUtcInstant,
} from './empty-date-service'

const fields = [
  { name: 'returns_on', type: 'date' },
  { name: 'starts_at', type: 'datetime' },
  { name: 'opens', type: 'time' },
  { name: 'note', type: 'single-line-text' },
]

describe('isEmptyDateValue', () => {
  test('only an empty or blank string on a date-like type is an empty date', () => {
    expect(isEmptyDateValue('date', '')).toBe(true)
    expect(isEmptyDateValue('datetime', '')).toBe(true)
    expect(isEmptyDateValue('time', '')).toBe(true)
    expect(isEmptyDateValue('date', '  ')).toBe(true)
    expect(isEmptyDateValue('datetime', '\t')).toBe(true)
    expect(isEmptyDateValue('single-line-text', '  ')).toBe(false)
    expect(isEmptyDateValue('single-line-text', '')).toBe(false)
    expect(isEmptyDateValue('date', '2026-10-12')).toBe(false)
    expect(isEmptyDateValue('date', undefined)).toBe(false)
  })
})

describe('normalizeDateValues', () => {
  test('an empty date, datetime or time becomes null', () => {
    expect(normalizeDateValues({ returns_on: '', starts_at: '', opens: '' }, fields)).toEqual({
      returns_on: null,
      starts_at: null,
      opens: null,
    })
  })

  test('free text keeps its empty string and dates keep their values', () => {
    const input = { note: '', returns_on: '2026-10-23' }
    expect(normalizeDateValues(input, fields)).toBe(input)
  })

  test('an unknown table leaves the fields untouched', () => {
    const input = { returns_on: '' }
    expect(normalizeDateValues(input, undefined)).toBe(input)
  })
})

describe('normalizeDateValuesIn', () => {
  test('reads the fields of the named table', () => {
    const tables = [{ name: 'loans', fields }]
    expect(normalizeDateValuesIn(tables, 'loans', { returns_on: ' ', note: '' })).toEqual({
      returns_on: null,
      note: '',
    })
  })

  test('an unknown table or no table list leaves the fields untouched', () => {
    const input = { returns_on: '' }
    expect(normalizeDateValuesIn([{ name: 'loans', fields }], 'other', input)).toBe(input)
    expect(normalizeDateValuesIn(undefined, 'loans', input)).toBe(input)
  })
})

describe('toUtcInstant', () => {
  test('an offset is read at that offset and written as the UTC instant', () => {
    expect(toUtcInstant('2026-09-30T16:00:00+02:00')).toBe('2026-09-30T14:00:00.000Z')
    expect(toUtcInstant('2026-09-30T23:30:00-02:00')).toBe('2026-10-01T01:30:00.000Z')
    expect(toUtcInstant('2026-09-30T16:00:00+0200')).toBe('2026-09-30T14:00:00.000Z')
  })

  test('a value with no zone is taken as UTC', () => {
    expect(toUtcInstant('2026-09-30 09:00:00')).toBe('2026-09-30T09:00:00.000Z')
    expect(toUtcInstant('2026-09-30T09:00')).toBe('2026-09-30T09:00:00.000Z')
    expect(toUtcInstant('2026-09-30')).toBe('2026-09-30T00:00:00.000Z')
  })

  test('a UTC instant is kept, and anything that is not a date-time is returned as it is', () => {
    expect(toUtcInstant('2026-10-01T00:30:00.000Z')).toBe('2026-10-01T00:30:00.000Z')
    expect(toUtcInstant('next tuesday')).toBe('next tuesday')
    expect(toUtcInstant('2026-13-45T00:00:00Z')).toBe('2026-13-45T00:00:00Z')
  })
})

describe('toClockTime', () => {
  test('a time typed by hand reads HH:MM:SS', () => {
    expect(toClockTime('8:05')).toBe('08:05:00')
    expect(toClockTime('09:30')).toBe('09:30:00')
    expect(toClockTime('17:45:15')).toBe('17:45:15')
    expect(toClockTime('17:45:15.25')).toBe('17:45:15.25')
  })

  test('24:00 is the end of the day, and a fraction is cut to the millisecond', () => {
    expect(toClockTime('24:00')).toBe('24:00:00')
    expect(toClockTime('19:30:15.123999')).toBe('19:30:15.123')
  })

  test('anything that is not a clock time is returned as it is', () => {
    expect(toClockTime('25:00')).toBe('25:00')
    expect(toClockTime('noon')).toBe('noon')
    expect(toClockTime('10:00+02:00')).toBe('10:00+02:00')
  })
})

describe('normalizeDateValues', () => {
  test('stores a datetime as its UTC instant and a time as HH:MM:SS, beside the empty-date rule', () => {
    expect(
      normalizeDateValues(
        { starts_at: '2026-09-30T16:00:00+02:00', opens: '8:05', returns_on: '', note: 'x' },
        fields
      )
    ).toEqual({
      starts_at: '2026-09-30T14:00:00.000Z',
      opens: '08:05:00',
      returns_on: null,
      note: 'x',
    })
  })
})
