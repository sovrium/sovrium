/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { instantOfDate, instantOfDatetimeText } from './datetime-text-service'

describe('instantOfDatetimeText', () => {
  test('an offset is converted, and always wins', () => {
    expect(instantOfDatetimeText('2026-03-01T10:00:00+05:00')).toBe('2026-03-01T05:00:00.000Z')
    expect(instantOfDatetimeText('2026-03-01T10:00:00-0230')).toBe('2026-03-01T12:30:00.000Z')
    expect(instantOfDatetimeText('2026-03-01T10:00+02')).toBe('2026-03-01T08:00:00.000Z')
    expect(instantOfDatetimeText('2026-03-01T10:00:00.5Z')).toBe('2026-03-01T10:00:00.500Z')
  })

  test('a clock with no zone is UTC, so a clock a daylight-saving day skips still exists', () => {
    expect(instantOfDatetimeText('2026-03-29 02:30')).toBe('2026-03-29T02:30:00.000Z')
    expect(instantOfDatetimeText('2026-10-25T02:30:00')).toBe('2026-10-25T02:30:00.000Z')
  })

  test('24:00 is the next day first moment, and a day alone its own first moment', () => {
    expect(instantOfDatetimeText('2026-03-01 24:00')).toBe('2026-03-02T00:00:00.000Z')
    expect(instantOfDatetimeText('2026-12-31T24:00:00.000Z')).toBe('2027-01-01T00:00:00.000Z')
    expect(instantOfDatetimeText('2026-03-01')).toBe('2026-03-01T00:00:00.000Z')
  })

  test('midnight has no special case', () => {
    expect(instantOfDatetimeText('2026-03-01T00:00:00.000Z')).toBe('2026-03-01T00:00:00.000Z')
    expect(instantOfDatetimeText('2026-03-01T00:00:00+01:00')).toBe('2026-02-28T23:00:00.000Z')
  })

  test('a clock past the day, or 24:00 with anything after it, names no moment', () => {
    expect(instantOfDatetimeText('2026-03-01 25:00')).toBeUndefined()
    expect(instantOfDatetimeText('2026-03-01 10:61')).toBeUndefined()
    expect(instantOfDatetimeText('2026-03-01 10:00:60')).toBeUndefined()
    expect(instantOfDatetimeText('2026-03-01 24:01')).toBeUndefined()
    expect(instantOfDatetimeText('2026-03-01 24:00:00.001')).toBeUndefined()
  })

  test('a day its month does not have is never rolled forward', () => {
    expect(instantOfDatetimeText('2026-02-30T10:00Z')).toBeUndefined()
    expect(instantOfDatetimeText('2027-02-29T09:15:00Z')).toBeUndefined()
    expect(instantOfDatetimeText('2026-04-31 08:00')).toBeUndefined()
    expect(instantOfDatetimeText('2028-02-29 08:00')).toBe('2028-02-29T08:00:00.000Z')
  })

  test('a year outside 0001 to 9999 names no moment, nor does an offset that leaves it', () => {
    expect(instantOfDatetimeText('0000-01-01 10:00')).toBeUndefined()
    expect(instantOfDatetimeText('0000-01-01T10:00:00Z')).toBeUndefined()
    expect(instantOfDatetimeText('0001-01-01T00:30:00+01:00')).toBeUndefined()
    expect(instantOfDatetimeText('0001-01-01T10:00:00Z')).toBe('0001-01-01T10:00:00.000Z')
    expect(instantOfDatetimeText('9999-12-31 24:00')).toBeUndefined()
  })

  test('a word, an impossible offset or any other text names no moment', () => {
    expect(instantOfDatetimeText('next tuesday')).toBeUndefined()
    expect(instantOfDatetimeText('now')).toBeUndefined()
    expect(instantOfDatetimeText('2026-03-01T10:00:00+25:00')).toBeUndefined()
    expect(instantOfDatetimeText('1772359200000')).toBeUndefined()
    expect(instantOfDatetimeText(`2026-03-01T10:00:00.${'0'.repeat(80)}Z`)).toBeUndefined()
  })
})

describe('instantOfDate', () => {
  test('a Date holds its instant, unless it is invalid or outside 0001 to 9999', () => {
    expect(instantOfDate(new Date('2026-03-01T10:00:00Z'))).toBe('2026-03-01T10:00:00.000Z')
    expect(instantOfDate(new Date(Number.NaN))).toBeUndefined()
    expect(instantOfDate(new Date('+010000-01-01T00:00:00Z'))).toBeUndefined()
  })
})
