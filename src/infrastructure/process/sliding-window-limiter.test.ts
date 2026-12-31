/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Window arithmetic for the shared sliding-window limiter.
 *
 * The clock is injected rather than driven by Effect's `TestClock`: these are
 * synchronous, non-Effect functions called from Hono middleware and from a
 * fire-and-forget telemetry hook, so the `now?` parameter IS the deterministic
 * seam. Wrapping them in Effect purely to reach `TestClock` would add a
 * runtime to call sites that have none.
 *
 * Every assertion below pins behaviour that a limiter folded onto this
 * primitive depends on — in particular the boundary rule (`now - t < windowMs`,
 * strictly less-than), the `>=` ceiling comparison, and the two `Retry-After`
 * floors (0 for callers that read the number, 1 for callers that emit it as an
 * RFC 7231 header).
 */

import { describe, expect, test } from 'bun:test'
import { createSlidingWindowLimiter, resetRateLimitersForTests } from './sliding-window-limiter'

const CONFIG = { windowMs: 1000, maxRequests: 3 } as const
const T0 = 1_000_000

describe('createSlidingWindowLimiter', () => {
  test('isolates state between instances', () => {
    const a = createSlidingWindowLimiter()
    const b = createSlidingWindowLimiter()

    a.record('k', CONFIG, T0)

    expect(a.getRecent('k', CONFIG.windowMs, T0)).toHaveLength(1)
    expect(b.getRecent('k', CONFIG.windowMs, T0)).toHaveLength(0)
  })

  test('isolates state between keys', () => {
    const limiter = createSlidingWindowLimiter()

    limiter.record('alice', CONFIG, T0)
    limiter.record('alice', CONFIG, T0)

    expect(limiter.getRecent('alice', CONFIG.windowMs, T0)).toHaveLength(2)
    expect(limiter.getRecent('bob', CONFIG.windowMs, T0)).toHaveLength(0)
  })

  test('reports exceeded only once the count REACHES maxRequests', () => {
    const limiter = createSlidingWindowLimiter()

    expect(limiter.isExceeded('k', CONFIG, T0)).toBe(false)
    limiter.record('k', CONFIG, T0)
    limiter.record('k', CONFIG, T0)
    expect(limiter.isExceeded('k', CONFIG, T0)).toBe(false)

    limiter.record('k', CONFIG, T0)
    expect(limiter.isExceeded('k', CONFIG, T0)).toBe(true)
  })

  test('drops a timestamp exactly AT the window edge (strict less-than)', () => {
    const limiter = createSlidingWindowLimiter()
    limiter.record('k', CONFIG, T0)

    // 999 ms later the entry is still in-window; at exactly 1000 ms it is not.
    expect(limiter.getRecent('k', CONFIG.windowMs, T0 + 999)).toHaveLength(1)
    expect(limiter.getRecent('k', CONFIG.windowMs, T0 + 1000)).toHaveLength(0)
  })

  test('frees budget as the window slides rather than resetting in bulk', () => {
    const limiter = createSlidingWindowLimiter()

    limiter.record('k', CONFIG, T0)
    limiter.record('k', CONFIG, T0 + 400)
    limiter.record('k', CONFIG, T0 + 800)
    expect(limiter.isExceeded('k', CONFIG, T0 + 800)).toBe(true)

    // Only the first timestamp has aged out — one slot back, not three.
    expect(limiter.isExceeded('k', CONFIG, T0 + 1000)).toBe(false)
    expect(limiter.getRecent('k', CONFIG.windowMs, T0 + 1000)).toHaveLength(2)
  })

  test('record returns the pruned history including the new timestamp', () => {
    const limiter = createSlidingWindowLimiter()

    limiter.record('k', CONFIG, T0)
    const updated = limiter.record('k', CONFIG, T0 + 1500)

    // The T0 entry aged out, so the returned history is the new entry alone.
    expect(updated).toEqual([T0 + 1500])
  })

  describe('getRetryAfter', () => {
    test('counts whole seconds until the OLDEST in-window entry expires', () => {
      const limiter = createSlidingWindowLimiter()
      limiter.record('k', { windowMs: 60_000, maxRequests: 1 }, T0)
      limiter.record('k', { windowMs: 60_000, maxRequests: 1 }, T0 + 30_000)

      // Oldest expires at T0 + 60_000; from T0 + 30_000 that is 30 s away.
      expect(limiter.getRetryAfter('k', 60_000, { now: T0 + 30_000 })).toBe(30)
    })

    test('rounds a partial second UP', () => {
      const limiter = createSlidingWindowLimiter()
      limiter.record('k', CONFIG, T0)

      // 1 ms of wait must not report as 0 whole seconds.
      expect(limiter.getRetryAfter('k', CONFIG.windowMs, { now: T0 + 999 })).toBe(1)
    })

    test('returns 0 by default when no history is in the window', () => {
      const limiter = createSlidingWindowLimiter()

      expect(limiter.getRetryAfter('k', CONFIG.windowMs, { now: T0 })).toBe(0)
    })

    test('honours the RFC 7231 positive-integer floor when asked', () => {
      const limiter = createSlidingWindowLimiter()

      // Empty window, and a just-expired entry, both floor at 1 for a header.
      expect(limiter.getRetryAfter('k', CONFIG.windowMs, { now: T0, minSeconds: 1 })).toBe(1)
      limiter.record('k', CONFIG, T0)
      expect(limiter.getRetryAfter('k', CONFIG.windowMs, { now: T0 + 1000, minSeconds: 1 })).toBe(1)
    })
  })

  describe('consume', () => {
    test('records accepted attempts and counts them', () => {
      const limiter = createSlidingWindowLimiter()

      expect(limiter.consume('k', CONFIG, T0)).toEqual({ limited: false, retryAfter: 0, count: 1 })
      expect(limiter.consume('k', CONFIG, T0 + 10)).toEqual({
        limited: false,
        retryAfter: 0,
        count: 2,
      })
    })

    test('refuses at the ceiling without recording the refused attempt', () => {
      const limiter = createSlidingWindowLimiter()
      limiter.consume('k', CONFIG, T0)
      limiter.consume('k', CONFIG, T0)
      limiter.consume('k', CONFIG, T0)

      const refused = limiter.consume('k', CONFIG, T0 + 400)

      expect(refused).toEqual({ limited: true, retryAfter: 1, count: 3 })
      expect(limiter.getRecent('k', CONFIG.windowMs, T0 + 400)).toHaveLength(3)
    })

    test('floors Retry-After at 1 second and rounds up otherwise', () => {
      const limiter = createSlidingWindowLimiter()
      const long = { windowMs: 60_000, maxRequests: 1 } as const
      limiter.consume('k', long, T0)

      expect(limiter.consume('k', long, T0 + 30_500).retryAfter).toBe(30)
      expect(limiter.consume('k', long, T0 + 59_999).retryAfter).toBe(1)
    })

    test('accepts again once the window has passed', () => {
      const limiter = createSlidingWindowLimiter()
      const one = { windowMs: 1000, maxRequests: 1 } as const
      limiter.consume('k', one, T0)

      expect(limiter.consume('k', one, T0 + 1000).limited).toBe(false)
    })
  })

  test('clear drops all history across every key', () => {
    const limiter = createSlidingWindowLimiter()
    limiter.record('a', CONFIG, T0)
    limiter.record('b', CONFIG, T0)

    limiter.clear()

    expect(limiter.getRecent('a', CONFIG.windowMs, T0)).toHaveLength(0)
    expect(limiter.getRecent('b', CONFIG.windowMs, T0)).toHaveLength(0)
  })

  test('forget drops one key and leaves the others', () => {
    const limiter = createSlidingWindowLimiter()
    limiter.record('a', CONFIG, T0)
    limiter.record('b', CONFIG, T0)

    limiter.forget('a')

    expect(limiter.getRecent('a', CONFIG.windowMs, T0)).toHaveLength(0)
    expect(limiter.getRecent('b', CONFIG.windowMs, T0)).toHaveLength(1)
  })

  test('falls back to the real clock when no override is given', () => {
    const limiter = createSlidingWindowLimiter()

    limiter.record('k', CONFIG)

    expect(limiter.getRecent('k', CONFIG.windowMs)).toHaveLength(1)
  })

  test('prune forgets only the keys with no request left in the window', () => {
    const limiter = createSlidingWindowLimiter()

    limiter.record('gone', CONFIG, T0)
    limiter.record('kept', CONFIG, T0)
    // Still inside the first window, so the record's own sweep is not due yet.
    limiter.record('kept', CONFIG, T0 + CONFIG.windowMs - 1)

    expect(limiter.size()).toBe(2)
    expect(limiter.prune(CONFIG.windowMs, T0 + CONFIG.windowMs)).toBe(1)
    expect(limiter.size()).toBe(1)
    expect(limiter.getRecent('kept', CONFIG.windowMs, T0 + CONFIG.windowMs)).toHaveLength(1)
    expect(limiter.prune(CONFIG.windowMs, T0 + 2 * CONFIG.windowMs)).toBe(1)
    expect(limiter.size()).toBe(0)
  })

  describe('self-sweep', () => {
    test('record forgets stale keys once a full window has passed since the last sweep', () => {
      const limiter = createSlidingWindowLimiter()

      // One key per "address", each sent once: the shape of an address-rotating flood.
      Array.from({ length: 50 }, (_, index) => limiter.consume(`ip-${index}`, CONFIG, T0))
      expect(limiter.size()).toBe(50)

      limiter.consume('late', CONFIG, T0 + CONFIG.windowMs)

      expect(limiter.size()).toBe(1)
      expect(limiter.getRecent('late', CONFIG.windowMs, T0 + CONFIG.windowMs)).toHaveLength(1)
    })

    test('does not sweep more than once per window', () => {
      const limiter = createSlidingWindowLimiter()

      limiter.record('first', CONFIG, T0)
      limiter.record('a', CONFIG, T0 + 1)
      // Sweep due: `first` goes, `a` is one millisecond short of stale and stays.
      limiter.record('sweeper', CONFIG, T0 + CONFIG.windowMs)
      expect(limiter.size()).toBe(2)

      // `a` is stale now, but the last sweep was less than a window ago.
      limiter.record('b', CONFIG, T0 + CONFIG.windowMs + 1)
      expect(limiter.size()).toBe(3)
    })

    test('keeps a key another, longer window still counts', () => {
      const limiter = createSlidingWindowLimiter()
      const DAY = { windowMs: 10 * CONFIG.windowMs, maxRequests: 5 } as const

      limiter.record('long', DAY, T0)
      limiter.record('short', CONFIG, T0)
      limiter.record('trigger', CONFIG, T0 + 2 * CONFIG.windowMs)

      // Both older than the short window, neither older than the long one.
      expect(limiter.size()).toBe(3)
      expect(limiter.getRecent('long', DAY.windowMs, T0 + 2 * CONFIG.windowMs)).toHaveLength(1)
    })

    test('never changes a decision: a swept key reads exactly as an expired one', () => {
      const swept = createSlidingWindowLimiter()
      const kept = createSlidingWindowLimiter()
      const later = T0 + CONFIG.windowMs

      Array.from({ length: CONFIG.maxRequests }, () => swept.consume('k', CONFIG, T0))
      Array.from({ length: CONFIG.maxRequests }, () => kept.consume('k', CONFIG, T0))
      swept.consume('other', CONFIG, later)

      expect(swept.consume('k', CONFIG, later)).toEqual(kept.consume('k', CONFIG, later))
    })
  })
})

describe('resetRateLimitersForTests', () => {
  test('drops the history of every limiter built so far', () => {
    const first = createSlidingWindowLimiter()
    const second = createSlidingWindowLimiter()
    first.record('a', CONFIG, 1000)
    second.record('b', CONFIG, 1000)

    resetRateLimitersForTests()

    expect(first.size()).toBe(0)
    expect(second.size()).toBe(0)
    expect(first.consume('a', CONFIG, 1000).count).toBe(1)
  })
})

describe('release', () => {
  const config = { windowMs: 60_000, maxRequests: 10 }

  test('removes at most the given number of timestamps of that instant, and no other', () => {
    const limiter = createSlidingWindowLimiter()
    limiter.record('k', config, 1000)
    limiter.record('k', config, 2000)
    limiter.record('k', config, 2000)
    expect(limiter.release('k', 2000, 5)).toBe(2)
    expect(limiter.getRecent('k', config.windowMs, 2000)).toEqual([1000])
  })

  test('releases nothing for an unknown key, a non-positive count, or a pruned instant', () => {
    const limiter = createSlidingWindowLimiter()
    expect(limiter.release('none', 1, 3)).toBe(0)
    limiter.record('k', config, 1000)
    expect(limiter.release('k', 1000, 0)).toBe(0)
    expect(limiter.release('k', 999, 1)).toBe(0)
    expect(limiter.getRecent('k', config.windowMs, 1000)).toEqual([1000])
  })
})
