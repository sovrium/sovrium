/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { stripStorageKeyUuidPrefix } from '@/domain/kernel/identity/storage-key'
import { buildUploadStorageKey } from './upload-key'

describe('buildUploadStorageKey', () => {
  test('keeps the filename after a random UUID prefix', () => {
    const key = Effect.runSync(buildUploadStorageKey('logo.png'))
    expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-logo\.png$/)
    expect(stripStorageKeyUuidPrefix(key)).toBe('logo.png')
    expect(Effect.runSync(buildUploadStorageKey('logo.png'))).not.toBe(key)
  })
})
