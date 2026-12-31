/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  entryContentHash,
  entryETag,
  hashedEntryName,
  ifNoneMatchHits,
  stableEntryName,
} from './client-entry-hash'

/** The shape the asset routes recognise as content-hashed (and pin). */
const CONTENT_HASHED_ASSET = /-[a-z0-9]{8}\.js$/

describe('entryContentHash', () => {
  test('is eight lowercase hex characters, stable for the same bytes', () => {
    const hash = entryContentHash('console.log(1)')
    expect(hash).toMatch(/^[a-f0-9]{8}$/)
    expect(entryContentHash('console.log(1)')).toBe(hash)
  })

  test('changes when the bytes change', () => {
    expect(entryContentHash('a')).not.toBe(entryContentHash('b'))
  })
})

describe('hashedEntryName', () => {
  test('inserts the hash before the extension of a path or a file name', () => {
    const hash = entryContentHash('x')
    expect(hashedEntryName('/assets/client.js', 'x')).toBe(`/assets/client-${hash}.js`)
    expect(hashedEntryName('island-entry.js', 'x')).toBe(`island-entry-${hash}.js`)
  })

  test('produces a name the asset routes treat as content-hashed', () => {
    expect(hashedEntryName('language-switcher.js', 'y')).toMatch(CONTENT_HASHED_ASSET)
  })
})

describe('stableEntryName', () => {
  test('round-trips a hashed name back to its stable name', () => {
    expect(stableEntryName(hashedEntryName('island-entry.js', 'z'))).toBe('island-entry.js')
    expect(stableEntryName('scroll-animation-0a1b2c3d.js')).toBe('scroll-animation.js')
  })

  test('rejects names that are not hashed entries', () => {
    expect(stableEntryName('island-entry.js')).toBeUndefined()
    expect(stableEntryName('client-ZZZZZZZZ.js')).toBeUndefined()
    expect(stableEntryName('client-0a1b2c3.js')).toBeUndefined()
  })
})

describe('entryETag / ifNoneMatchHits', () => {
  test('a quoted strong validator that a matching If-None-Match hits', () => {
    const etag = entryETag('body')
    expect(etag).toMatch(/^"[a-f0-9]{32}"$/)
    expect(ifNoneMatchHits(etag, etag)).toBe(true)
    expect(ifNoneMatchHits(`"other", ${etag}`, etag)).toBe(true)
    expect(ifNoneMatchHits(`W/${etag}`, etag)).toBe(true)
    expect(ifNoneMatchHits('*', etag)).toBe(true)
  })

  test('misses on an absent or different validator', () => {
    const etag = entryETag('body')
    expect(ifNoneMatchHits(undefined, etag)).toBe(false)
    expect(ifNoneMatchHits(entryETag('other'), etag)).toBe(false)
  })
})
