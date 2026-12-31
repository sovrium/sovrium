/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  columnFits,
  convertCell,
  inferColumnKind,
  refusedCalendarValueOf,
  stripFormulaGuard,
} from './inferred-types-service'

describe('inferColumnKind', () => {
  test('picks the narrowest kind every value fits', () => {
    expect(inferColumnKind(['true', 'false', ''])).toBe('boolean')
    expect(inferColumnKind(['240', '1800', '12'])).toBe('integer')
    expect(inferColumnKind(['1250000.50', '9800000.00'])).toBe('decimal')
    expect(inferColumnKind(['12', '1250.50'])).toBe('decimal')
    expect(inferColumnKind(['2026-03-14', '2026-04-02'])).toBe('date')
    expect(inferColumnKind(['2026-03-14T08:30:00Z'])).toBe('datetime')
    expect(inferColumnKind(['ines@northwind.example'])).toBe('email')
    expect(inferColumnKind(['https://northwind.example'])).toBe('url')
    expect(inferColumnKind(['12%', '4.5%'])).toBe('percent')
    expect(inferColumnKind(['Inès Moreau'])).toBe('text')
  })

  test('falls back to text on one value that fits nothing narrower', () => {
    expect(inferColumnKind(['240', 'n/a'])).toBe('text')
    expect(inferColumnKind(['007'])).toBe('text')
    expect(inferColumnKind(['2026-02-30'])).toBe('text')
  })

  test('keeps a column holding a date and time that names no real moment as text', () => {
    expect(inferColumnKind(['2026-03-01 10:00', '0000-01-01 10:00'])).toBe('text')
    expect(inferColumnKind(['2026-03-01 10:00', '2026-03-01 25:00'])).toBe('text')
    expect(inferColumnKind(['2026-03-01 10:61'])).toBe('text')
    expect(inferColumnKind(['2026-03-01 24:00', '2026-03-01 10:00+02:00'])).toBe('datetime')
  })

  test('keeps a column holding a day the date rule refuses as text: the year zero is no day', () => {
    expect(inferColumnKind(['1987-05-02', '0000-01-01'])).toBe('text')
    expect(inferColumnKind(['0099-01-01'])).toBe('date')
    expect(inferColumnKind(['2024-09-14', '2025-01-20'])).toBe('date')
  })

  test('types a column as a date and time with every spelling the write rule keeps', () => {
    expect(
      inferColumnKind(['2026-03-01T15:00 Z', '2026-03-02t16:30:00z', '2026-03-03 14:15:00+01:00 '])
    ).toBe('datetime')
    expect(inferColumnKind(['2026-03-01 10:00', '2026-03-01'])).toBe('text')
  })

  test('keeps a column of clock times holding one that names no time of day as text', () => {
    expect(inferColumnKind(['19:00', '24:00', '06:00'])).toBe('time')
    expect(inferColumnKind(['8:05', '17:45:15.25'])).toBe('time')
    expect(inferColumnKind(['18:30', '10:61'])).toBe('text')
    expect(inferColumnKind(['18:30', '25:00'])).toBe('text')
    expect(inferColumnKind(['18:30', '10:00+02:00'])).toBe('text')
  })

  test('reads multi-line values and empty columns', () => {
    expect(inferColumnKind(['one\ntwo', 'three'])).toBe('multiline-text')
    expect(inferColumnKind(['', undefined])).toBe('text')
  })

  test('reads typed workbook cells', () => {
    expect(inferColumnKind([1, 2, 3])).toBe('integer')
    expect(inferColumnKind([1, 2.5])).toBe('decimal')
    expect(inferColumnKind([true, false])).toBe('boolean')
  })
})

describe('convertCell', () => {
  test('converts by kind and drops empty cells', () => {
    expect(convertCell('decimal', '4800.00')).toBe(4800)
    expect(convertCell('boolean', 'TRUE')).toBe(true)
    expect(convertCell('percent', '12%')).toBe(12)
    expect(convertCell('date', '2026-08-03')).toBe('2026-08-03')
    expect(convertCell('text', '  ')).toBeUndefined()
  })
})

describe('stripFormulaGuard', () => {
  test('removes the apostrophe a spreadsheet adds before a formula character', () => {
    expect(stripFormulaGuard("'=SUM(A1)")).toBe('=SUM(A1)')
    expect(stripFormulaGuard("'-5")).toBe('-5')
    expect(stripFormulaGuard("'tis")).toBe("'tis")
  })
})

describe('columnFits', () => {
  test('holds when every non-empty value fits the kind', () => {
    expect(columnFits('date', ['2024-10-16', '', undefined])).toBe(true)
    expect(columnFits('date', ['2024-10-16', 'not a date'])).toBe(false)
    expect(columnFits('currency', ['€49.00', 12])).toBe(false)
    expect(columnFits('integer', [])).toBe(true)
  })
})

describe('inferColumnKind, email length', () => {
  test('a value longer than an address can be infers as text', () => {
    expect(inferColumnKind([`${'a'.repeat(250)}@example.org`])).toBe('text')
  })
})

describe('refusedCalendarValueOf', () => {
  test('names the kind a column would have had and its first value that kind refuses', () => {
    expect(refusedCalendarValueOf(['2026-03-01 10:02', '', '0000-01-01 10:00'])).toEqual({
      kind: 'datetime',
      index: 2,
      value: '0000-01-01 10:00',
    })
    expect(refusedCalendarValueOf(['1987-05-02', '0000-01-01'])).toEqual({
      kind: 'date',
      index: 1,
      value: '0000-01-01',
    })
    expect(refusedCalendarValueOf(['18:30', '23:45', '10:61', '25:00'])).toEqual({
      kind: 'time',
      index: 2,
      value: '10:61',
    })
    expect(refusedCalendarValueOf(['10:00', '10:00+02:00'])).toEqual({
      kind: 'time',
      index: 1,
      value: '10:00+02:00',
    })
  })

  test('says nothing of ordinary text, a column of mixed kinds, or one its field keeps', () => {
    expect(refusedCalendarValueOf(['Inès Moreau', 'Hugo Martin'])).toBeUndefined()
    expect(refusedCalendarValueOf(['2026-03-01', '2026-03-01 10:00'])).toBeUndefined()
    expect(refusedCalendarValueOf(['10:30 meeting', '25:00'])).toBeUndefined()
    expect(refusedCalendarValueOf(['2026-03-01 10:00'])).toBeUndefined()
    expect(refusedCalendarValueOf([1, '25:00'])).toBeUndefined()
    expect(refusedCalendarValueOf(['', undefined])).toBeUndefined()
  })
})
