/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_RATE_LIMIT_WINDOW_SECONDS,
  parseRateLimitWindowSeconds,
  resolveRateLimitWindowSeconds,
} from './rate-limit-window'

const read = (value: string | undefined) =>
  parseRateLimitWindowSeconds({ RATE_LIMIT_WINDOW_SECONDS: value })

describe('parseRateLimitWindowSeconds', () => {
  test('unset, empty or blank is 60 seconds', () => {
    expect(DEFAULT_RATE_LIMIT_WINDOW_SECONDS).toBe(60)
    expect(parseRateLimitWindowSeconds({})).toBe(60)
    expect(read('')).toBe(60)
    expect(read('   ')).toBe(60)
  })

  test('accepts a whole number of seconds above zero', () => {
    expect(read('1')).toBe(1)
    expect(read(' 5 ')).toBe(5)
    expect(read('3600')).toBe(3600)
  })

  test.each(['0', '-5', '1.5', '60s', 'Infinity', 'abc'])(
    'refuses %p, naming the variable and the value',
    (value) => {
      expect(() => read(value)).toThrow(
        `RATE_LIMIT_WINDOW_SECONDS must be a whole number of seconds above zero; "${value}" is not one.`
      )
    }
  )
})

describe('resolveRateLimitWindowSeconds', () => {
  test('answers the value when valid, and 60 when unset or invalid, never NaN or zero', () => {
    expect(resolveRateLimitWindowSeconds({ RATE_LIMIT_WINDOW_SECONDS: '5' })).toBe(5)
    expect(resolveRateLimitWindowSeconds({})).toBe(60)
    expect(resolveRateLimitWindowSeconds({ RATE_LIMIT_WINDOW_SECONDS: '0' })).toBe(60)
    expect(resolveRateLimitWindowSeconds({ RATE_LIMIT_WINDOW_SECONDS: 'abc' })).toBe(60)
  })
})
