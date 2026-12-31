/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  WEBHOOK_RETRY_AFTER_MAX_MS,
  WebhookRetrySchema,
  computeRetryDelay,
  resolveRetryPolicy,
} from './retry'

describe('WebhookRetrySchema', () => {
  const decode = Schema.decodeUnknownSync(WebhookRetrySchema)

  test('accepts valid retry config', () => {
    const result = decode({ maxAttempts: 5 })
    expect(result.maxAttempts).toBe(5)
  })

  test('accepts zero retries (disabled)', () => {
    const result = decode({ maxAttempts: 0 })
    expect(result.maxAttempts).toBe(0)
  })

  test('rejects negative maxAttempts', () => {
    expect(() => decode({ maxAttempts: -1 })).toThrow()
  })

  test('accepts the bound itself: 10 retries', () => {
    expect(decode({ maxAttempts: 10 }).maxAttempts).toBe(10)
  })

  test('rejects more than 10 retries', () => {
    expect(() => decode({ maxAttempts: 11 })).toThrow()
  })

  test.each(['backoff', 'initialDelay', 'maxDelay'])('refuses the removed key %s', (key) => {
    const input: unknown = { maxAttempts: 3, [key]: key === 'backoff' ? 'fixed' : 1000 }
    expect(() =>
      Schema.decodeUnknownSync(WebhookRetrySchema)(input, { onExcessProperty: 'error' })
    ).toThrow(key)
  })
})

describe('resolveRetryPolicy', () => {
  test('three retries when retry is undefined', () => {
    expect(resolveRetryPolicy(undefined)).toEqual({ maxAttempts: 3 })
  })

  test('preserves maxAttempts: 0 (retries disabled)', () => {
    expect(resolveRetryPolicy({ maxAttempts: 0 }).maxAttempts).toBe(0)
  })
})

const delay = (input: {
  readonly retryNumber: number
  readonly httpStatus?: number
  readonly retryAfter?: string
  readonly mode?: 'jitter' | 'max'
  readonly random?: () => number
}): number =>
  computeRetryDelay({
    retryNumber: input.retryNumber,
    httpStatus: input.httpStatus,
    retryAfter: input.retryAfter,
    now: Date.UTC(2026, 10, 25, 10, 0, 0),
    mode: input.mode ?? 'jitter',
    random: input.random ?? (() => 0.5),
  })

describe('computeRetryDelay', () => {
  test('the whole bound in max mode: 1 s, 2 s, 4 s, then capped at 60 s', () => {
    expect([1, 2, 3, 7, 12].map((retryNumber) => delay({ retryNumber, mode: 'max' }))).toEqual([
      1000, 2000, 4000, 60_000, 60_000,
    ])
  })

  test('a random share of the bound otherwise', () => {
    expect(delay({ retryNumber: 1 })).toBe(500)
    expect(delay({ retryNumber: 3, random: () => 0.25 })).toBe(1000)
    expect(delay({ retryNumber: 2, random: () => 0 })).toBe(0)
  })

  test('a 429 or 503 Retry-After replaces the curve', () => {
    expect(delay({ retryNumber: 1, httpStatus: 503, retryAfter: '3', mode: 'max' })).toBe(3000)
    expect(delay({ retryNumber: 4, httpStatus: 429, retryAfter: '1' })).toBe(1000)
    expect(
      delay({ retryNumber: 1, httpStatus: 503, retryAfter: 'Wed, 25 Nov 2026 10:00:05 GMT' })
    ).toBe(5000)
  })

  test('a Retry-After longer than one hour is clamped to one hour', () => {
    expect(delay({ retryNumber: 1, httpStatus: 429, retryAfter: '7200' })).toBe(
      WEBHOOK_RETRY_AFTER_MAX_MS
    )
  })

  test('a Retry-After on another status, or one that does not read, follows the curve', () => {
    expect(delay({ retryNumber: 1, httpStatus: 500, retryAfter: '30', mode: 'max' })).toBe(1000)
    expect(delay({ retryNumber: 2, httpStatus: 503, retryAfter: 'soon', mode: 'max' })).toBe(2000)
    expect(delay({ retryNumber: 2, httpStatus: undefined, retryAfter: '9', mode: 'max' })).toBe(
      2000
    )
  })
})
