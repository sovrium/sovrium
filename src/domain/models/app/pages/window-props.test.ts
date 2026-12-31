/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  PAGE_WINDOW_CACHE_BUCKET_MS,
  deriveGranularity,
  deriveLabel,
  pageWindowVariantKey,
  parsePresetSpanMs,
  resolvePageWindow,
} from './window-props'
import type { PageWindow } from '@/domain/models/app/pages/window'

/** A fixed instant, so every assertion below is about the window and not the clock. */
const NOW = Date.parse('2026-09-06T12:00:00.000Z')

const WINDOW: PageWindow = {
  default: '7d',
  presets: [
    { id: '24h', granularity: 'hour', label: 'last 24 hours' },
    { id: '7d' },
    { id: '30d' },
  ],
}

describe('parsePresetSpanMs', () => {
  test('reads hours, days and weeks', () => {
    expect(parsePresetSpanMs('1h')).toBe(60 * 60 * 1000)
    expect(parsePresetSpanMs('24h')).toBe(24 * 60 * 60 * 1000)
    expect(parsePresetSpanMs('7d')).toBe(7 * 24 * 60 * 60 * 1000)
    expect(parsePresetSpanMs('2w')).toBe(14 * 24 * 60 * 60 * 1000)
  })

  test('returns undefined outside the grammar rather than guessing a span', () => {
    for (const id of ['all', '1m', '0d', '07d', '', '7']) {
      expect(parsePresetSpanMs(id)).toBeUndefined()
    }
  })
})

describe('deriveGranularity', () => {
  test('buckets hourly up to 48 hours — a daily bucket over 24h plots one point', () => {
    expect(deriveGranularity(parsePresetSpanMs('24h')!)).toBe('hour')
    expect(deriveGranularity(parsePresetSpanMs('48h')!)).toBe('hour')
  })

  test('buckets daily past 48 hours — an hourly bucket over 30 days plots 720', () => {
    expect(deriveGranularity(parsePresetSpanMs('7d')!)).toBe('day')
    expect(deriveGranularity(parsePresetSpanMs('30d')!)).toBe('day')
    expect(deriveGranularity(parsePresetSpanMs('90d')!)).toBe('day')
  })

  test('buckets weekly beyond 90 days', () => {
    expect(deriveGranularity(parsePresetSpanMs('52w')!)).toBe('week')
  })
})

describe('deriveLabel', () => {
  test('names a plural span with its numeral', () => {
    expect(deriveLabel('7d')).toBe('last 7 days')
    expect(deriveLabel('24h')).toBe('last 24 hours')
    expect(deriveLabel('2w')).toBe('last 2 weeks')
  })

  test('drops the numeral on a singular span — the phrase is "last hour"', () => {
    expect(deriveLabel('1h')).toBe('last hour')
    expect(deriveLabel('1d')).toBe('last day')
  })

  test('falls back to the id when the span is unparseable', () => {
    expect(deriveLabel('all')).toBe('all')
  })
})

describe('resolvePageWindow', () => {
  test('returns undefined for a page declaring no window', () => {
    expect(resolvePageWindow(undefined, { period: '7d' }, NOW)).toBeUndefined()
  })

  test('resolves the selected preset to absolute instants', () => {
    const resolved = resolvePageWindow(WINDOW, { period: '24h' }, NOW)
    expect(resolved?.id).toBe('24h')
    expect(resolved?.end).toBe('2026-09-06T12:00:00.000Z')
    expect(resolved?.start).toBe('2026-09-05T12:00:00.000Z')
  })

  test('a 30-day selection widens the window against the same end instant', () => {
    const resolved = resolvePageWindow(WINDOW, { period: '30d' }, NOW)
    expect(resolved?.end).toBe('2026-09-06T12:00:00.000Z')
    expect(resolved?.start).toBe('2026-08-07T12:00:00.000Z')
  })

  test('falls back to default when the URL supplies nothing', () => {
    expect(resolvePageWindow(WINDOW, undefined, NOW)?.id).toBe('7d')
    expect(resolvePageWindow(WINDOW, {}, NOW)?.id).toBe('7d')
  })

  test('falls back to default on an undeclared value rather than erroring', () => {
    // A stale bookmark is not an error condition — the page answers 200 with
    // the default window, exactly as `resolvePageQueryValues` clamps into enum.
    expect(resolvePageWindow(WINDOW, { period: 'ever' }, NOW)?.id).toBe('7d')
  })

  test('reads the declared param key rather than the default one', () => {
    const window: PageWindow = { ...WINDOW, param: 'range' }
    expect(resolvePageWindow(window, { range: '30d', period: '24h' }, NOW)?.id).toBe('30d')
  })

  test('carries a declared granularity and label through unchanged', () => {
    const resolved = resolvePageWindow(WINDOW, { period: '24h' }, NOW)
    expect(resolved?.granularity).toBe('hour')
    expect(resolved?.label).toBe('last 24 hours')
  })

  test('derives granularity and label for a preset declaring neither', () => {
    const resolved = resolvePageWindow(WINDOW, { period: '7d' }, NOW)
    expect(resolved?.granularity).toBe('day')
    expect(resolved?.label).toBe('last 7 days')
  })
})

describe('pageWindowVariantKey', () => {
  test('returns undefined for a page with no window, keeping existing keys byte-identical', () => {
    expect(pageWindowVariantKey(undefined)).toBeUndefined()
  })

  test('separates two presets — without the id, 30d would be served 7d bytes', () => {
    const seven = pageWindowVariantKey(resolvePageWindow(WINDOW, { period: '7d' }, NOW))
    const thirty = pageWindowVariantKey(resolvePageWindow(WINDOW, { period: '30d' }, NOW))
    expect(seven).not.toBe(thirty)
    expect(seven?.startsWith('7d@')).toBe(true)
    expect(thirty?.startsWith('30d@')).toBe(true)
  })

  test('two requests inside one bucket share a key — the clock term is bounded', () => {
    const early = pageWindowVariantKey(resolvePageWindow(WINDOW, { period: '7d' }, NOW))
    const later = pageWindowVariantKey(resolvePageWindow(WINDOW, { period: '7d' }, NOW + 30_000))
    expect(early).toBe(later)
  })

  test('a request in a later bucket takes a new key — a cached page cannot claim a stale now', () => {
    const early = pageWindowVariantKey(resolvePageWindow(WINDOW, { period: '7d' }, NOW))
    const later = pageWindowVariantKey(
      resolvePageWindow(WINDOW, { period: '7d' }, NOW + PAGE_WINDOW_CACHE_BUCKET_MS)
    )
    expect(early).not.toBe(later)
  })
})
