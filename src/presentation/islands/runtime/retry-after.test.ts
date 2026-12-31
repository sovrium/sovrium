/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { busySeconds, MAX_READ_WAIT_S, retryAfterSeconds } from './retry-after'

describe('retryAfterSeconds', () => {
  test('reads a number of seconds, rounded up', () => {
    expect(retryAfterSeconds('120', MAX_READ_WAIT_S)).toBe(120)
    expect(retryAfterSeconds('1.2', MAX_READ_WAIT_S)).toBe(2)
  })

  test('reads an HTTP date as the seconds left until it', () => {
    const inNinety = new Date(Date.now() + 90_000).toUTCString()
    const seconds = retryAfterSeconds(inNinety, MAX_READ_WAIT_S)
    // An HTTP date has whole seconds: up to one is lost to its rounding.
    expect(seconds).toBeGreaterThanOrEqual(89)
    expect(seconds).toBeLessThanOrEqual(90)
  })

  test('asks for no wait when the value is absent, unreadable, negative or already passed', () => {
    expect(retryAfterSeconds(undefined, MAX_READ_WAIT_S)).toBe(0)
    expect(retryAfterSeconds(null, MAX_READ_WAIT_S)).toBe(0)
    expect(retryAfterSeconds('soon', MAX_READ_WAIT_S)).toBe(0)
    expect(retryAfterSeconds('-5', MAX_READ_WAIT_S)).toBe(0)
    expect(retryAfterSeconds(new Date(Date.now() - 60_000).toUTCString(), 60)).toBe(0)
  })

  test('never waits past its cap, a read’s or a write’s', () => {
    expect(retryAfterSeconds('86400000', MAX_READ_WAIT_S)).toBe(MAX_READ_WAIT_S)
    expect(retryAfterSeconds('600', 60)).toBe(60)
  })
})

/** A read refused with `status`, carrying the `Retry-After` it was given. */
const failed = (status: number, retryAfter: unknown) =>
  new Error('read refused', { cause: { status, retryAfter } })

describe('busySeconds', () => {
  test('reads the wait of a busy answer, a number of seconds or a date', () => {
    expect(busySeconds(failed(503, '120'))).toBe(120)
    expect(busySeconds(failed(503, new Date(Date.now() + 30_000).toUTCString()))).toBeGreaterThan(
      28
    )
  })

  test('a 503 asking for no wait, and any other status, is not a busy answer', () => {
    expect(busySeconds(failed(503, null))).toBe(0)
    expect(busySeconds(failed(503, '-1'))).toBe(0)
    expect(busySeconds(failed(429, '30'))).toBe(0)
    expect(busySeconds(undefined)).toBe(0)
  })
})
