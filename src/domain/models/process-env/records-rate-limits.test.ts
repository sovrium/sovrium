/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_RATE_LIMIT_READS,
  DEFAULT_RATE_LIMIT_WRITES,
  parseRecordsRateLimits,
  resolveRateLimitReads,
  resolveRateLimitWrites,
} from './records-rate-limits'

describe('parseRecordsRateLimits', () => {
  test('unset or blank keeps the defaults: 120 writes, 600 signed-in reads', () => {
    expect(parseRecordsRateLimits({})).toEqual({ writes: 120, reads: 600 })
    expect(parseRecordsRateLimits({ RATE_LIMIT_WRITES: ' ', RATE_LIMIT_READS: '' })).toEqual({
      writes: DEFAULT_RATE_LIMIT_WRITES,
      reads: DEFAULT_RATE_LIMIT_READS,
    })
  })

  test('reads each variable as a whole number of requests', () => {
    expect(parseRecordsRateLimits({ RATE_LIMIT_WRITES: '300', RATE_LIMIT_READS: '2000' })).toEqual({
      writes: 300,
      reads: 2000,
    })
  })

  test('refuses a value that would switch a limit off, naming the variable', () => {
    expect(() => parseRecordsRateLimits({ RATE_LIMIT_WRITES: '0' })).toThrow(/RATE_LIMIT_WRITES/)
    expect(() => parseRecordsRateLimits({ RATE_LIMIT_READS: 'lots' })).toThrow(
      /RATE_LIMIT_READS.*"lots"/
    )
  })
})

describe('resolving at request time', () => {
  test('falls back to the default rather than throw', () => {
    expect(resolveRateLimitWrites({ RATE_LIMIT_WRITES: '-1' })).toBe(120)
    expect(resolveRateLimitReads({ RATE_LIMIT_READS: '45' })).toBe(45)
  })
})
