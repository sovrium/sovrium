/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  RETRY_BASE_DELAY_MS,
  RETRY_MAX_DELAY_MS,
  retryDelayBoundMs,
  retryDelayMs,
} from './retry-backoff'

/** A random source that fails the test if it is read. */
const never = (): number => {
  throw new Error('read')
}

describe('retryDelayBoundMs', () => {
  test('doubles from one second, retry by retry', () => {
    expect([1, 2, 3, 4, 5, 6].map(retryDelayBoundMs)).toEqual([
      1000, 2000, 4000, 8000, 16_000, 32_000,
    ])
  })

  test('stops at sixty seconds', () => {
    expect(retryDelayBoundMs(7)).toBe(RETRY_MAX_DELAY_MS)
    expect(retryDelayBoundMs(50)).toBe(RETRY_MAX_DELAY_MS)
    expect(retryDelayBoundMs(5000)).toBe(RETRY_MAX_DELAY_MS)
  })

  test('a retry number below one reads as the first retry', () => {
    expect(retryDelayBoundMs(0)).toBe(RETRY_BASE_DELAY_MS)
  })
})

describe('retryDelayMs', () => {
  test('jitter takes the random share of the bound', () => {
    expect(retryDelayMs(1, 'jitter', () => 0)).toBe(0)
    expect(retryDelayMs(1, 'jitter', () => 0.5)).toBe(500)
    expect(retryDelayMs(3, 'jitter', () => 0.25)).toBe(1000)
    expect(retryDelayMs(10, 'jitter', () => 0.5)).toBe(30_000)
  })

  test('jitter never leaves [0, bound], whatever the source returns', () => {
    expect(retryDelayMs(2, 'jitter', () => 1.7)).toBe(2000)
    expect(retryDelayMs(2, 'jitter', () => -3)).toBe(0)
  })

  test('max waits the whole bound and never reads the source', () => {
    expect(retryDelayMs(1, 'max', never)).toBe(1000)
    expect(retryDelayMs(2, 'max', never)).toBe(2000)
    expect(retryDelayMs(9, 'max', never)).toBe(60_000)
  })
})
