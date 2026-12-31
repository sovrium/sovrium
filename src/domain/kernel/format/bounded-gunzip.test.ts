/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { gzipSync } from 'node:zlib'
import { describe, expect, test } from 'bun:test'
import { gunzipBounded } from './bounded-gunzip'

describe('gunzipBounded', () => {
  test('inflates gzip bytes within the cap', () => {
    const result = gunzipBounded(gzipSync(Buffer.from('release notes')), 1024)
    expect(result._tag).toBe('Inflated')
    if (result._tag === 'Inflated') {
      expect(new TextDecoder().decode(result.bytes)).toBe('release notes')
    }
  })

  test('accepts output of exactly the cap', () => {
    expect(gunzipBounded(gzipSync(Buffer.alloc(4096)), 4096)._tag).toBe('Inflated')
  })

  test('refuses output one byte past the cap', () => {
    expect(gunzipBounded(gzipSync(Buffer.alloc(4097)), 4096)).toEqual({ _tag: 'TooLarge' })
  })

  test('refuses a small upload that expands a thousandfold', () => {
    const bomb = gzipSync(Buffer.alloc(8 * 1024 * 1024))
    expect(bomb.byteLength).toBeLessThan(64 * 1024)
    expect(gunzipBounded(bomb, 1024 * 1024)).toEqual({ _tag: 'TooLarge' })
  })

  test('answers bytes that are not gzip as NotGzip', () => {
    expect(gunzipBounded(new TextEncoder().encode('not an archive'), 1024)).toEqual({
      _tag: 'NotGzip',
    })
  })
})
