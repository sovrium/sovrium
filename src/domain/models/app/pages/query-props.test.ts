/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { pageQuerySupplyKey, pageQueryVariantKey, resolvePageQueryValues } from './query-props'
import type { PageQuery } from '@/domain/models/app/pages/query'

const PERIOD: PageQuery = { period: { default: '7d', enum: ['24h', '7d', '30d'] } }

describe('resolvePageQueryValues', () => {
  test('an absent parameter resolves to the declared default', () => {
    expect(resolvePageQueryValues(PERIOD, {})).toEqual({ period: '7d' })
    expect(resolvePageQueryValues(PERIOD, undefined)).toEqual({ period: '7d' })
  })

  test('a permitted value wins over the default', () => {
    expect(resolvePageQueryValues(PERIOD, { period: '30d' })).toEqual({ period: '30d' })
  })

  test('a value outside the allow-list falls back to the default', () => {
    // A query string is attacker-controlled and a stale bookmark is not an
    // error, so this must never become a refusal.
    expect(resolvePageQueryValues(PERIOD, { period: 'bogus' })).toEqual({ period: '7d' })
  })

  test('an unrelated query parameter contributes nothing', () => {
    expect(resolvePageQueryValues(PERIOD, { utm_source: 'x' })).toEqual({ period: '7d' })
  })

  test('a page declaring no query resolves to an empty map', () => {
    expect(resolvePageQueryValues(undefined, { period: '30d' })).toEqual({})
  })

  test('every declared property gets an entry, supplied or not', () => {
    const query: PageQuery = {
      period: { default: '7d', enum: ['7d', '30d'] },
      status: { default: 'all', enum: ['all', 'failed'] },
    }
    expect(resolvePageQueryValues(query, { status: 'failed' })).toEqual({
      period: '7d',
      status: 'failed',
    })
  })
})

describe('pageQueryVariantKey', () => {
  test('two permitted values produce DIFFERENT keys', () => {
    const a = pageQueryVariantKey(resolvePageQueryValues(PERIOD, { period: '24h' }))
    const b = pageQueryVariantKey(resolvePageQueryValues(PERIOD, { period: '30d' }))
    expect(a).not.toBe(b)
  })

  test('an unknown value shares the default request’s key — identical HTML, one entry', () => {
    const bogus = pageQueryVariantKey(resolvePageQueryValues(PERIOD, { period: 'bogus' }))
    const absent = pageQueryVariantKey(resolvePageQueryValues(PERIOD, {}))
    expect(bogus).toBe(absent)
  })

  test('the key does not depend on declaration or arrival order', () => {
    expect(pageQueryVariantKey({ b: '2', a: '1' })).toBe(pageQueryVariantKey({ a: '1', b: '2' }))
  })

  test('no declared properties means no key dimension at all', () => {
    // Keeps every existing page's cache key byte-identical to what it was.
    expect(pageQueryVariantKey({})).toBeUndefined()
  })
})

describe('pageQuerySupplyKey', () => {
  test('an omitted parameter and one supplied with the DEFAULT are different keys', () => {
    // `/kit` must not serve its bytes to `/kit?category=<default>`: same body,
    // different `aria-current`, because a sidebar entry declaring `?category=…` is
    // current only when the reader actually carries it.
    const absent = pageQuerySupplyKey(PERIOD, {})
    const supplied = pageQuerySupplyKey(PERIOD, { period: '7d' })
    expect(supplied).not.toBe(absent)
  })

  test('two permitted values share this term — the RESOLVED term already tells them apart', () => {
    expect(pageQuerySupplyKey(PERIOD, { period: '24h' })).toBe(
      pageQuerySupplyKey(PERIOD, { period: '30d' })
    )
  })

  test('a value outside the allow-list is its own state, distinct from both', () => {
    const bogus = pageQuerySupplyKey(PERIOD, { period: 'bogus' })
    expect(bogus).not.toBe(pageQuerySupplyKey(PERIOD, {}))
    expect(bogus).not.toBe(pageQuerySupplyKey(PERIOD, { period: '7d' }))
  })

  test('every unknown value shares ONE entry, so no visitor can mint them', () => {
    // The bound. Keying on the raw string would be exactly correct and exactly
    // unbounded; three states per property is what keeps the cache finite.
    expect(pageQuerySupplyKey(PERIOD, { period: 'bogus' })).toBe(
      pageQuerySupplyKey(PERIOD, { period: 'also-bogus' })
    )
  })

  test('an unrelated query parameter contributes nothing', () => {
    expect(pageQuerySupplyKey(PERIOD, { utm_source: 'x' })).toBeUndefined()
  })

  test('no declared property, or none supplied, means no key dimension at all', () => {
    // Keeps the cache key byte-identical for every request carrying no query.
    expect(pageQuerySupplyKey(undefined, { period: '30d' })).toBeUndefined()
    expect(pageQuerySupplyKey(PERIOD, {})).toBeUndefined()
    expect(pageQuerySupplyKey(PERIOD, undefined)).toBeUndefined()
  })

  test('the key does not depend on declaration or arrival order', () => {
    const query: PageQuery = {
      status: { default: 'all', enum: ['all', 'failed'] },
      period: { default: '7d', enum: ['7d', '30d'] },
    }
    const reversed: PageQuery = {
      period: { default: '7d', enum: ['7d', '30d'] },
      status: { default: 'all', enum: ['all', 'failed'] },
    }
    expect(pageQuerySupplyKey(query, { period: '7d', status: 'failed' })).toBe(
      pageQuerySupplyKey(reversed, { status: 'failed', period: '7d' })
    )
  })
})
