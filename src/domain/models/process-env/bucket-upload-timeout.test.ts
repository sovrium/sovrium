/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { MAX_TIMER_MS } from '@/domain/models/process-env/ai/speech'
import { bucketUploadTimeoutMs, DEFAULT_BUCKET_UPLOAD_TIMEOUT_MS } from './bucket-upload-timeout'

describe('bucketUploadTimeoutMs', () => {
  test('is ten minutes when BUCKET_UPLOAD_TIMEOUT_MS is unset or blank', () => {
    expect(DEFAULT_BUCKET_UPLOAD_TIMEOUT_MS).toBe(600_000)
    expect(bucketUploadTimeoutMs({})).toBe(600_000)
    expect(bucketUploadTimeoutMs({ BUCKET_UPLOAD_TIMEOUT_MS: '  ' })).toBe(600_000)
  })

  test('takes a whole number of milliseconds above zero', () => {
    expect(bucketUploadTimeoutMs({ BUCKET_UPLOAD_TIMEOUT_MS: '1' })).toBe(1)
    expect(bucketUploadTimeoutMs({ BUCKET_UPLOAD_TIMEOUT_MS: '3000' })).toBe(3000)
  })

  test('falls back to ten minutes on a value it cannot use', () => {
    const refused = ['0', '-1', '1.5', '30s', 'Infinity', 'NaN']
    refused.forEach((value) => {
      expect(bucketUploadTimeoutMs({ BUCKET_UPLOAD_TIMEOUT_MS: value })).toBe(600_000)
    })
  })

  test('is capped at the longest delay a timer can hold', () => {
    expect(bucketUploadTimeoutMs({ BUCKET_UPLOAD_TIMEOUT_MS: String(MAX_TIMER_MS) })).toBe(
      MAX_TIMER_MS
    )
    expect(bucketUploadTimeoutMs({ BUCKET_UPLOAD_TIMEOUT_MS: String(MAX_TIMER_MS + 1) })).toBe(
      MAX_TIMER_MS
    )
  })
})
