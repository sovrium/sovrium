/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DEFAULT_MAX_FILE_SIZE, resolveGlobalMaxFileSize } from './storage-file-size'

describe('resolveGlobalMaxFileSize', () => {
  test('reads STORAGE_MAX_FILE_SIZE in bytes', () => {
    expect(resolveGlobalMaxFileSize({ STORAGE_MAX_FILE_SIZE: '1024' })).toBe(1024)
  })

  test('falls back to 100 MB when unset or empty', () => {
    expect(resolveGlobalMaxFileSize({})).toBe(DEFAULT_MAX_FILE_SIZE)
    expect(resolveGlobalMaxFileSize({ STORAGE_MAX_FILE_SIZE: '' })).toBe(DEFAULT_MAX_FILE_SIZE)
  })

  test('names no cap for a value that is not a positive size', () => {
    expect(resolveGlobalMaxFileSize({ STORAGE_MAX_FILE_SIZE: 'none' })).toBeUndefined()
    expect(resolveGlobalMaxFileSize({ STORAGE_MAX_FILE_SIZE: '0' })).toBeUndefined()
  })
})
