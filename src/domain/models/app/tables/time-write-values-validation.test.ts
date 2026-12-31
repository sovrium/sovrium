/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  clockTimeOfValue,
  findTimeValueViolations,
  normaliseTimeValues,
  timeValueMessage,
} from './time-write-values-validation'

const fields = [
  { name: 'name', type: 'single-line-text' },
  { name: 'opens_at', type: 'time' },
  { name: 'closes_at', type: 'time' },
]

describe('clockTimeOfValue', () => {
  test('a clock time is HH:MM:SS; no value, null and blank text are not judged', () => {
    expect(clockTimeOfValue('8:05')).toBe('08:05:00')
    expect(clockTimeOfValue('24:00')).toBe('24:00:00')
    expect(clockTimeOfValue(undefined)).toBeUndefined()
    expect(clockTimeOfValue(null)).toBeUndefined()
    expect(clockTimeOfValue('  ')).toBeUndefined()
  })

  test('a number, a boolean, an object, a list or a Date names no time of day', () => {
    expect(clockTimeOfValue(3600)).toBe('refused')
    expect(clockTimeOfValue(BigInt(1030))).toBe('refused')
    expect(clockTimeOfValue(true)).toBe('refused')
    expect(clockTimeOfValue({ at: '10:00' })).toBe('refused')
    expect(clockTimeOfValue(['10:00'])).toBe('refused')
    expect(clockTimeOfValue(new Date('2026-03-01T10:00:00Z'))).toBe('refused')
  })

  test('text naming no time of day is refused', () => {
    expect(clockTimeOfValue('25:00')).toBe('refused')
    expect(clockTimeOfValue('10:00+02:00')).toBe('refused')
    expect(clockTimeOfValue('1030')).toBe('refused')
    expect(clockTimeOfValue('noon')).toBe('refused')
  })
})

describe('findTimeValueViolations', () => {
  test('names each time the write supplies that names no time of day, and nothing else', () => {
    expect(
      findTimeValueViolations(fields, { name: '25:00', opens_at: '10:61', closes_at: '18:00' })
    ).toEqual([{ field: 'opens_at', message: timeValueMessage('opens_at') }])
    expect(findTimeValueViolations(fields, { name: 'Bakery' })).toEqual([])
  })

  test('the sentence names the field and shows a time of day', () => {
    expect(timeValueMessage('opens_at')).toBe(
      "Field 'opens_at' must be a time of day, such as 14:30"
    )
  })
})

describe('normaliseTimeValues', () => {
  test('writes each time as HH:MM:SS and leaves the rest as written', () => {
    expect(
      normaliseTimeValues(fields, { name: '8:05', opens_at: ' 8:05 ', closes_at: '25:00' })
    ).toEqual({ name: '8:05', opens_at: '08:05:00', closes_at: '25:00' })
  })

  test('returns the input itself when nothing changes', () => {
    const values = { name: 'Bakery', opens_at: '08:05:00' }
    expect(normaliseTimeValues(fields, values)).toBe(values)
  })
})
