/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { createIslandQueryClient, retryBusyOnce } from './query-client'

const busy = (retryAfter: unknown): Error =>
  new Error('503', { cause: { status: 503, retryAfter } })

const delayOf = (error: Error): number => {
  const retryDelay = createIslandQueryClient().getDefaultOptions().queries?.retryDelay
  if (typeof retryDelay !== 'function') throw new TypeError('no retry delay')
  return retryDelay(0, error)
}

describe('the query client retry of a busy read', () => {
  test('a wait in seconds is asked again once, after it', () => {
    expect(retryBusyOnce(0, busy('120'))).toBe(true)
    expect(retryBusyOnce(1, busy('120'))).toBe(false)
    expect(delayOf(busy('120'))).toBeGreaterThanOrEqual(120_000)
  })

  test('a wait given as an HTTP date (a proxy) is honoured, never retried sooner', () => {
    const at = new Date(Date.now() + 120_000).toUTCString()
    expect(retryBusyOnce(0, busy(at))).toBe(true)
    expect(delayOf(busy(at))).toBeGreaterThanOrEqual(115_000)
  })

  test('no wait, a past date, a negative or an unreadable value is a fault, not retried', () => {
    for (const value of [undefined, null, '', '0', '-5', 'soon', 'Thu, 01 Jan 2015 00:00:00 GMT'])
      expect(retryBusyOnce(0, busy(value))).toBe(false)
    expect(retryBusyOnce(0, new Error('500', { cause: { status: 500, retryAfter: '5' } }))).toBe(
      false
    )
  })

  test('a wait is capped at an hour', () => {
    expect(delayOf(busy('999999999'))).toBeLessThanOrEqual(3600 * 1250)
  })
})
