/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { fromLocalInputValue, toLocalInputValue } from './zoned-datetime'

describe('zoned datetime', () => {
  test('reads an instant as the wall clock of the declared zone', () => {
    expect(toLocalInputValue('2026-10-12T14:30:00.000Z', 'UTC')).toBe('2026-10-12T14:30')
    expect(toLocalInputValue('2026-10-12T14:30:00.000Z', 'Europe/Paris')).toBe('2026-10-12T16:30')
  })

  test('writes a wall-clock reading back as the instant it means in that zone', () => {
    expect(fromLocalInputValue('2026-10-12T14:30', 'UTC')).toBe('2026-10-12T14:30:00.000Z')
    expect(fromLocalInputValue('2026-10-12T16:30', 'Europe/Paris')).toBe('2026-10-12T14:30:00.000Z')
  })

  test('writes a reading on a clock-change day at the offset in force at that reading', () => {
    expect(fromLocalInputValue('2026-03-29T01:30', 'Europe/Paris')).toBe('2026-03-29T00:30:00.000Z')
    expect(fromLocalInputValue('2026-03-29T03:30', 'Europe/Paris')).toBe('2026-03-29T01:30:00.000Z')
    expect(fromLocalInputValue('2026-10-25T01:30', 'Europe/Paris')).toBe('2026-10-24T23:30:00.000Z')
    expect(fromLocalInputValue('2026-10-25T03:30', 'Europe/Paris')).toBe('2026-10-25T02:30:00.000Z')
    expect(fromLocalInputValue('2026-10-04T01:30', 'Australia/Sydney')).toBe(
      '2026-10-03T15:30:00.000Z'
    )
  })

  test('moves a reading the clock change skips forward by the skipped hour', () => {
    expect(fromLocalInputValue('2026-03-29T02:30', 'Europe/Paris')).toBe('2026-03-29T01:30:00.000Z')
    expect(fromLocalInputValue('2026-10-04T02:30', 'Australia/Sydney')).toBe(
      '2026-10-03T16:30:00.000Z'
    )
    expect(toLocalInputValue('2026-03-29T01:30:00.000Z', 'Europe/Paris')).toBe('2026-03-29T03:30')
  })

  test('reads a reading the clock change repeats as the earlier of its two instants', () => {
    expect(fromLocalInputValue('2026-10-25T02:30', 'Europe/Paris')).toBe('2026-10-25T00:30:00.000Z')
    expect(fromLocalInputValue('2026-04-05T02:30', 'Australia/Sydney')).toBe(
      '2026-04-04T15:30:00.000Z'
    )
  })

  test('reads nothing as an empty input and clears an empty input', () => {
    expect(toLocalInputValue('', 'UTC')).toBe('')
    expect(fromLocalInputValue('', 'UTC')).toBeUndefined()
  })
})
