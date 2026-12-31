/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { timeListOf } from './time-picker-service'

describe('timeListOf', () => {
  test('lists every step from the first time to the last, both included', () => {
    const { times, labels } = timeListOf({ minTime: '08:00', maxTime: '18:00', minuteStep: 30 })
    expect(times).toHaveLength(21)
    expect(times[0]).toBe('08:00')
    expect(times[1]).toBe('08:30')
    expect(times.at(-1)).toBe('18:00')
    expect(labels).toBeUndefined()
  })

  test('stops at the last step that fits before the last time', () => {
    expect(timeListOf({ minTime: '09:00', maxTime: '10:00', minuteStep: 25 }).times).toEqual([
      '09:00',
      '09:25',
      '09:50',
    ])
  })

  test('reads each time in 12-hour time when asked, and keeps the 24-hour value', () => {
    const { times, labels } = timeListOf({
      minTime: '00:00',
      maxTime: '13:00',
      minuteStep: 60,
      timeFormat: '12h',
    })
    expect(times.at(-1)).toBe('13:00')
    expect(labels?.[0]).toBe('12:00 AM')
    expect(labels?.[8]).toBe('8:00 AM')
    expect(labels?.[12]).toBe('12:00 PM')
    expect(labels?.at(-1)).toBe('1:00 PM')
  })

  test('covers the whole day every 15 minutes when nothing bounds it', () => {
    const { times } = timeListOf({})
    expect(times).toHaveLength(96)
    expect(times.at(-1)).toBe('23:45')
  })

  test('falls back to 15 minutes for a step that is not a positive whole number', () => {
    expect(timeListOf({ minTime: '10:00', maxTime: '10:30', minuteStep: 0 }).times).toEqual([
      '10:00',
      '10:15',
      '10:30',
    ])
    expect(timeListOf({ minTime: '10:00', maxTime: '10:30', minuteStep: 7.5 }).times).toHaveLength(
      3
    )
  })

  test('offers nothing when the last time comes before the first', () => {
    expect(timeListOf({ minTime: '18:00', maxTime: '08:00' }).times).toEqual([])
  })

  test('ignores a bound that is not an HH:mm time', () => {
    expect(timeListOf({ minTime: '25:00', maxTime: '00:30', minuteStep: 30 }).times).toEqual([
      '00:00',
      '00:30',
    ])
  })
})
