/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, type Result } from 'effect'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import {
  FILE_SOURCE_MAX_BYTES,
  isStorageObjectNotFound,
  isStorageObjectTooLarge,
  StorageError,
  StorageService,
  storageObjectNotFound,
  storageObjectTooLarge,
  UNATTRIBUTED_BUCKET,
} from '@/application/ports/services/storage-service'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { probeStoredFile, readRecordedFile, recordedSizeOf } from './recorded-file-read'
import type { BucketBinding } from '@/application/ports/services/storage-service'

/**
 * A stored file is read only up to the size the catalogue records for it, so a
 * file whose bytes on disk outgrew its catalogue row is never read past it.
 */

interface Store {
  /** The size the catalogue records, or `undefined` when the key has no row. */
  readonly recorded: number | undefined
  /** The bytes the object store holds, or `undefined` when nothing is there. */
  readonly bytes: Uint8Array | undefined
  /** The size the object store reports, when it differs from `bytes`. */
  readonly reported?: number
}

const notFound = (key: string) => new StorageError({ cause: storageObjectNotFound(key) })

/** A store answering from `store`; every bounded read is noted with its cap. */
const storeOf = (store: Store, caps: number[]) =>
  StorageService.of({
    downloadBounded: (key: string, _bucket: BucketBinding, maxBytes: number) => {
      caps.push(maxBytes)
      if (store.bytes === undefined) return Effect.fail(notFound(key))
      return (store.reported ?? store.bytes.length) > maxBytes
        ? Effect.fail(new StorageError({ cause: storageObjectTooLarge(key, maxBytes) }))
        : Effect.succeed(store.bytes)
    },
    getMetadata: (key: string) =>
      store.recorded === undefined
        ? Effect.fail(notFound(key))
        : Effect.succeed({
            key,
            contentType: 'application/pdf',
            size: store.recorded,
            lastModified: '2026-10-19T08:00:00.000Z',
          }),
    statObject: (key: string) =>
      store.bytes === undefined
        ? Effect.fail(notFound(key))
        : Effect.succeed({ size: store.reported ?? store.bytes.length }),
  } as unknown as StorageService['Service'])

const run = <A>(
  store: Store,
  program: Effect.Effect<A, StorageError, StorageService | OrganizationBoundary>
): Promise<{ readonly result: Result.Result<A, StorageError>; readonly caps: number[] }> => {
  const caps: number[] = []
  return Effect.runPromise(
    Effect.result(program).pipe(
      withinReach(NEUTRAL_REACH),
      Effect.provideService(StorageService, storeOf(store, caps))
    )
  ).then((result) => ({ result, caps }))
}

const bytesOf = (size: number): Uint8Array => new Uint8Array(size).fill(1)

describe('readRecordedFile', () => {
  test('reads a file whose bytes match its catalogue row, capped at the recorded size', async () => {
    const { result, caps } = await run(
      { recorded: 12, bytes: bytesOf(12) },
      readRecordedFile('docs/a.pdf', 'docs')
    )
    expect(caps).toEqual([12])
    expect(result._tag === 'Success' && result.success.length).toBe(12)
  })

  test('refuses a file whose bytes outgrew its catalogue row, past the recorded size', async () => {
    const { result } = await run(
      { recorded: 12, bytes: bytesOf(5000) },
      readRecordedFile('docs/a.pdf', 'docs')
    )
    expect(result._tag === 'Failure' && isStorageObjectTooLarge(result.failure)).toBe(true)
  })

  test('a key with no catalogue row in a bucket is not found, and nothing is read', async () => {
    const { result, caps } = await run(
      { recorded: undefined, bytes: bytesOf(12) },
      readRecordedFile('docs/a.pdf', 'docs')
    )
    expect(result._tag === 'Failure' && isStorageObjectNotFound(result.failure)).toBe(true)
    expect(caps).toEqual([])
  })

  test('an unattributed read of a key with no row is capped at the size the store reports', async () => {
    const { result, caps } = await run(
      { recorded: undefined, bytes: bytesOf(30) },
      readRecordedFile('runs/out.pdf', UNATTRIBUTED_BUCKET)
    )
    expect(caps).toEqual([30])
    expect(result._tag === 'Success' && result.success.length).toBe(30)
  })

  test('an unattributed read of a key with no row is refused past the fixed ceiling, unread', async () => {
    const { result, caps } = await run(
      { recorded: undefined, bytes: bytesOf(1), reported: FILE_SOURCE_MAX_BYTES + 1 },
      readRecordedFile('runs/out.pdf', UNATTRIBUTED_BUCKET)
    )
    expect(result._tag === 'Failure' && isStorageObjectTooLarge(result.failure)).toBe(true)
    expect(caps).toEqual([])
  })

  test('an unattributed read of a key with no row at the fixed ceiling is read', async () => {
    const { result, caps } = await run(
      { recorded: undefined, bytes: bytesOf(1), reported: FILE_SOURCE_MAX_BYTES },
      readRecordedFile('runs/out.pdf', UNATTRIBUTED_BUCKET)
    )
    expect(result._tag).toBe('Success')
    expect(caps).toEqual([FILE_SOURCE_MAX_BYTES])
  })
})

describe('recordedSizeOf', () => {
  test('is the catalogued size, with nothing read', async () => {
    const { result, caps } = await run(
      { recorded: 42, bytes: bytesOf(42) },
      recordedSizeOf('docs/a.pdf', 'docs')
    )
    expect(result._tag === 'Success' && result.success).toBe(42)
    expect(caps).toEqual([])
  })
})

describe('probeStoredFile', () => {
  test('answers for a stored file without reading it past its first piece', async () => {
    const { result, caps } = await run(
      { recorded: 5000, bytes: bytesOf(5000) },
      probeStoredFile('docs/a.pdf', 'docs')
    )
    expect(result._tag).toBe('Success')
    expect(caps).toEqual([0])
  })

  test('an empty stored file is there too', async () => {
    const { result } = await run(
      { recorded: 0, bytes: new Uint8Array(0) },
      probeStoredFile('docs/a.pdf', 'docs')
    )
    expect(result._tag).toBe('Success')
  })

  test('a key nothing holds is not found', async () => {
    const { result } = await run(
      { recorded: undefined, bytes: undefined },
      probeStoredFile('docs/a.pdf', 'docs')
    )
    expect(result._tag === 'Failure' && isStorageObjectNotFound(result.failure)).toBe(true)
  })
})
