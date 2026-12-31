/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { StorageError } from '@/application/ports/services/storage-service'
import { attemptStorage, toStorageError } from './storage-attempt'

describe('toStorageError', () => {
  test('wraps the cause unchanged', () => {
    const cause = new Error('disk full')
    const error = toStorageError(cause)
    expect(error).toBeInstanceOf(StorageError)
    expect(error.cause).toBe(cause)
  })
})

describe('attemptStorage', () => {
  test('succeeds with what the call resolves', async () => {
    expect(await Effect.runPromise(attemptStorage(async () => 42))).toBe(42)
  })

  test('fails with a StorageError carrying the rejection', async () => {
    const cause = new Error('ECONNRESET')
    const error = await Effect.runPromise(Effect.flip(attemptStorage(() => Promise.reject(cause))))
    expect(error).toBeInstanceOf(StorageError)
    expect(error.cause).toBe(cause)
  })

  test('runs an Effect driver call in the caller, its failure as a StorageError', async () => {
    const cause = new Error('SlowDown')
    expect(await Effect.runPromise(attemptStorage(Effect.succeed('k')))).toBe('k')
    const error = await Effect.runPromise(Effect.flip(attemptStorage(Effect.fail(cause))))
    expect(error).toBeInstanceOf(StorageError)
    expect(error.cause).toBe(cause)
  })

  test('opens no new fiber for an Effect driver call: the caller span reaches it', async () => {
    const seen = await Effect.runPromise(
      attemptStorage(Effect.currentSpan.pipe(Effect.map((span) => span.name))).pipe(
        Effect.withSpan('caller')
      )
    )
    expect(seen).toBe('caller')
  })
})
