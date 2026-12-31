/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { stripStorageKeyUuidPrefix } from '@/domain/kernel/identity/storage-key'
import { buildSeededStorageKey } from './upload-key'
import type { SeededAssetSlot } from './upload-key'

const slot: SeededAssetSlot = {
  table: 'events',
  key: 'jam',
  field: 'photos',
  position: 0,
  filename: 'photo.png',
  bytes: new Uint8Array([1, 2, 3]),
}

describe('buildSeededStorageKey', () => {
  test('is the same for the same row, field, position and bytes', () => {
    expect(buildSeededStorageKey(slot)).toBe(buildSeededStorageKey({ ...slot }))
  })

  test('changes when the bytes change', () => {
    expect(buildSeededStorageKey({ ...slot, bytes: new Uint8Array([1, 2, 4]) })).not.toBe(
      buildSeededStorageKey(slot)
    )
  })

  test('differs between two slots holding the same bytes', () => {
    const keys = [
      buildSeededStorageKey(slot),
      buildSeededStorageKey({ ...slot, position: 1 }),
      buildSeededStorageKey({ ...slot, key: 'other' }),
      buildSeededStorageKey({ ...slot, field: 'cover' }),
      buildSeededStorageKey({ ...slot, table: 'posts' }),
      buildSeededStorageKey({ ...slot, organizationId: 'org-a' }),
      buildSeededStorageKey({ ...slot, organizationId: 'org-b' }),
    ]
    expect(new Set(keys).size).toBe(keys.length)
  })

  test('has the UUID-prefix shape every reader strips', () => {
    const key = buildSeededStorageKey(slot)
    expect(key).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}-photo\.png$/
    )
    expect(stripStorageKeyUuidPrefix(key)).toBe('photo.png')
  })
})
