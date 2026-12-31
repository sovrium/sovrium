/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { instantOf, isSettledMeasure } from './settled-values'

describe('isSettledMeasure', () => {
  test('a reading with a NaN, an infinity or no value at all is not settled', () => {
    expect(isSettledMeasure({ height: 20, font: 11 })).toBe(true)
    expect(isSettledMeasure({ height: 20, font: Number.NaN })).toBe(false)
    expect(isSettledMeasure({ height: Number.POSITIVE_INFINITY })).toBe(false)
    expect(isSettledMeasure({})).toBe(false)
  })
})

describe('instantOf', () => {
  test('a Date keeps its milliseconds, which its String() form drops', () => {
    const stored = new Date('2026-11-09T10:15:30.456Z')
    expect(new Date(String(stored)).getTime()).toBe(Date.parse('2026-11-09T10:15:30.000Z'))
    expect(instantOf(stored).getTime()).toBe(stored.getTime())
    expect(instantOf(stored)).not.toBe(stored)
  })

  test('epoch milliseconds and an ISO string read as the same instant', () => {
    const ms = Date.parse('2026-11-09T10:15:30.456Z')
    expect(instantOf(ms).getTime()).toBe(ms)
    expect(instantOf('2026-11-09T10:15:30.456Z').getTime()).toBe(ms)
  })

  test('a value naming no instant throws where it is read', () => {
    expect(() => instantOf('not a date')).toThrow(/names no instant/)
    expect(() => instantOf(undefined)).toThrow(/names no instant/)
  })
})
