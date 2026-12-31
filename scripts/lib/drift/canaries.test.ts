/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { CanaryFailure, canaryCensus, runCanaries } from './canaries'
import type { Canary } from './canaries'

/** A toy check: it reports any string containing `BAD`. */
const classify = (input: string): boolean => input.includes('BAD')

const CASES: readonly Canary<string>[] = [
  {
    name: 'the historical defect',
    input: 'a line that is BAD',
    expect: 'flag',
    why: 'The matcher no longer recognises the shape that carried the original defect.',
  },
  {
    name: 'an innocent line',
    input: 'a line that is fine',
    expect: 'silent',
    why: 'The matcher now flags everything, so every finding is noise.',
  },
]

describe('runCanaries', () => {
  test('a working classifier passes both directions', () => {
    expect(() => runCanaries('check-probe', CASES, classify)).not.toThrow()
  })

  test('a classifier that stopped MATCHING is caught', () => {
    // The silent break: every finding becomes a non-finding and the check
    // reports green over a corpus it is no longer reading.
    expect(() => runCanaries('check-probe', CASES, () => false)).toThrow(CanaryFailure)

    try {
      runCanaries('check-probe', CASES, () => false)
    } catch (error) {
      const message = (error as Error).message
      expect(message).toContain('the historical defect')
      expect(message).toContain('expected a finding, got none')
      expect(message).toContain('no longer recognises the shape')
    }
  })

  test('a classifier that flags EVERYTHING is caught too', () => {
    // The other direction, and the reason a set needs at least one `silent`
    // case: a flag-only set cannot tell a working check from a stuck one.
    expect(() => runCanaries('check-probe', CASES, () => true)).toThrow(
      /an innocent line.*expected no finding, got a finding/s
    )
  })

  test('an EMPTY canary set is itself a failure', () => {
    // An empty set that "passes" is the exact false green canaries exist to
    // catch, so it cannot be allowed to pass.
    expect(() => runCanaries('check-probe', [], classify)).toThrow(/EMPTY/)
  })
})

describe('canaryCensus', () => {
  test('counts each direction, so a flag-only set is visible in the scope line', () => {
    expect(canaryCensus(CASES)).toBe('2 canary probe(s) (1 flag, 1 silent)')
    expect(canaryCensus([CASES[0] as Canary<string>])).toBe('1 canary probe(s) (1 flag, 0 silent)')
  })
})
