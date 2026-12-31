/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_API_IP_RATE_LIMIT,
  parseApiIpRateLimit,
  resolveApiIpRateLimit,
} from './api-ip-rate-limit'

const read = (value: string | undefined) => parseApiIpRateLimit({ API_IP_RATE_LIMIT: value })

describe('parseApiIpRateLimit', () => {
  test('unset, empty or blank is 1200', () => {
    expect(DEFAULT_API_IP_RATE_LIMIT).toBe(1200)
    expect(parseApiIpRateLimit({})).toBe(1200)
    expect(read('')).toBe(1200)
    expect(read('   ')).toBe(1200)
  })

  test('accepts a whole number above zero', () => {
    expect(read('1')).toBe(1)
    expect(read(' 30 ')).toBe(30)
    expect(read('50000')).toBe(50_000)
  })

  test.each(['0', '-5', '1.5', '5000/min', 'Infinity', 'abc'])(
    'refuses %p, naming the variable and the value',
    (value) => {
      expect(() => read(value)).toThrow(
        `API_IP_RATE_LIMIT must be a whole number of requests above zero; "${value}" is not one.`
      )
    }
  )
})

describe('resolveApiIpRateLimit', () => {
  test('answers the value when valid, and the default when unset or invalid, never throwing', () => {
    expect(resolveApiIpRateLimit({ API_IP_RATE_LIMIT: '30' })).toBe(30)
    expect(resolveApiIpRateLimit({})).toBe(1200)
    expect(resolveApiIpRateLimit({ API_IP_RATE_LIMIT: '0' })).toBe(1200)
  })
})
