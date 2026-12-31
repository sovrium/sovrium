/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import {
  parseStorageTempCleanupAfter,
  DEFAULT_STORAGE_TEMP_CLEANUP_AFTER_MS,
} from './storage-temp-cleanup-after'

describe('parseStorageTempCleanupAfter', () => {
  test('default is 24 hours', () => {
    expect(DEFAULT_STORAGE_TEMP_CLEANUP_AFTER_MS).toBe(86_400_000)
    expect(parseStorageTempCleanupAfter({})).toBe(86_400_000)
    expect(parseStorageTempCleanupAfter({ STORAGE_TEMP_CLEANUP_AFTER: '' })).toBe(86_400_000)
    expect(parseStorageTempCleanupAfter({ STORAGE_TEMP_CLEANUP_AFTER: '   ' })).toBe(86_400_000)
  })

  test('parses a positive integer verbatim', () => {
    expect(parseStorageTempCleanupAfter({ STORAGE_TEMP_CLEANUP_AFTER: '1500' })).toBe(1500)
    expect(parseStorageTempCleanupAfter({ STORAGE_TEMP_CLEANUP_AFTER: ' 3600000 ' })).toBe(
      3_600_000
    )
  })

  test('zero disables sweeping', () => {
    expect(parseStorageTempCleanupAfter({ STORAGE_TEMP_CLEANUP_AFTER: '0' })).toBe(0)
  })

  test('negative and non-numeric values fall back to the default', () => {
    // A malformed value must never read as "disabled" — that would silently
    // reintroduce unbounded temp-storage growth.
    expect(parseStorageTempCleanupAfter({ STORAGE_TEMP_CLEANUP_AFTER: '-1' })).toBe(86_400_000)
    expect(parseStorageTempCleanupAfter({ STORAGE_TEMP_CLEANUP_AFTER: 'abc' })).toBe(86_400_000)
    expect(parseStorageTempCleanupAfter({ STORAGE_TEMP_CLEANUP_AFTER: 'off' })).toBe(86_400_000)
  })
})
