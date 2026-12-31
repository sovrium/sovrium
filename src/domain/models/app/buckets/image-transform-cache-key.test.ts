/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  buildTransformCacheKey,
  buildTransformETag as etagWith,
  resolveTransformOutputFormat,
} from './image-transform-cache-key'
import type { TransformParams } from './image-transform-params'

/** The route's hash, so the ETag is the one a client sees. */
const buildTransformETag = (cacheKey: string): string =>
  etagWith(cacheKey, (input) => Bun.hash(input).toString(16))

const baseParams: TransformParams = {
  fit: 'inside',
}

describe('buildTransformCacheKey', () => {
  test('includes the storage key', () => {
    const k = buildTransformCacheKey('abc-photo.jpg', baseParams, 'origin', 'media')
    expect(k).toContain('abc-photo.jpg')
  })

  test('distinct widths produce distinct keys', () => {
    const k1 = buildTransformCacheKey('photo.jpg', { ...baseParams, width: 100 }, 'origin', 'media')
    const k2 = buildTransformCacheKey('photo.jpg', { ...baseParams, width: 200 }, 'origin', 'media')
    expect(k1).not.toBe(k2)
  })

  test('distinct resolved formats produce distinct keys', () => {
    const k1 = buildTransformCacheKey('photo.jpg', baseParams, 'webp', 'media')
    const k2 = buildTransformCacheKey('photo.jpg', baseParams, 'jpeg', 'media')
    expect(k1).not.toBe(k2)
  })

  test('identical params produce identical keys', () => {
    const params: TransformParams = { ...baseParams, width: 300, quality: 75 }
    expect(buildTransformCacheKey('photo.jpg', params, 'webp', 'media')).toBe(
      buildTransformCacheKey('photo.jpg', params, 'webp', 'media')
    )
  })

  test('the fit mode is part of the key', () => {
    // `fill` and `inside` produce visibly different images from the same box,
    // so they must never share a cache entry or an ETag.
    const k1 = buildTransformCacheKey(
      'photo.jpg',
      { ...baseParams, width: 200, height: 200, fit: 'fill' },
      'origin',
      'media'
    )
    const k2 = buildTransformCacheKey(
      'photo.jpg',
      { ...baseParams, width: 200, height: 200, fit: 'inside' },
      'origin',
      'media'
    )
    expect(k1).not.toBe(k2)
  })

  test('the same key under two buckets produces distinct keys and ETags', () => {
    // Storage keys are flat, so one key is addressable through every declared
    // bucket. Both the transform cache and the `If-None-Match` short-circuit
    // are consulted BEFORE the storage layer checks which bucket owns the
    // object, so if the bucket were absent here an anonymous request naming a
    // public bucket would be served the private bucket's cached bytes — or a
    // 304 — with the ownership check never running.
    const k1 = buildTransformCacheKey('invoice.pdf', baseParams, 'origin', 'invoices')
    const k2 = buildTransformCacheKey('invoice.pdf', baseParams, 'origin', 'avatars')
    expect(k1).not.toBe(k2)
    expect(buildTransformETag(k1)).not.toBe(buildTransformETag(k2))
  })

  test('the storage key stays leading so eviction by key prefix still matches', () => {
    // `evictTransformCacheForKey` drops entries whose composite key starts with
    // `<storageKey>|`. A bucket segment placed first would silently break
    // eviction, leaving a deleted file servable from cache.
    const k = buildTransformCacheKey('photo.jpg', baseParams, 'origin', 'media')
    expect(k.startsWith('photo.jpg|')).toBe(true)
  })

  test('distinct quality values produce distinct keys', () => {
    const k1 = buildTransformCacheKey('photo.jpg', { ...baseParams, quality: 50 }, 'jpeg', 'media')
    const k2 = buildTransformCacheKey('photo.jpg', { ...baseParams, quality: 90 }, 'jpeg', 'media')
    expect(k1).not.toBe(k2)
  })
})

describe('buildTransformETag', () => {
  test('returns a quoted value', () => {
    const etag = buildTransformETag('photo.jpg|w=200')
    expect(etag.startsWith('"')).toBe(true)
    expect(etag.endsWith('"')).toBe(true)
  })

  test('is deterministic for the same cache key', () => {
    expect(buildTransformETag('photo.jpg|w=200')).toBe(buildTransformETag('photo.jpg|w=200'))
  })

  test('differs for different cache keys', () => {
    expect(buildTransformETag('photo.jpg|w=200')).not.toBe(buildTransformETag('photo.jpg|w=300'))
  })
})

describe('resolveTransformOutputFormat', () => {
  test('an explicit format is the one produced', () => {
    expect(resolveTransformOutputFormat({ fit: 'inside', format: 'png' }, 'image/webp')).toBe('png')
  })

  test('format=origin, or an Accept header offering no modern format, keeps the stored one', () => {
    expect(resolveTransformOutputFormat({ fit: 'inside', format: 'origin' }, 'image/webp')).toBe(
      'origin'
    )
    expect(resolveTransformOutputFormat(baseParams, 'image/png,*/*')).toBe('origin')
    expect(resolveTransformOutputFormat(baseParams)).toBe('origin')
  })

  test('no format negotiates WebP from the Accept header', () => {
    expect(resolveTransformOutputFormat(baseParams, 'image/avif,IMAGE/WEBP,*/*')).toBe('webp')
  })
})
