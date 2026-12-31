/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { FloorViolation, assertFloor, assertFloors, censusLine } from './floors'

const walked = (actual: number) => ({
  check: 'check-probe',
  name: 'source file(s) under src/',
  actual,
  min: 500,
  why: 'Every assertion in this check would pass over an empty set.',
})

describe('assertFloor', () => {
  test('a population at or above the floor passes', () => {
    expect(() => assertFloor(walked(500))).not.toThrow()
    expect(() => assertFloor(walked(9000))).not.toThrow()
  })

  test('a population BELOW the floor throws, naming the count and the floor', () => {
    expect(() => assertFloor(walked(0))).toThrow(FloorViolation)

    try {
      assertFloor(walked(3))
    } catch (error) {
      const message = (error as Error).message
      expect(message).toContain('check-probe')
      expect(message).toContain('counted 3')
      expect(message).toContain('floor of 500')
      // The caller's `why` has to survive into the message — it is the half a
      // copy-pasted throw gets wrong, and the half that tells a reader what a
      // below-floor reading MEANS.
      expect(message).toContain('would pass over an empty set')
    }
  })

  test('it THROWS rather than returning a verdict', () => {
    // Deliberate: a `DriftOutcome` says "I looked and found drift", which is
    // exactly the claim a broken instrument must not be able to make.
    let threw = false
    try {
      assertFloor(walked(0))
    } catch {
      threw = true
    }
    expect(threw).toBe(true)
  })
})

describe('assertFloors', () => {
  test('reports the FIRST violated floor', () => {
    expect(() =>
      assertFloors([
        { ...walked(900) },
        { ...walked(1), name: 'second population', min: 10 },
        { ...walked(0), name: 'third population', min: 10 },
      ])
    ).toThrow(/second population/)
  })

  test('an all-satisfied set passes', () => {
    expect(() => assertFloors([walked(500), { ...walked(11), min: 10 }])).not.toThrow()
  })
})

describe('censusLine', () => {
  test('does not throw on an empty or all-blank part list', () => {
    // A census is narration; it must never be the thing that fails a gate.
    expect(() => censusLine('probe', [])).not.toThrow()
    expect(() => censusLine('probe', ['', '   '])).not.toThrow()
  })

  test('accepts a populated census', () => {
    expect(() =>
      censusLine('probe', ['walked 1,234 file(s)', 'not covered: generated output'])
    ).not.toThrow()
  })
})
