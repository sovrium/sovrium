/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { beforeEach, describe, expect, test } from 'bun:test'
import {
  publishPageCacheOccupancy,
  readPageCacheStats,
  recordPageCacheOutcome,
  resetPageCacheStatsAtBoot,
} from './page-cache-telemetry'

beforeEach(() => {
  resetPageCacheStatsAtBoot()
})

describe('readPageCacheStats', () => {
  test('starts empty: zero counters and a null hit rate', () => {
    const stats = readPageCacheStats()

    expect(stats.hits).toBe(0)
    expect(stats.misses).toBe(0)
    expect(stats.bypasses).toBe(0)
    expect(stats.entries).toBe(0)
    expect(stats.bytes).toBe(0)
    // No cacheable render has happened, so there is no rate to report. A `0`
    // here would describe a cache that keeps failing rather than one that was
    // never consulted.
    expect(stats.hitRate).toBeNull()
  })

  test('EXCLUDES bypasses from the hit-rate denominator', () => {
    // The one arithmetic decision in this panel. A site serving mostly dynamic
    // pages racks up bypasses the cache was never offered; folding them into
    // the denominator would report a 3% hit rate on a cache that hit every
    // single time it was actually consulted.
    recordPageCacheOutcome('hit')
    recordPageCacheOutcome('hit')
    recordPageCacheOutcome('hit')
    for (let i = 0; i < 97; i += 1) recordPageCacheOutcome('bypass')

    const stats = readPageCacheStats()
    expect(stats.hits).toBe(3)
    expect(stats.bypasses).toBe(97)
    expect(stats.hitRate).toBe(1)
  })

  test('computes hits / (hits + misses), rounded to three decimals', () => {
    recordPageCacheOutcome('hit')
    recordPageCacheOutcome('hit')
    recordPageCacheOutcome('miss')

    expect(readPageCacheStats().hitRate).toBe(0.667)
  })

  test('a cache that never hits reports 0, not null', () => {
    // The distinction the nullable field exists to draw: `0` is a measured
    // failure to hit, `null` is an absence of measurement.
    recordPageCacheOutcome('miss')
    recordPageCacheOutcome('miss')

    expect(readPageCacheStats().hitRate).toBe(0)
  })

  test('reports the live ECO_PAGE_CACHE_MAX_MB budget in bytes', () => {
    const previous = process.env['ECO_PAGE_CACHE_MAX_MB']
    process.env['ECO_PAGE_CACHE_MAX_MB'] = '2'
    try {
      expect(readPageCacheStats().budgetBytes).toBe(2 * 1024 * 1024)
    } finally {
      if (previous === undefined) {
        delete process.env['ECO_PAGE_CACHE_MAX_MB']
      } else {
        process.env['ECO_PAGE_CACHE_MAX_MB'] = previous
      }
    }
  })
})

describe('resetPageCacheStatsAtBoot', () => {
  test('clears counters and the occupancy mirror alike', () => {
    recordPageCacheOutcome('hit')
    publishPageCacheOccupancy({ entries: 4, bytes: 8192 })

    resetPageCacheStatsAtBoot()

    const stats = readPageCacheStats()
    expect(stats.hits).toBe(0)
    expect(stats.hitRate).toBeNull()
    // The occupancy mirror resets too: the E2E harness clears the real cache on
    // boot, so a surviving mirror would report entries the new server does not
    // hold — a plausible number describing a store that no longer exists.
    expect(stats.entries).toBe(0)
    expect(stats.bytes).toBe(0)
  })
})
