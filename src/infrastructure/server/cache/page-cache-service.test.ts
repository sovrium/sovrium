/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  readPageCacheStats,
  resetPageCacheStatsAtBoot,
} from '@/infrastructure/process/page-cache-telemetry'
import { clearPageCache, getCachedPage, setCachedPage, type CachedPage } from './page-cache-service'

beforeEach(async () => {
  await Effect.runPromise(clearPageCache)
  resetPageCacheStatsAtBoot()
})

// `getPageCacheKey` is covered beside the builder, in
// `src/domain/models/app/pages/page-cache-key.test.ts`. It is not
// duplicated here: a key builder that lives in the domain has one home for its
// coverage, and a second copy here would pass against a re-export long after
// the real one had drifted.

/** The decoder the page responder uses, BOM kept so a round trip is exact. */
const utf8 = new TextDecoder('utf-8', { ignoreBOM: true })

const textOf = (page: CachedPage | undefined): string | undefined =>
  page === undefined ? undefined : utf8.decode(page.body)

const get = (key: string): Promise<CachedPage | undefined> => Effect.runPromise(getCachedPage(key))

const put = (key: string, html: string, timestamp = 1): Promise<void> =>
  Effect.runPromise(setCachedPage(key, { html, timestamp }))

/** 1 KB and 1 MB, in the bytes the store measures. */
const KB = 1024
const MB = 1024 * KB

/**
 * Insert `count` entries of `bytes` each, named `key-<n>` in order.
 * Sizes are explicit because the bound is a BYTE budget, not an entry count.
 */
const fill = async (count: number, bytes: number, offset = 0): Promise<void> => {
  await Effect.runPromise(
    Effect.all(
      Array.from({ length: count }, (_, i) =>
        setCachedPage(`key-${i + offset}`, { html: 'x'.repeat(bytes), timestamp: i })
      ),
      { concurrency: 1 }
    )
  )
}

/** Run `body` with `ECO_PAGE_CACHE_MAX_MB` set, restoring the previous value. */
const withBudgetMb = async (mb: string, body: () => Promise<void>): Promise<void> => {
  const previous = process.env['ECO_PAGE_CACHE_MAX_MB']
  process.env['ECO_PAGE_CACHE_MAX_MB'] = mb
  try {
    await body()
  } finally {
    if (previous === undefined) {
      delete process.env['ECO_PAGE_CACHE_MAX_MB']
    } else {
      process.env['ECO_PAGE_CACHE_MAX_MB'] = previous
    }
  }
}

describe('getCachedPage / setCachedPage', () => {
  test('a missing key resolves to undefined', async () => {
    expect(await get('missing')).toBeUndefined()
  })

  test('a stored page is retrievable by key', async () => {
    await put('k1', '<p>hi</p>', 7)
    const result = await get('k1')
    expect(textOf(result)).toBe('<p>hi</p>')
    expect(result?.timestamp).toBe(7)
  })

  test('distinct keys are isolated', async () => {
    await put('k1', 'one')
    await put('k2', 'two')
    expect(textOf(await get('k1'))).toBe('one')
    expect(textOf(await get('k2'))).toBe('two')
  })

  test('clearPageCache empties the cache', async () => {
    await put('k1', 'one')
    await Effect.runPromise(clearPageCache)
    expect(await get('k1')).toBeUndefined()
  })
})

describe('pages are held as UTF-8 bytes', () => {
  test.each([
    ['é', 2],
    ['中', 3],
    ['😀', 4],
  ])('%s is counted as %i bytes, not as its UTF-16 length', async (char, size) => {
    await put('k', char)
    expect(readPageCacheStats().bytes).toBe(size)
    expect((await get('k'))?.body.byteLength).toBe(size)
  })

  test('a page in several scripts round-trips byte for byte', async () => {
    const html = '﻿<!DOCTYPE html><p>Déjà vu, naïve café</p><p>日本語のページ</p><p>👋🏽 😀</p>'
    await put('k', html)
    const page = await get('k')
    expect(textOf(page)).toBe(html)
    expect(page?.body).toEqual(new TextEncoder().encode(html))
  })

  test('the stored body has no slack in its backing buffer', async () => {
    await put('k', 'Déjà vu — 中文 — 😀'.repeat(100))
    const body = (await get('k'))?.body
    expect(body?.byteOffset).toBe(0)
    expect(body?.buffer.byteLength).toBe(body?.byteLength)
  })

  test('the budget is enforced in bytes, not characters', async () => {
    await withBudgetMb('1', async () => {
      // 400 K characters of a 3-byte glyph: 1.2 MB, over a 1 MB budget, while
      // its `.length` (400 K) would fit.
      const page = '中'.repeat(400 * KB)
      expect(page.length).toBeLessThan(MB)
      await put('cjk', page)
      expect(await get('cjk')).toBeUndefined()
      expect(readPageCacheStats().refusals).toBe(1)
    })
  })
})

describe('byte-budget bound (ECO_PAGE_CACHE_MAX_MB)', () => {
  let previous: string | undefined

  beforeEach(() => {
    previous = process.env['ECO_PAGE_CACHE_MAX_MB']
    process.env['ECO_PAGE_CACHE_MAX_MB'] = '1'
  })

  afterEach(() => {
    if (previous === undefined) {
      delete process.env['ECO_PAGE_CACHE_MAX_MB']
    } else {
      process.env['ECO_PAGE_CACHE_MAX_MB'] = previous
    }
  })

  test('entries are admitted until the byte budget is reached', async () => {
    // 1 MB budget, four 200 KB entries — all fit.
    await fill(4, 200 * KB)
    expect((await get('key-0'))?.body.byteLength).toBe(200 * KB)
    expect((await get('key-3'))?.body.byteLength).toBe(200 * KB)
  })

  test('overflowing the budget evicts the least recently used entry', async () => {
    // 1 MB budget, 400 KB entries: two fit, the third evicts the least recent.
    await fill(2, 400 * KB)

    await put('newest', 'y'.repeat(400 * KB), 9)

    expect(await get('key-0')).toBeUndefined()
    expect(await get('key-1')).toBeDefined()
    expect(textOf(await get('newest'))?.startsWith('y')).toBe(true)
  })

  test('a hit makes its entry the most recently used', async () => {
    await fill(2, 400 * KB)
    // key-0 is the older insert, but reading it makes key-1 the least recent.
    expect(await get('key-0')).toBeDefined()

    await put('newest', 'y'.repeat(400 * KB), 9)

    expect(await get('key-1')).toBeUndefined()
    expect(await get('key-0')).toBeDefined()
    expect(await get('newest')).toBeDefined()
  })

  test('a miss neither reorders the store nor publishes telemetry', async () => {
    await fill(2, 400 * KB)
    const before = readPageCacheStats()

    expect(await get('absent')).toBeUndefined()

    expect(readPageCacheStats()).toEqual(before)
    await put('newest', 'y'.repeat(400 * KB), 9)
    // Insertion order still decides: key-0 was never touched.
    expect(await get('key-0')).toBeUndefined()
    expect(await get('key-1')).toBeDefined()
  })

  test('a page read between every page of a crawl larger than the budget stays a hit', async () => {
    // Six 300 KB articles through a 1 MB budget: at most three pages fit.
    await put('home', 'h'.repeat(100 * KB))
    const hits = await Array.from({ length: 6 }, (_, i) => i).reduce<Promise<number>>(
      async (acc, i) => {
        const count = await acc
        await put(`article-${i}`, 'a'.repeat(300 * KB))
        return (await get('home')) === undefined ? count : count + 1
      },
      Promise.resolve(0)
    )
    expect(hits).toBe(6)
    const stats = readPageCacheStats()
    expect(stats.bytes).toBeLessThanOrEqual(MB)
    expect(stats.evictions).toBe(3)
  })

  test('an entry larger than the whole budget is refused, not admitted', async () => {
    await fill(1, 100 * KB)

    await put('huge', 'z'.repeat(2 * MB))

    expect(await get('huge')).toBeUndefined()
    // …and it did not evict the existing, still-valid entry either.
    expect(await get('key-0')).toBeDefined()
  })

  test('re-setting an existing key replaces it without double-counting its bytes', async () => {
    // Two 400 KB entries fill 800 KB of the 1 MB budget.
    await fill(2, 400 * KB)

    await put('key-1', 'u'.repeat(400 * KB), 9)

    // The replacement is the same size, so nothing had to be evicted.
    expect(readPageCacheStats().bytes).toBe(800 * KB)
    expect(await get('key-0')).toBeDefined()
    expect(textOf(await get('key-1'))?.startsWith('u')).toBe(true)
  })

  test('a re-set refused for its size drops the previous entry', async () => {
    await fill(1, 100 * KB)
    await put('key-0', 'z'.repeat(2 * MB))
    expect(await get('key-0')).toBeUndefined()
    expect(readPageCacheStats()).toMatchObject({ entries: 0, bytes: 0 })
  })

  test('a raised budget admits more entries (the knob is read per insert)', async () => {
    process.env['ECO_PAGE_CACHE_MAX_MB'] = '4'
    await fill(8, 400 * KB)
    // 8 × 400 KB = 3.125 MB, comfortably inside a 4 MB budget.
    expect(await get('key-0')).toBeDefined()
    expect(await get('key-7')).toBeDefined()
  })

  test('a budget lowered at runtime evicts down to it on the next admission', async () => {
    process.env['ECO_PAGE_CACHE_MAX_MB'] = '4'
    await fill(8, 400 * KB)
    expect(readPageCacheStats().entries).toBe(8)

    process.env['ECO_PAGE_CACHE_MAX_MB'] = '1'
    await put('after', 'n'.repeat(100 * KB))

    const stats = readPageCacheStats()
    expect(stats.bytes).toBeLessThanOrEqual(MB)
    // Two 400 KB pages plus the new 100 KB one are all a 1 MB budget can keep.
    expect(stats.entries).toBe(3)
    expect(stats.evictions).toBe(6)
    expect(await get('key-7')).toBeDefined()
    expect(await get('key-5')).toBeUndefined()
  })
})

describe('page-cache telemetry published by the store', () => {
  test('publishes live occupancy matching what was stored', async () => {
    await fill(3, 1000)

    const stats = readPageCacheStats()
    expect(stats.entries).toBe(3)
    expect(stats.bytes).toBe(3000)
    expect(stats.budgetBytes).toBeGreaterThan(stats.bytes)
  })

  test('the byte counter matches the stored bodies through every kind of change', async () => {
    await withBudgetMb('1', async () => {
      await fill(3, 300 * KB) // fills
      await put('key-1', 'é'.repeat(100 * KB)) // re-set, multi-byte
      await put('big', 'b'.repeat(500 * KB)) // evicts
      await put('huge', 'z'.repeat(2 * MB)) // refused
      await get('key-1') // reorders

      const keys = ['key-0', 'key-1', 'key-2', 'big', 'huge']
      const pages = await Promise.all(keys.map(get))
      const held = pages.reduce((total, page) => total + (page?.body.byteLength ?? 0), 0)
      const stats = readPageCacheStats()
      expect(stats.bytes).toBe(held)
      expect(stats.entries).toBe(pages.filter((page) => page !== undefined).length)
      expect(stats.bytes).toBeLessThanOrEqual(MB)
    })
  })

  test('counts an eviction when the budget forces one out', async () => {
    await withBudgetMb('1', async () => {
      await fill(2, 400 * KB)
      expect(readPageCacheStats().evictions).toBe(0)

      await put('newest', 'y'.repeat(400 * KB), 9)

      const stats = readPageCacheStats()
      expect(stats.evictions).toBe(1)
      // An eviction is not a refusal: something WAS displaced to make room.
      expect(stats.refusals).toBe(0)
    })
  })

  test('counts a refusal — not an eviction — when one entry exceeds the whole budget', async () => {
    await withBudgetMb('1', async () => {
      await put('huge', 'z'.repeat(2 * MB))

      const stats = readPageCacheStats()
      // Counted apart because they call for different operator actions: an
      // eviction means the cache is working and full; a refusal means the
      // budget is smaller than a single page and nothing will ever cache.
      expect(stats.refusals).toBe(1)
      expect(stats.evictions).toBe(0)
    })
  })

  test('clearing the cache zeroes occupancy WITHOUT counting evictions', async () => {
    await fill(2, 1000)
    expect(readPageCacheStats().entries).toBe(2)

    await Effect.runPromise(clearPageCache)

    const stats = readPageCacheStats()
    expect(stats.entries).toBe(0)
    expect(stats.bytes).toBe(0)
    // A hot-reload is not budget pressure. Counting it as eviction pressure
    // would tell an operator their cache is too small when it is not.
    expect(stats.evictions).toBe(0)
  })
})
