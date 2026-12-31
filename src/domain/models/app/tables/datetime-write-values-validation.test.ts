/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  datetimeValueMessage,
  findDatetimeValueViolations,
  instantOfDatetimeValue,
  normaliseDatetimeValues,
} from './datetime-write-values-validation'

const fields = [
  { name: 'visitor', type: 'single-line-text' },
  { name: 'arrived_at', type: 'datetime' },
  { name: 'visited_on', type: 'date' },
]

describe('instantOfDatetimeValue', () => {
  test('text naming a moment is its UTC instant; blank text and no value are not judged', () => {
    expect(instantOfDatetimeValue('2026-03-01 10:00')).toBe('2026-03-01T10:00:00.000Z')
    expect(instantOfDatetimeValue('  ')).toBeUndefined()
    expect(instantOfDatetimeValue(undefined)).toBeUndefined()
    expect(instantOfDatetimeValue(null)).toBeUndefined()
  })

  test('any number is refused: seconds, milliseconds and digits cannot be told apart', () => {
    expect(instantOfDatetimeValue(1_772_359_200_000)).toBe('refused')
    expect(instantOfDatetimeValue(1_772_359_200)).toBe('refused')
    expect(instantOfDatetimeValue(BigInt(20_260_301))).toBe('refused')
  })

  test('a Date holds its instant, and an invalid one is refused', () => {
    expect(instantOfDatetimeValue(new Date('2026-03-01T10:00:00Z'))).toBe(
      '2026-03-01T10:00:00.000Z'
    )
    expect(instantOfDatetimeValue(new Date(Number.NaN))).toBe('refused')
  })

  test('a boolean, an object or a list names no moment and is refused; a Date is still read', () => {
    expect(instantOfDatetimeValue(true)).toBe('refused')
    expect(instantOfDatetimeValue(false)).toBe('refused')
    expect(instantOfDatetimeValue({ at: '2026-03-01T10:00:00Z' })).toBe('refused')
    expect(instantOfDatetimeValue(['2026-03-01T10:00:00Z'])).toBe('refused')
    expect(instantOfDatetimeValue(new Date('2026-03-01T10:00:00Z'))).toBe(
      '2026-03-01T10:00:00.000Z'
    )
  })

  test('a fraction is cut to the millisecond, never rounded into the next second', () => {
    expect(instantOfDatetimeValue('2026-03-01T10:00:59.999999999Z')).toBe(
      '2026-03-01T10:00:59.999Z'
    )
    expect(instantOfDatetimeValue('2026-03-01T10:00:59.9999999999Z')).toBe('refused')
  })

  test('text naming no moment is refused', () => {
    expect(instantOfDatetimeValue('next tuesday')).toBe('refused')
    expect(instantOfDatetimeValue('2026-03-01 25:00')).toBe('refused')
  })
})

describe('findDatetimeValueViolations', () => {
  test('names each datetime the write supplies that names no moment, and nothing else', () => {
    expect(
      findDatetimeValueViolations(fields, {
        visitor: '25:00',
        arrived_at: '2026-02-30 10:00',
        visited_on: 'next tuesday',
      })
    ).toEqual([{ field: 'arrived_at', message: datetimeValueMessage('arrived_at') }])
    expect(findDatetimeValueViolations(fields, { visitor: 'Inès' })).toEqual([])
    expect(datetimeValueMessage('arrived_at')).toBe(
      "Field 'arrived_at' must be a date and time, such as 2026-09-25T14:30:00Z"
    )
  })
})

describe('normaliseDatetimeValues', () => {
  test('writes each moment given as text as its UTC instant, and leaves the rest as written', () => {
    const at = new Date('2026-03-01T10:00:00Z')
    expect(
      normaliseDatetimeValues(fields, { visitor: 'Inès', arrived_at: '2026-03-01T10:00+01:00' })
    ).toEqual({ visitor: 'Inès', arrived_at: '2026-03-01T09:00:00.000Z' })
    const refused = { arrived_at: '2026-03-01 25:00' }
    expect(normaliseDatetimeValues(fields, refused)).toBe(refused)
    const dated = { arrived_at: at }
    expect(normaliseDatetimeValues(fields, dated)).toBe(dated)
  })
})
