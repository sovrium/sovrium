/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  durationToSeconds,
  formatDurationSeconds,
  formatDurationValue,
  formatElapsedDuration,
} from './duration-format'

describe('durationToSeconds', () => {
  test('reads a bare number as seconds — the SQLite INTEGER representation', () => {
    expect(durationToSeconds(3600)).toBe(3600)
    expect(durationToSeconds(0)).toBe(0)
  })

  test('reads the Postgres clock interval as seconds', () => {
    expect(durationToSeconds('01:00:00')).toBe(3600)
    expect(durationToSeconds('01:30:00')).toBe(5400)
    expect(durationToSeconds('1:30:45')).toBe(5445)
    expect(durationToSeconds('00:00:00')).toBe(0)
  })

  test('accepts the clock form without seconds', () => {
    expect(durationToSeconds('2:15')).toBe(8100)
  })

  test('reads the Postgres verbose interval text', () => {
    expect(durationToSeconds('1 hour 30 minutes')).toBe(5400)
    expect(durationToSeconds('45 minutes')).toBe(2700)
    expect(durationToSeconds('2 hours')).toBe(7200)
    expect(durationToSeconds('1 day 02:00:00')).toBe(86_400 + 7200)
  })

  test('reads a numeric string — a SQLite integer that survived JSON', () => {
    expect(durationToSeconds('3600')).toBe(3600)
  })

  test('answers undefined for a value naming no duration', () => {
    expect(durationToSeconds(null)).toBeUndefined()
    expect(durationToSeconds(undefined)).toBeUndefined()
    expect(durationToSeconds('')).toBeUndefined()
    expect(durationToSeconds('not a duration')).toBeUndefined()
  })
})

describe('formatDurationSeconds', () => {
  test('h:mm is the default preset', () => {
    expect(formatDurationSeconds(3600)).toBe('1:00')
    expect(formatDurationSeconds(5400, 'h:mm')).toBe('1:30')
    expect(formatDurationSeconds(0, 'h:mm')).toBe('0:00')
  })

  test('h:mm:ss carries the seconds place', () => {
    expect(formatDurationSeconds(5400, 'h:mm:ss')).toBe('1:30:00')
    expect(formatDurationSeconds(5445, 'h:mm:ss')).toBe('1:30:45')
    expect(formatDurationSeconds(0, 'h:mm:ss')).toBe('0:00:00')
  })

  test('decimal reports fractional hours to one place', () => {
    expect(formatDurationSeconds(5400, 'decimal')).toBe('1.5')
    expect(formatDurationSeconds(3600, 'decimal')).toBe('1.0')
    expect(formatDurationSeconds(0, 'decimal')).toBe('0.0')
  })
})

describe('formatDurationValue: the unit of a numeric duration', () => {
  /**
   * A numeric duration is a number of seconds. These three points pin the unit:
   * read as minutes, 3600 would render `60:00` and 5400 would render `90:00:00`
   * and `90.0`.
   */
  test('a numeric duration is read as seconds, not minutes', () => {
    expect(formatDurationValue(3600, 'h:mm')).toBe('1:00')
    expect(formatDurationValue(5400, 'h:mm:ss')).toBe('1:30:00')
    expect(formatDurationValue(5400, 'decimal')).toBe('1.5')
  })

  test('the string interval form answers identically — the dialects agree', () => {
    expect(formatDurationValue('01:00:00', 'h:mm')).toBe('1:00')
    expect(formatDurationValue('01:30:00', 'h:mm:ss')).toBe('1:30:00')
    expect(formatDurationValue('01:30:00', 'decimal')).toBe('1.5')
  })

  test('preserves the shipped `?format=display` answers', () => {
    expect(formatDurationValue('1 hour 30 minutes', 'h:mm')).toBe('1:30')
    expect(formatDurationValue('1:30:45', 'h:mm:ss')).toBe('1:30:45')
    expect(formatDurationValue('1 hour 30 minutes', 'decimal')).toBe('1.5')
  })

  test('a zero duration still formats rather than collapsing to nothing', () => {
    expect(formatDurationValue(0, 'h:mm')).toBe('0:00')
    expect(formatDurationValue('00:00:00', 'h:mm')).toBe('0:00')
  })

  test('answers undefined for a value naming no duration', () => {
    expect(formatDurationValue(null)).toBeUndefined()
  })
})

describe('formatElapsedDuration', () => {
  test('reads a number as milliseconds by default', () => {
    expect(formatElapsedDuration(180)).toBe('180 ms')
    expect(formatElapsedDuration(0)).toBe('0 ms')
    expect(formatElapsedDuration(1400)).toBe('1.4 s')
    expect(formatElapsedDuration(2000)).toBe('2 s')
    expect(formatElapsedDuration(42_000)).toBe('42 s')
    expect(formatElapsedDuration(138_000)).toBe('2 min 18 s')
    expect(formatElapsedDuration(125_000)).toBe('2 min 05 s')
    expect(formatElapsedDuration(120_000)).toBe('2 min')
    expect(formatElapsedDuration(3_900_000)).toBe('1 h 05 min')
    expect(formatElapsedDuration(7_200_000)).toBe('2 h')
  })

  test('moves into the next unit when rounding reaches it', () => {
    expect(formatElapsedDuration(999.6)).toBe('1 s')
    expect(formatElapsedDuration(9960)).toBe('10 s')
  })

  test('reads a number as seconds when the caller names that unit', () => {
    expect(formatElapsedDuration(138, 'en-US', 'seconds')).toBe('2 min 18 s')
    expect(formatElapsedDuration('138', 'en-US', 'seconds')).toBe('2 min 18 s')
    expect(formatElapsedDuration(1.4, 'en-US', 'seconds')).toBe('1.4 s')
  })

  test('reads Postgres interval text as seconds whatever the unit', () => {
    expect(formatElapsedDuration('00:02:18')).toBe('2 min 18 s')
    expect(formatElapsedDuration('1 hour 5 minutes', 'en-US', 'seconds')).toBe('1 h 05 min')
  })

  test('writes the number in the page locale', () => {
    expect(formatElapsedDuration(1400, 'fr-FR')).toBe('1,4 s')
    expect(formatElapsedDuration(138_000, 'fr-FR')).toBe('2 min 18 s')
    expect(formatElapsedDuration(1400, 'not a locale!!')).toBe('1.4 s')
  })

  test('answers undefined for nothing stored, a negative or a non-duration', () => {
    expect(formatElapsedDuration(null)).toBeUndefined()
    expect(formatElapsedDuration(undefined)).toBeUndefined()
    expect(formatElapsedDuration('')).toBeUndefined()
    expect(formatElapsedDuration(-5)).toBeUndefined()
    expect(formatElapsedDuration('soon')).toBeUndefined()
    expect(formatElapsedDuration(Number.NaN)).toBeUndefined()
  })
})
