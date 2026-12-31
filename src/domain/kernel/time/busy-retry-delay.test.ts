/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  BUSY_RETRY_CEILING_MS,
  BUSY_RETRY_FLOOR_MS,
  backoffMs,
  busyRetryDelayMs,
  isBusyStatus,
  parseRetryAfterMs,
} from './busy-retry-delay'

const NOW = Date.parse('2026-10-11T12:00:00Z')
const FAR = NOW + 10 * 60 * 1000
const noJitter = () => 0

describe('isBusyStatus', () => {
  test('429 and 503 are busy; every other answer is an answer', () => {
    expect(isBusyStatus(429)).toBe(true)
    expect(isBusyStatus(503)).toBe(true)
    expect([200, 401, 404, 500, 502].some(isBusyStatus)).toBe(false)
  })
})

describe('parseRetryAfterMs', () => {
  test('reads whole seconds', () => {
    expect(parseRetryAfterMs('5', NOW)).toBe(5000)
    expect(parseRetryAfterMs(' 0 ', NOW)).toBe(0)
  })

  test('reads an HTTP date as the time left until it', () => {
    const inSix = new Date(NOW + 6000).toUTCString()
    expect(parseRetryAfterMs(inSix, NOW)).toBe(6000)
  })

  test('a date already past asks for no wait', () => {
    expect(parseRetryAfterMs(new Date(NOW - 60_000).toUTCString(), NOW)).toBe(0)
  })

  test('an absent or unreadable header asks for nothing', () => {
    expect(parseRetryAfterMs(undefined, NOW)).toBeUndefined()
    expect(parseRetryAfterMs('', NOW)).toBeUndefined()
    expect(parseRetryAfterMs('soon', NOW)).toBeUndefined()
    expect(parseRetryAfterMs('-3', NOW)).toBeUndefined()
    expect(parseRetryAfterMs('1.5', NOW)).toBeUndefined()
  })
})

describe('backoffMs', () => {
  test('2, 4, 8, 16, then 30 seconds at most', () => {
    expect([1, 2, 3, 4, 5, 6, 12].map(backoffMs)).toEqual([
      2000, 4000, 8000, 16_000, 30_000, 30_000, 30_000,
    ])
  })

  test('a streak below one reads as the first refusal', () => {
    expect(backoffMs(0)).toBe(BUSY_RETRY_FLOOR_MS)
  })
})

const delay = (overrides: Partial<Parameters<typeof busyRetryDelayMs>[0]>) =>
  busyRetryDelayMs({
    retryAfter: undefined,
    streak: 1,
    now: NOW,
    deadline: FAR,
    random: noJitter,
    ...overrides,
  })

describe('busyRetryDelayMs', () => {
  test('honours Retry-After in seconds, never shortened', () => {
    expect(delay({ retryAfter: '5' })).toBe(5000)
    expect(delay({ retryAfter: '45', streak: 1 })).toBe(45_000)
  })

  test('honours Retry-After as an HTTP date', () => {
    expect(delay({ retryAfter: new Date(NOW + 7000).toUTCString() })).toBe(7000)
  })

  test('Retry-After overrides the doubling', () => {
    expect(delay({ retryAfter: '3', streak: 5 })).toBe(3000)
  })

  test('without Retry-After, doubles from 2 seconds up to 30', () => {
    expect([1, 2, 3, 4, 5, 9].map((streak) => delay({ streak }))).toEqual([
      2000,
      4000,
      8000,
      16_000,
      BUSY_RETRY_CEILING_MS,
      BUSY_RETRY_CEILING_MS,
    ])
  })

  test('never waits less than 2 seconds', () => {
    expect(delay({ retryAfter: '0' })).toBe(BUSY_RETRY_FLOOR_MS)
    expect(delay({ retryAfter: '1' })).toBe(BUSY_RETRY_FLOOR_MS)
    expect(delay({ retryAfter: new Date(NOW - 1000).toUTCString() })).toBe(BUSY_RETRY_FLOOR_MS)
  })

  test('adds up to a quarter more at random, never less', () => {
    expect(delay({ streak: 2, random: () => 0.5 })).toBe(4500)
    expect(delay({ retryAfter: '8', random: () => 0.999_999 })).toBe(10_000)
    expect(delay({ streak: 2, random: () => -1 })).toBe(4000)
    expect(delay({ streak: 2, random: () => 7 })).toBe(5000)
  })

  test('never waits past the deadline', () => {
    expect(delay({ streak: 5, deadline: NOW + 1200 })).toBe(1200)
    expect(delay({ retryAfter: '120', deadline: NOW + 9000 })).toBe(9000)
  })

  test('waits nothing once the deadline is reached or past', () => {
    expect(delay({ deadline: NOW })).toBe(0)
    expect(delay({ deadline: NOW - 5000 })).toBe(0)
  })
})
