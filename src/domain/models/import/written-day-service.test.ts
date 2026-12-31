/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { orderOfField, readDayText } from './written-day-service'

describe('readDayText', () => {
  test('gives both days of a text that could be two, and the order one that cannot shows', () => {
    expect(readDayText('03/04/2026')).toEqual({ dayFirst: '2026-04-03', monthFirst: '2026-03-04' })
    expect(readDayText('24.9.2026')).toEqual({ shows: 'day-first', dayFirst: '2026-09-24' })
    expect(readDayText('09-24-2026')).toEqual({ shows: 'month-first', monthFirst: '2026-09-24' })
    expect(readDayText('31/02/2026')).toEqual({ shows: 'day-first' })
    expect(readDayText('13/13/2026')).toEqual({})
  })

  test('keeps the clock beside the day, an hour of one digit written with two', () => {
    expect(readDayText('24/09/2026 9:05')).toMatchObject({ dayFirst: '2026-09-24 09:05' })
    expect(readDayText('24/09/2026, 14:30:10')).toMatchObject({ dayFirst: '2026-09-24 14:30:10' })
  })

  test('leaves any other text alone, a year of two digits included', () => {
    expect(readDayText('2026-09-24')).toBeUndefined()
    expect(readDayText('24/09/26')).toBeUndefined()
    expect(readDayText('24/09-2026')).toBeUndefined()
    expect(readDayText('24 September 2026')).toBeUndefined()
  })
})

describe('orderOfField', () => {
  test('reads the order in the format of the field, or its preset', () => {
    expect(orderOfField({ type: 'date', format: 'dd/MM/yyyy' })).toBe('day-first')
    expect(orderOfField({ type: 'datetime', format: 'M/d/yyyy HH:mm' })).toBe('month-first')
    expect(orderOfField({ type: 'date', dateFormat: 'US' })).toBe('month-first')
  })

  test('says nothing for a format with the year first or the month in words', () => {
    expect(orderOfField({ type: 'date', dateFormat: 'ISO' })).toBeUndefined()
    expect(orderOfField({ type: 'date', format: 'd MMM yyyy' })).toBeUndefined()
    expect(orderOfField({ type: 'date' })).toBeUndefined()
  })
})
