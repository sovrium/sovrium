/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { StorageError, type StorageMembers } from '@/application/ports/services/storage-service'
import { forgettingVariantsOnWrite } from './storage-service-live'
import {
  evictTransformCacheForKey,
  getCachedTransform,
  setCachedTransform,
} from './transform-cache'

const CLOCK = { now: 1000, ttlMs: 600_000 }
const VARIANT = { bytes: new Uint8Array(4), contentType: 'image/png', etag: '"v"' }
const KEYS = ['cover.png', 'other.png'] as const

/** A store whose writes succeed, or fail when `failing`. */
const fakeStorage = (failing: boolean): StorageMembers => {
  const outcome = failing ? Effect.fail(new StorageError({ cause: 'down' })) : Effect.void
  return {
    upload: () => outcome,
    delete: () => outcome,
    deleteUncataloguedBytes: () => outcome,
  } as unknown as StorageMembers
}

/** Keep one variant of each test key. */
const keepVariants = () => KEYS.forEach((key) => setCachedTransform(`${key}|w=10`, VARIANT, 1000))

const cached = (key: string): boolean => getCachedTransform(`${key}|w=10`, CLOCK) !== undefined

afterEach(() => KEYS.forEach(evictTransformCacheForKey))

describe('forgettingVariantsOnWrite', () => {
  test('an upload over a key forgets that key’s variants, and only that key’s', async () => {
    keepVariants()
    const storage = forgettingVariantsOnWrite(fakeStorage(false))

    await Effect.runPromise(storage.upload('cover.png', new Uint8Array(1), 'image/png', 'gallery'))

    expect(cached('cover.png')).toBe(false)
    expect(cached('other.png')).toBe(true)
  })

  test('a delete forgets the deleted key’s variants', async () => {
    keepVariants()
    const storage = forgettingVariantsOnWrite(fakeStorage(false))

    await Effect.runPromise(storage.delete('cover.png', 'gallery'))

    expect(cached('cover.png')).toBe(false)
  })

  test('a delete of uncatalogued bytes forgets their variants', async () => {
    keepVariants()
    const storage = forgettingVariantsOnWrite(fakeStorage(false))

    await Effect.runPromise(storage.deleteUncataloguedBytes('cover.png'))

    expect(cached('cover.png')).toBe(false)
  })

  test('a failed write still forgets: it may have changed the bytes', async () => {
    keepVariants()
    const storage = forgettingVariantsOnWrite(fakeStorage(true))

    await Effect.runPromise(Effect.result(storage.delete('cover.png', 'gallery')))

    expect(cached('cover.png')).toBe(false)
  })
})
