/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  LAZY_CLIENT_CHUNK_CEILINGS,
  lazyChunkKey,
  lazyClientChunkFindings,
  lazyClientChunkScope,
  measureLazyClientChunks,
} from './lazy-client-chunk-ceilings'
import type { RuntimeModule } from './js-chunks'

const chunk = (name: string, size: number): RuntimeModule => ({
  path: `client-chunks/${name}`,
  name,
  size,
  source: '',
})

const engine = chunk('spa-nav-engine-4q695bh7.js', 25_175)
const interceptor = chunk('spa-nav-interceptor-nv3mcef9.js', 2235)
const helperA = chunk('client-cs9fecbz.js', 2266)
const helperB = chunk('client-fj649sq9.js', 1101)
const ceilings = { 'spa-nav-engine': [27_700], client: [2530, 1360] }

const findings = (lazy: readonly RuntimeModule[], table: typeof ceilings | object = ceilings) =>
  lazyClientChunkFindings(
    measureLazyClientChunks(lazy, ['spa-nav-interceptor-'], table as never),
    table as never
  )

describe('lazyChunkKey', () => {
  test('strips the content hash and the extension', () => {
    expect(lazyChunkKey('spa-nav-engine-4q695bh7.js')).toBe('spa-nav-engine')
    expect(lazyChunkKey('client-fj649sq9.js')).toBe('client')
    expect(lazyChunkKey('client-bundle.js')).toBe('client-bundle')
  })
})

describe('measureLazyClientChunks', () => {
  test('groups by key, sorts each group, and leaves the feature entries out', () => {
    const measures = measureLazyClientChunks(
      [engine, interceptor, helperA, helperB],
      ['spa-nav-interceptor-'],
      ceilings
    )
    expect(measures).toEqual([
      { key: 'client', bytes: [1101, 2266], ceilings: [1360, 2530] },
      { key: 'spa-nav-engine', bytes: [25_175], ceilings: [27_700] },
    ])
    expect(lazyClientChunkScope(measures)).toBe(
      'lazy client chunks client 1101+2266 / 1360+2530 B, spa-nav-engine 25175 / 27700 B'
    )
  })
})

describe('lazyClientChunkFindings', () => {
  test('is silent when every chunk has a row and fits it', () => {
    expect(findings([engine, interceptor, helperA, helperB])).toEqual([])
  })

  test('names a chunk over its ceiling, by its own bytes', () => {
    const grown = chunk('spa-nav-engine-aaaaaaaa.js', 27_701)
    const [finding, ...rest] = findings([grown, helperA, helperB])
    expect(finding).toContain('"spa-nav-engine" OVER ITS CEILING by 1 B')
    expect(finding).toContain('allows at least 27960 B (measured 27701 + 256;')
    expect(finding).toContain('rounded up to 10 B')
    expect(rest).toEqual([])
  })

  test('compares a group elementwise, so the small member cannot hide under the large row', () => {
    const [finding] = findings([engine, helperA, chunk('client-bbbbbbbb.js', 1400)])
    expect(finding).toContain('"client" OVER ITS CEILING by 40 B')
  })

  test('refuses a lazy chunk with no row, and a group that gained a member', () => {
    const [unbudgeted] = findings([engine, helperA, helperB, chunk('new-thing-cccccccc.js', 10)])
    expect(unbudgeted).toContain('"new-thing" HAS NO CEILING')
    const [count] = findings([engine, helperA, helperB, chunk('client-dddddddd.js', 10)])
    expect(count).toContain('3 chunk(s) built')
    expect(count).toContain('against 2 ceiling(s)')
  })

  test('refuses a row no chunk answers to', () => {
    const [finding] = findings([helperA, helperB])
    expect(finding).toContain('"spa-nav-engine" HAS A CEILING AND NO CHUNK')
  })

  test('a feature entry needs no row here: its feature ceiling weighs it', () => {
    expect(findings([interceptor], {})).toEqual([])
  })
})

describe('LAZY_CLIENT_CHUNK_CEILINGS', () => {
  test('every row is a positive, ascending list', () => {
    for (const [key, row] of Object.entries(LAZY_CLIENT_CHUNK_CEILINGS)) {
      expect(row.length, key).toBeGreaterThan(0)
      expect(row, key).toEqual(row.toSorted((a, b) => a - b))
      for (const ceiling of row) expect(ceiling, key).toBeGreaterThan(0)
    }
  })
})
