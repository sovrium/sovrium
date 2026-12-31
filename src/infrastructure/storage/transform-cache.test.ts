/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  clearTransformCache,
  evictTransformCacheForKey,
  getCachedTransform as getAt,
  resolveTransformCacheTtlMs,
  setCachedTransform as setAt,
  type CachedTransform,
} from './transform-cache'

/** The instant every size-and-order test runs at: no entry is ever expired there. */
const NOW = 1_000_000_000

/** The default ten-minute lifetime, in milliseconds. */
const TEN_MINUTES_MS = 600_000

/** Read at {@link NOW}, under the default lifetime. */
const getCachedTransform = (key: string): CachedTransform | undefined =>
  getAt(key, { now: NOW, ttlMs: TEN_MINUTES_MS })

/** Keep a variant made at {@link NOW}. */
const setCachedTransform = (key: string, value: CachedTransform): void => setAt(key, value, NOW)

/**
 * The transform cache's byte budget. The E2E over it asserts only that 20
 * successive transforms under a 1 MB cap all return 200; it cannot see WHICH
 * entry was evicted. This file pins the rest: LRU promotion,
 * byte-rather-than-count accounting, the refusal of an over-budget entry, exact
 * prefix eviction.
 *
 * Two structural facts shape how the tests are written:
 *
 * 1. **The cache is a process-global module singleton.** `createTransformCache`
 *    is not exported, so there is no injectable instance and no reset hook. The
 *    only removal primitive is `evictTransformCacheForKey`, so every key a test
 *    inserts is registered in {@link usedStorageKeys} through the `derivedKey` /
 *    `bareKey` helpers and evicted in `afterEach`. Skipping that helper would
 *    leak bytes into the next test's budget.
 *
 * 2. **The budget is re-read from `process.env` on EVERY `set`**, not captured at
 *    construction (`resolveMaxBytes` is called inside `set`). So the env var is
 *    assigned in `beforeEach` and restored in `afterEach`, and one test pins the
 *    re-read itself.
 *
 * Sizes are chosen against a 1 MB budget so each assertion has exactly one
 * arithmetic reading; see the constants below.
 */

/** One megabyte, the unit `STORAGE_TRANSFORM_CACHE_MAX_SIZE` is expressed in. */
const MB = 1024 * 1024

/** The budget every test runs under unless it overrides the env var itself. */
const TEST_BUDGET_MB = '1'

/** `TEST_BUDGET_MB` in bytes — 1_048_576. */
const TEST_BUDGET_BYTES = MB

const ENV_VAR = 'STORAGE_TRANSFORM_CACHE_MAX_SIZE'

/** The ambient value, restored after every test so the suite leaves no trace. */
const originalBudget = process.env[ENV_VAR]

/** Storage keys touched by the running test, evicted in `afterEach`. */
const usedStorageKeys = new Set<string>()

const setBudget = (value: string | undefined): void => {
  if (value === undefined) {
    delete process.env[ENV_VAR]
    return
  }
  process.env[ENV_VAR] = value
}

/**
 * Build a composite cache key of the real production shape
 * (`<storageKey>|<params>`, per `buildTransformCacheKey`) and register its
 * storage key for teardown.
 */
const derivedKey = (storageKey: string, variant: string): string => {
  usedStorageKeys.add(storageKey)
  return `${storageKey}|${variant}`
}

/**
 * Build a cache key that IS the bare storage key, with no `|` separator. The
 * eviction predicate accepts this shape by exact equality, so it needs its own
 * coverage.
 */
const bareKey = (storageKey: string): string => {
  usedStorageKeys.add(storageKey)
  return storageKey
}

/** A cached value of exactly `size` bytes. */
const entry = (size: number, etag = `"${size}"`): CachedTransform => ({
  bytes: new Uint8Array(size),
  contentType: 'image/webp',
  etag,
})

/** True when the key is currently cached. NOTE: this promotes it to MRU. */
const isCached = (key: string): boolean => getCachedTransform(key) !== undefined

/**
 * Total bytes currently held for the given keys. Only meaningful because
 * `afterEach` guarantees the cache holds nothing else.
 *
 * Probing promotes every hit to most-recently-used, which reorders the LRU
 * chain — harmless for a byte total (an order-independent quantity), but it is
 * why order assertions never call this helper mid-sequence.
 */
const totalBytesOf = (keys: readonly string[]): number =>
  keys.reduce((sum, key) => sum + (getCachedTransform(key)?.bytes.byteLength ?? 0), 0)

beforeEach(() => {
  setBudget(TEST_BUDGET_MB)
})

afterEach(() => {
  usedStorageKeys.forEach((storageKey) => evictTransformCacheForKey(storageKey))
  usedStorageKeys.clear()
  setBudget(originalBudget)
})

describe('get / set round-trip', () => {
  test('a miss returns undefined — the documented empty value, not null', () => {
    expect(getCachedTransform(derivedKey('absent.jpg', 'w=100'))).toBeUndefined()
  })

  test('a stored transform round-trips its bytes, content type and etag', () => {
    const key = derivedKey('photo.jpg', 'w=100|fmt=webp')
    const value: CachedTransform = {
      bytes: Uint8Array.from([1, 2, 3, 4]),
      contentType: 'image/avif',
      etag: '"deadbeef"',
    }

    setCachedTransform(key, value)
    const hit = getCachedTransform(key)

    expect(hit).toBeDefined()
    expect(hit?.contentType).toBe('image/avif')
    expect(hit?.etag).toBe('"deadbeef"')
    expect([...(hit?.bytes ?? [])]).toEqual([1, 2, 3, 4])
  })

  test('two variants of the same storage key are independent entries', () => {
    const small = derivedKey('photo.jpg', 'w=100')
    const large = derivedKey('photo.jpg', 'w=800')

    setCachedTransform(small, entry(1000, '"small"'))
    setCachedTransform(large, entry(2000, '"large"'))

    expect(getCachedTransform(small)?.etag).toBe('"small"')
    expect(getCachedTransform(large)?.etag).toBe('"large"')
  })
})

describe('LRU ordering', () => {
  /**
   * Three 300 KB entries sit at 900 KB under the 1 MB budget; a fourth pushes
   * the total to 1.2 MB and forces exactly one eviction. Which one leaves is
   * the entire question, so these two tests are deliberately a matched pair —
   * the second is the control that proves the first measured PROMOTION rather
   * than the accident of a particular insertion order.
   */
  const THIRD_OF_BUDGET = 300_000

  test('a hit promotes, so the oldest UNTOUCHED entry is evicted', () => {
    const a = derivedKey('a.jpg', 'w=1')
    const b = derivedKey('b.jpg', 'w=1')
    const c = derivedKey('c.jpg', 'w=1')
    const d = derivedKey('d.jpg', 'w=1')

    setCachedTransform(a, entry(THIRD_OF_BUDGET))
    setCachedTransform(b, entry(THIRD_OF_BUDGET))
    setCachedTransform(c, entry(THIRD_OF_BUDGET))

    // Touch the oldest entry — it must no longer be the eviction candidate.
    expect(isCached(a)).toBe(true)

    setCachedTransform(d, entry(THIRD_OF_BUDGET))

    expect(isCached(b)).toBe(false)
    expect(isCached(a)).toBe(true)
    expect(isCached(c)).toBe(true)
    expect(isCached(d)).toBe(true)
  })

  test('with no hit, plain insertion order decides the victim', () => {
    const a = derivedKey('a.jpg', 'w=1')
    const b = derivedKey('b.jpg', 'w=1')
    const c = derivedKey('c.jpg', 'w=1')
    const d = derivedKey('d.jpg', 'w=1')

    setCachedTransform(a, entry(THIRD_OF_BUDGET))
    setCachedTransform(b, entry(THIRD_OF_BUDGET))
    setCachedTransform(c, entry(THIRD_OF_BUDGET))
    setCachedTransform(d, entry(THIRD_OF_BUDGET))

    expect(isCached(a)).toBe(false)
    expect(isCached(b)).toBe(true)
    expect(isCached(c)).toBe(true)
    expect(isCached(d)).toBe(true)
  })

  test('overwriting a key also promotes it to most-recently-used', () => {
    const a = derivedKey('a.jpg', 'w=1')
    const b = derivedKey('b.jpg', 'w=1')
    const c = derivedKey('c.jpg', 'w=1')

    setCachedTransform(a, entry(400_000))
    setCachedTransform(b, entry(400_000))
    // Re-setting `a` moves it behind `b` in the chain without changing the total.
    setCachedTransform(a, entry(400_000, '"rewritten"'))
    setCachedTransform(c, entry(400_000))

    expect(isCached(b)).toBe(false)
    expect(getCachedTransform(a)?.etag).toBe('"rewritten"')
    expect(isCached(c)).toBe(true)
  })
})

describe('byte-budget accounting', () => {
  test('eviction is by BYTES, not by entry count', () => {
    // One 900 KB entry cannot coexist with a 200 KB one...
    const heavy = derivedKey('heavy.jpg', 'w=1')
    const medium = derivedKey('medium.jpg', 'w=1')
    setCachedTransform(heavy, entry(900_000))
    setCachedTransform(medium, entry(200_000))

    expect(isCached(heavy)).toBe(false)
    expect(isCached(medium)).toBe(true)

    // ...while five small entries totalling 600 KB all survive together, so the
    // eviction trigger cannot be a count.
    const smalls = [1, 2, 3, 4].map((n) => derivedKey(`small-${n}.jpg`, 'w=1'))
    smalls.forEach((key) => setCachedTransform(key, entry(100_000)))

    expect(isCached(medium)).toBe(true)
    smalls.forEach((key) => expect(isCached(key)).toBe(true))
  })

  test('an entry larger than the whole budget is REFUSED, and the cache survives it', () => {
    // Pinned behaviour: over-budget entries are refused outright. The cache is
    // NOT flushed — `set` returns before `evictUntilFits` is ever reached.
    const kept = derivedKey('kept.jpg', 'w=1')
    const oversized = derivedKey('oversized.jpg', 'w=1')

    setCachedTransform(kept, entry(100_000))
    setCachedTransform(oversized, entry(2 * MB))

    expect(isCached(oversized)).toBe(false)
    expect(isCached(kept)).toBe(true)
  })

  test('an over-budget set still drops the entry it would have replaced', () => {
    // `set` drops the prior entry BEFORE the size check, so a refused write is
    // not a no-op for its own key: the previously cached bytes are gone. This
    // is a real observable, and the ordering is easy to "tidy" away.
    const key = derivedKey('replaced.jpg', 'w=1')

    setCachedTransform(key, entry(100_000, '"first"'))
    expect(getCachedTransform(key)?.etag).toBe('"first"')

    setCachedTransform(key, entry(2 * MB, '"too-big"'))

    expect(getCachedTransform(key)).toBeUndefined()
  })

  test('an entry exactly equal to the budget is retained — the boundary is >, not >=', () => {
    const filler = derivedKey('filler.jpg', 'w=1')
    const exact = derivedKey('exact.jpg', 'w=1')

    setCachedTransform(filler, entry(100_000))
    setCachedTransform(exact, entry(TEST_BUDGET_BYTES))

    expect(isCached(exact)).toBe(true)
    // Admitting it necessarily clears everything else.
    expect(isCached(filler)).toBe(false)
  })

  test('overwriting a key replaces its bytes rather than double-counting them', () => {
    // 600 KB written twice to the SAME key is 600 KB, not 1.2 MB — so a
    // subsequent 400 KB entry fits alongside it (1.0 MB <= 1 MB budget). If the
    // overwrite double-counted, `b` would evict `a` on insertion.
    const a = derivedKey('a.jpg', 'w=1')
    const b = derivedKey('b.jpg', 'w=1')

    setCachedTransform(a, entry(600_000))
    setCachedTransform(a, entry(600_000, '"second"'))
    setCachedTransform(b, entry(400_000))

    expect(getCachedTransform(a)?.etag).toBe('"second"')
    expect(isCached(b)).toBe(true)
    expect(totalBytesOf([a, b])).toBe(1_000_000)
  })

  test('the total never exceeds the budget across a long mixed sequence', () => {
    const sizes = [400_000, 100_000, 700_000, 50_000, 900_000, 250_000, 600_000, 300_000]
    const keys = sizes.map((_, index) => derivedKey(`seq-${index}.jpg`, 'w=1'))

    sizes.forEach((size, index) => {
      setCachedTransform(keys[index]!, entry(size))
      // Probing reorders the LRU chain, which is fine: the invariant asserted
      // here is order-independent.
      expect(totalBytesOf(keys)).toBeLessThanOrEqual(TEST_BUDGET_BYTES)
    })
  })
})

describe('prefix eviction (evictTransformCacheForKey)', () => {
  test('every entry derived from the storage key is dropped, including the bare key', () => {
    const thumb = derivedKey('photo.jpg', 'w=100|fmt=webp')
    const full = derivedKey('photo.jpg', 'w=800|fmt=avif')
    const bare = bareKey('photo.jpg')

    setCachedTransform(thumb, entry(1000))
    setCachedTransform(full, entry(1000))
    setCachedTransform(bare, entry(1000))

    evictTransformCacheForKey('photo.jpg')

    expect(isCached(thumb)).toBe(false)
    expect(isCached(full)).toBe(false)
    expect(isCached(bare)).toBe(false)
  })

  test('and NOTHING else — a key sharing the string prefix but not the delimiter survives', () => {
    const target = derivedKey('photo.jpg', 'w=100')
    // `photo.jpg.bak|…` starts with `photo.jpg` but not with `photo.jpg|`, and
    // `photos.jpg|…` likewise. Both must outlive the eviction; a predicate
    // relaxed to a bare `startsWith(storageKey)` would take them with it.
    const backup = derivedKey('photo.jpg.bak', 'w=100')
    const plural = derivedKey('photos.jpg', 'w=100')
    const unrelated = derivedKey('other.png', 'w=100')

    ;[target, backup, plural, unrelated].forEach((key) => setCachedTransform(key, entry(1000)))

    evictTransformCacheForKey('photo.jpg')

    expect(isCached(target)).toBe(false)
    expect(isCached(backup)).toBe(true)
    expect(isCached(plural)).toBe(true)
    expect(isCached(unrelated)).toBe(true)
  })

  test('the byte total drops by exactly the evicted sizes', () => {
    const p1 = derivedKey('photo.jpg', 'w=100')
    const p2 = derivedKey('photo.jpg', 'w=800')
    const keeper = derivedKey('other.png', 'w=100')

    setCachedTransform(p1, entry(400_000))
    setCachedTransform(p2, entry(400_000))
    setCachedTransform(keeper, entry(200_000))
    expect(totalBytesOf([p1, p2, keeper])).toBe(1_000_000)

    evictTransformCacheForKey('photo.jpg')
    expect(totalBytesOf([p1, p2, keeper])).toBe(200_000)

    // Reclaiming exactly 800 KB is what lets an 800 KB entry land beside the
    // 200 KB keeper (1.0 MB <= budget). Under-reclaiming would evict the keeper.
    const arrival = derivedKey('arrival.png', 'w=1')
    setCachedTransform(arrival, entry(800_000))

    expect(isCached(keeper)).toBe(true)
    expect(isCached(arrival)).toBe(true)
  })

  test('evicting an unknown storage key is a no-op', () => {
    const key = derivedKey('photo.jpg', 'w=100')
    setCachedTransform(key, entry(1000))

    evictTransformCacheForKey('never-cached.jpg')

    expect(isCached(key)).toBe(true)
  })
})

describe('budget resolution from STORAGE_TRANSFORM_CACHE_MAX_SIZE', () => {
  test('=1 reproduces APP-BUCKETS-TRANSFORMS-039 at unit level', () => {
    // The E2E drives 20 successive transforms under a 1 MB cap and can only
    // assert that none of them 500s. Here the same shape is observable: each
    // 600 KB entry is more than half the budget, so every arrival evicts its
    // predecessor and only the newest survives.
    setBudget('1')
    const keys = Array.from({ length: 20 }, (_, index) => derivedKey(`frame-${index}.jpg`, 'w=1'))

    keys.forEach((key) => setCachedTransform(key, entry(600_000)))

    expect(isCached(keys.at(-1)!)).toBe(true)
    keys.slice(0, -1).forEach((key) => expect(isCached(key)).toBe(false))
  })

  test('the budget is re-read on every set, so a mid-run change takes effect at once', () => {
    // `resolveMaxBytes()` runs inside `set`, not at construction. Two 600 KB
    // entries cannot coexist under 1 MB but comfortably do under 4 MB.
    const a = derivedKey('a.jpg', 'w=1')
    const b = derivedKey('b.jpg', 'w=1')

    setBudget('1')
    setCachedTransform(a, entry(600_000))
    setBudget('4')
    setCachedTransform(b, entry(600_000))

    expect(isCached(a)).toBe(true)
    expect(isCached(b)).toBe(true)
  })

  test('an unset variable falls back to the 256 MB default', () => {
    setBudget(undefined)
    const key = derivedKey('big.jpg', 'w=1')

    setCachedTransform(key, entry(2 * MB))

    // Refused under the 1 MB test budget; retained under the default.
    expect(isCached(key)).toBe(true)
  })

  test('an unusable value falls back to the default rather than disabling the cache', () => {
    const unusable = ['', 'abc', '0', '-5', 'NaN']

    unusable.forEach((raw, index) => {
      setBudget(raw)
      const key = derivedKey(`unusable-${index}.jpg`, 'w=1')
      setCachedTransform(key, entry(2 * MB))
      expect(isCached(key)).toBe(true)
    })
  })

  test('a fractional megabyte value is honoured literally', () => {
    // 0.5 MB = 524_288 bytes: a 600 KB entry no longer fits at all.
    setBudget('0.5')
    const key = derivedKey('fractional.jpg', 'w=1')

    setCachedTransform(key, entry(600_000))

    expect(isCached(key)).toBe(false)
  })
})

describe('clearing the whole cache (clearTransformCache)', () => {
  /**
   * `evictTransformCacheForKey` can only drop one storage key's variants;
   * `clearTransformCache` is the primitive the operator-facing `DELETE
   * /api/admin/storage/transform-cache` calls.
   *
   * Each test empties the cache before populating it, so the byte and entry
   * totals it asserts are exact rather than "whatever the file happened to
   * leave behind" — the same reason `totalBytesOf` above is only meaningful
   * under the `afterEach` guarantee.
   */

  test('every entry is dropped, across storage keys and variants', () => {
    clearTransformCache()
    const a = derivedKey('photo.jpg', 'w=100')
    const b = derivedKey('photo.jpg', 'w=800')
    const c = bareKey('logo.png')
    setCachedTransform(a, entry(1000))
    setCachedTransform(b, entry(2000))
    setCachedTransform(c, entry(3000))

    // Positive control: all three are genuinely cached before the clear, so
    // the three misses below cannot be an artefact of a failed insertion.
    expect(isCached(a)).toBe(true)
    expect(isCached(b)).toBe(true)
    expect(isCached(c)).toBe(true)

    clearTransformCache()

    expect(isCached(a)).toBe(false)
    expect(isCached(b)).toBe(false)
    expect(isCached(c)).toBe(false)
  })

  test('it reports the entry count and byte total it dropped', () => {
    clearTransformCache()
    setCachedTransform(derivedKey('photo.jpg', 'w=100'), entry(1000))
    setCachedTransform(derivedKey('photo.jpg', 'w=800'), entry(2000))

    const cleared = clearTransformCache()

    // The count and the byte total are what the admin endpoint reports back —
    // the only signal an operator gets, since a cache hit and a fresh
    // transform are indistinguishable on the download route.
    expect(cleared.entries).toBe(2)
    expect(cleared.bytes).toBe(3000)
  })

  test('clearing an already-empty cache reports zero rather than throwing', () => {
    clearTransformCache()
    setCachedTransform(derivedKey('photo.jpg', 'w=100'), entry(1000))

    const first = clearTransformCache()
    const second = clearTransformCache()

    // The matched pair: the first call has something to drop, the second does
    // not. A `clear` that counted without removing would report `1` twice.
    expect(first.entries).toBe(1)
    expect(second.entries).toBe(0)
    expect(second.bytes).toBe(0)
  })
})

describe('lifetime (STORAGE_TRANSFORM_CACHE_TTL_SECONDS)', () => {
  test('an entry younger than the lifetime is a hit', () => {
    const key = derivedKey('cover.png', 'w=10')
    setAt(key, entry(1000, '"fresh"'), NOW)

    expect(getAt(key, { now: NOW + TEN_MINUTES_MS - 1, ttlMs: TEN_MINUTES_MS })?.etag).toBe(
      '"fresh"'
    )
  })

  test('an entry as old as the lifetime is a miss, and is dropped', () => {
    const key = derivedKey('cover.png', 'w=10')
    setAt(key, entry(1000), NOW)

    expect(getAt(key, { now: NOW + TEN_MINUTES_MS, ttlMs: TEN_MINUTES_MS })).toBeUndefined()
    // Dropped, not just hidden: even a read back at the making time misses.
    expect(getAt(key, { now: NOW, ttlMs: TEN_MINUTES_MS })).toBeUndefined()
  })

  test('the lifetime counts from when the entry was made, not from its last read', () => {
    const key = derivedKey('cover.png', 'w=10')
    setAt(key, entry(1000), NOW)

    // Read every minute: each read is a hit, and none of them extends the life.
    ;[1, 2, 3, 4, 5, 6, 7, 8, 9].forEach((minute) =>
      expect(getAt(key, { now: NOW + minute * 60_000, ttlMs: TEN_MINUTES_MS })).toBeDefined()
    )
    expect(getAt(key, { now: NOW + TEN_MINUTES_MS, ttlMs: TEN_MINUTES_MS })).toBeUndefined()
  })

  test('a variant kept again starts a new lifetime', () => {
    const key = derivedKey('cover.png', 'w=10')
    setAt(key, entry(1000, '"old"'), NOW)
    setAt(key, entry(1000, '"new"'), NOW + 300_000)

    expect(getAt(key, { now: NOW + TEN_MINUTES_MS, ttlMs: TEN_MINUTES_MS })?.etag).toBe('"new"')
  })

  test('an expired entry frees its bytes for the budget', () => {
    const old = derivedKey('old.png', 'w=1')
    const arrival = derivedKey('arrival.png', 'w=1')
    setAt(old, entry(600_000), NOW)
    expect(getAt(old, { now: NOW + TEN_MINUTES_MS, ttlMs: TEN_MINUTES_MS })).toBeUndefined()

    setAt(arrival, entry(600_000), NOW + TEN_MINUTES_MS)

    expect(getAt(arrival, { now: NOW + TEN_MINUTES_MS, ttlMs: TEN_MINUTES_MS })).toBeDefined()
  })

  test('the lifetime defaults to 600 seconds', () => {
    expect(resolveTransformCacheTtlMs({})).toBe(600_000)
  })

  test('a positive number of seconds sets it', () => {
    expect(resolveTransformCacheTtlMs({ STORAGE_TRANSFORM_CACHE_TTL_SECONDS: '1' })).toBe(1000)
    expect(resolveTransformCacheTtlMs({ STORAGE_TRANSFORM_CACHE_TTL_SECONDS: '3600' })).toBe(
      3_600_000
    )
    expect(resolveTransformCacheTtlMs({ STORAGE_TRANSFORM_CACHE_TTL_SECONDS: '0.5' })).toBe(500)
  })

  test('an empty, zero, negative or non-numeric value means the default', () => {
    ;['', ' ', '0', '-5', 'abc', 'NaN', 'Infinity'].forEach((raw) =>
      expect(resolveTransformCacheTtlMs({ STORAGE_TRANSFORM_CACHE_TTL_SECONDS: raw })).toBe(600_000)
    )
  })
})
