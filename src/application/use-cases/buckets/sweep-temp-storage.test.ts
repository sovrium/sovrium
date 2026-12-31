/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { StorageService } from '@/application/ports/services/storage-service'
import { makeSweepClock, sweepAgedTempFiles, sweepIntervalFor } from './sweep-temp-storage'

/** A store holding `keys`, all written at epoch 0; it counts lists and records deletes. */
const fakeStore = (keys: readonly string[]) => {
  const calls = { lists: 0, deleted: [] as string[] }
  const storage = StorageService.of({
    fileUnderOrganization: () => Effect.die('unexpected fileUnderOrganization'),
    upload: () => Effect.die('unexpected upload'),
    downloadBounded: () => Effect.die('unexpected downloadBounded'),
    delete: (key) =>
      Effect.sync(() => {
        calls.deleted.push(key)
      }),
    deleteUncataloguedBytes: () => Effect.die('unexpected deleteUncataloguedBytes'),
    getSignedUrl: () => Effect.die('unexpected getSignedUrl'),
    getMetadata: (key) =>
      Effect.succeed({
        key,
        size: 1,
        contentType: 'text/plain',
        lastModified: new Date(0).toISOString(),
      }),
    list: () =>
      Effect.sync(() => {
        calls.lists += 1
        return keys
      }),
    objectIdentity: () => Effect.die('unexpected objectIdentity'),
    hashObject: () => Effect.die('unexpected hashObject'),
    statObject: () => Effect.die('unexpected statObject'),
    findOtherSpelling: () => Effect.succeedNone,
    listPage: () => Effect.die('unexpected listPage'),
    catalogBuckets: () => Effect.die('unexpected catalogBuckets'),
    catalogFacts: () => Effect.die('unexpected catalogFacts'),
    getTotalBytes: Effect.die('unexpected getTotalBytes'),
  })
  return { storage, calls }
}

const env = { STORAGE_TEMP_CLEANUP_AFTER: '1000' }

describe('sweepAgedTempFiles throttle', () => {
  test('the interval is the TTL, capped at a minute', () => {
    expect(sweepIntervalFor(1500)).toBe(1500)
    expect(sweepIntervalFor(86_400_000)).toBe(60_000)
  })

  test('writes inside one interval list the folder once', async () => {
    const { storage, calls } = fakeStore(['tmp/automations/a.txt'])
    const clock = makeSweepClock()
    const at = (now: number) =>
      Effect.runPromise(
        sweepAgedTempFiles(storage, { clock, now: () => now }).pipe(
          Effect.provideService(ProcessEnv, env)
        )
      )
    await at(5000)
    await at(5500)
    await at(5999)
    expect(calls.lists).toBe(1)
    expect(calls.deleted).toEqual(['tmp/automations/a.txt'])
  })

  test('a write after the interval sweeps again (positive control)', async () => {
    const { storage, calls } = fakeStore(['tmp/automations/a.txt'])
    const clock = makeSweepClock()
    const at = (now: number) =>
      Effect.runPromise(
        sweepAgedTempFiles(storage, { clock, now: () => now }).pipe(
          Effect.provideService(ProcessEnv, env)
        )
      )
    await at(5000)
    await at(6000)
    expect(calls.lists).toBe(2)
  })

  test('a disabled TTL never lists, and never claims the clock', async () => {
    const { storage, calls } = fakeStore(['tmp/automations/a.txt'])
    const clock = makeSweepClock()
    await Effect.runPromise(
      sweepAgedTempFiles(storage, { clock, now: () => 1 }).pipe(
        Effect.provideService(ProcessEnv, { STORAGE_TEMP_CLEANUP_AFTER: '0' })
      )
    )
    await Effect.runPromise(
      sweepAgedTempFiles(storage, { clock, now: () => 2 }).pipe(
        Effect.provideService(ProcessEnv, env)
      )
    )
    expect(calls.lists).toBe(1)
  })
})
