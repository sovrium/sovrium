/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DURATION_PATTERN, durationToMs, parseDuration } from './parse-duration'

describe('parseDuration', () => {
  describe('unit suffixes', () => {
    test('parses seconds suffix', () => {
      expect(parseDuration('5s')).toBe(5000)
      expect(parseDuration('1s')).toBe(1000)
      expect(parseDuration('60s')).toBe(60_000)
    })

    test('parses minutes suffix', () => {
      expect(parseDuration('1m')).toBe(60_000)
      expect(parseDuration('10m')).toBe(600_000)
    })

    test('parses hours suffix', () => {
      expect(parseDuration('1h')).toBe(3_600_000)
      expect(parseDuration('2h')).toBe(7_200_000)
    })

    test('parses days suffix', () => {
      expect(parseDuration('1d')).toBe(86_400_000)
      expect(parseDuration('7d')).toBe(7 * 86_400_000)
    })

    test('parses milliseconds suffix', () => {
      expect(parseDuration('250ms')).toBe(250)
    })

    test('parses years suffix as 365 days each', () => {
      expect(parseDuration('1y')).toBe(365 * 86_400_000)
      expect(parseDuration('6y')).toBe(6 * 365 * 86_400_000)
    })
  })

  describe('plain integers', () => {
    test('treats unsuffixed integer as milliseconds', () => {
      expect(parseDuration('300')).toBe(300)
      expect(parseDuration('0')).toBe(0)
      expect(parseDuration('1000000')).toBe(1_000_000)
    })
  })

  describe('whitespace handling', () => {
    test('accepts spaces between the number and the unit, as the schemas do', () => {
      expect(parseDuration('5 s')).toBe(5000)
    })

    test('trims surrounding whitespace', () => {
      expect(parseDuration('  5s  ')).toBe(5000)
      expect(parseDuration('\t10m\n')).toBe(600_000)
    })
  })

  describe('invalid input returns NaN', () => {
    test('empty string', () => {
      expect(Number.isNaN(parseDuration(''))).toBe(true)
      expect(Number.isNaN(parseDuration('   '))).toBe(true)
    })

    test('unknown suffix', () => {
      expect(Number.isNaN(parseDuration('5x'))).toBe(true)
    })

    test('non-numeric', () => {
      expect(Number.isNaN(parseDuration('abc'))).toBe(true)
      expect(Number.isNaN(parseDuration('s'))).toBe(true)
    })

    test('negative numbers', () => {
      expect(Number.isNaN(parseDuration('-5s'))).toBe(true)
    })

    test('decimals', () => {
      expect(Number.isNaN(parseDuration('1.5s'))).toBe(true)
    })

    test('multiple suffixes', () => {
      expect(Number.isNaN(parseDuration('5sm'))).toBe(true)
      expect(Number.isNaN(parseDuration('5s5m'))).toBe(true)
    })

    test('whitespace inside the number', () => {
      expect(Number.isNaN(parseDuration('5 0s'))).toBe(true)
    })
  })
})

describe('durationToMs', () => {
  test('reads every unit of the grammar', () => {
    expect(durationToMs('250ms')).toBe(250)
    expect(durationToMs('30s')).toBe(30_000)
    expect(durationToMs('5m')).toBe(300_000)
    expect(durationToMs('24h')).toBe(86_400_000)
    expect(durationToMs('7d')).toBe(7 * 86_400_000)
    expect(durationToMs('6y')).toBe(6 * 365 * 86_400_000)
  })

  test('requires a unit', () => {
    expect(durationToMs('300')).toBeUndefined()
  })

  test('refuses anything else', () => {
    expect(durationToMs('1.5y')).toBeUndefined()
    expect(durationToMs('2w')).toBeUndefined()
    expect(durationToMs('soon')).toBeUndefined()
  })
})

describe('DURATION_PATTERN', () => {
  test('matches each unit and refuses an unknown one', () => {
    for (const value of ['1ms', '1s', '1m', '1h', '1d', '1y', '6 y']) {
      expect(DURATION_PATTERN.test(value)).toBe(true)
    }
    expect(DURATION_PATTERN.test('1w')).toBe(false)
  })
})
