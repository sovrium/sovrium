/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { clampUploadMaxSize, resolveUploadConstraints } from './signed-upload-constraints'
import type { Bucket } from '@/domain/models/app/buckets'

/** An environment that sets no global cap. */
const NO_CAP = {}

const thumbnails = {
  name: 'thumbnails',
  maxFileSize: 1024,
  allowedMimeTypes: ['image/png', 'image/webp'],
} as Bucket

describe('clampUploadMaxSize — a caller may narrow the cap, never widen it', () => {
  test("never above the bucket's maxFileSize", () => {
    expect(clampUploadMaxSize(10_485_760, thumbnails, NO_CAP)).toBe(1024)
    expect(clampUploadMaxSize(undefined, thumbnails, NO_CAP)).toBe(1024)
    expect(clampUploadMaxSize(512, thumbnails, NO_CAP)).toBe(512)
  })

  test('then never above STORAGE_MAX_FILE_SIZE', () => {
    const env = { STORAGE_MAX_FILE_SIZE: '2048' }
    expect(clampUploadMaxSize(10_485_760, { name: 'system' } as Bucket, env)).toBe(2048)
  })

  test('then never above the 100 MB default, and 10 MB when nothing is asked', () => {
    expect(clampUploadMaxSize(500_000_000, { name: 'system' } as Bucket, NO_CAP)).toBe(104_857_600)
    expect(clampUploadMaxSize(undefined, { name: 'system' } as Bucket, NO_CAP)).toBe(10_485_760)
  })
})

describe('resolveUploadConstraints', () => {
  test('refuses a type the bucket does not accept', () => {
    expect(resolveUploadConstraints({ contentType: 'text/html' }, thumbnails, 'u1', NO_CAP)).toBe(
      'type-not-allowed'
    )
  })

  test('binds the clamped size, the type, and the signer', () => {
    expect(
      resolveUploadConstraints(
        { contentType: 'image/png', maxSize: 9999 },
        thumbnails,
        'u1',
        NO_CAP
      )
    ).toEqual({ contentType: 'image/png', maxSize: 1024, uploadedBy: 'u1' })
  })

  test('an anonymous signer binds no uploader, and no type is the empty string', () => {
    expect(resolveUploadConstraints({}, thumbnails, undefined, NO_CAP)).toEqual({
      contentType: '',
      maxSize: 1024,
    })
  })

  test('a malformed maxSize is invalid', () => {
    expect(resolveUploadConstraints({ maxSize: -1 }, thumbnails, 'u1', NO_CAP)).toBe('invalid')
    expect(resolveUploadConstraints({ maxSize: '10' }, thumbnails, 'u1', NO_CAP)).toBe('invalid')
  })
})
