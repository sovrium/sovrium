/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { toFiniteCount } from './count-coercion'

describe('toFiniteCount', () => {
  describe('non-finite inputs degrade to 0', () => {
    // Drizzle's `count()` carries `.mapWith(Number)`, so a missing count
    // arrives ALREADY coerced to `NaN`. `NaN ?? 0` is `NaN`, which poisons
    // every downstream sum and only fails at the response schema gate.
    test('When the value is NaN Then it returns 0', () => {
      expect(toFiniteCount(Number.NaN)).toBe(0)
    })

    test('When the value is Infinity Then it returns 0', () => {
      expect(toFiniteCount(Number.POSITIVE_INFINITY)).toBe(0)
    })

    test('When the value is -Infinity Then it returns 0', () => {
      expect(toFiniteCount(Number.NEGATIVE_INFINITY)).toBe(0)
    })

    test('When the value is undefined Then it returns 0', () => {
      // `Number(undefined)` is NaN; the `?? 0` idiom covers this one, and only
      // this one.
      expect(toFiniteCount(undefined)).toBe(0)
    })

    test('When the value is a non-numeric string Then it returns 0', () => {
      expect(toFiniteCount('not-a-count')).toBe(0)
    })

    test('When the value is an object Then it returns 0', () => {
      expect(toFiniteCount({})).toBe(0)
    })
  })

  describe('coercible inputs are preserved', () => {
    test('When the value is null Then it returns 0', () => {
      // Database drivers surface SQL NULL as `null`.
      expect(toFiniteCount(null)).toBe(0)
    })

    test('When the value is an empty string Then it returns 0', () => {
      expect(toFiniteCount('')).toBe(0)
    })

    test('When the value is a numeric string Then it returns the parsed number', () => {
      // Postgres serializes `count()`'s bigint as a string.
      expect(toFiniteCount('12')).toBe(12)
    })

    test('When the value is 0 Then it returns 0', () => {
      expect(toFiniteCount(0)).toBe(0)
    })

    test('When the value is a positive number Then it returns it unchanged', () => {
      expect(toFiniteCount(7)).toBe(7)
    })

    test('When the value is negative Then it passes through unclamped', () => {
      // Contract is non-finite → 0, NOT clamp-to-zero: a negative count means a
      // genuine query bug, and silently clamping it would hide that.
      expect(toFiniteCount(-5)).toBe(-5)
    })
  })

  test('When summing a mixed batch Then a poisoned entry cannot poison the total', () => {
    // One unusable aggregate among healthy ones.
    const counts: readonly unknown[] = [3, '4', Number.NaN, undefined]
    const total = counts.reduce<number>((acc, value) => acc + toFiniteCount(value), 0)

    expect(total).toBe(7)
    expect(Number.isFinite(total)).toBe(true)
  })
})
