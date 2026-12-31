/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Result } from 'effect'
import { isStorageObjectNotFound } from '@/application/ports/services/storage-service'
import { s3StoredSize as s3StoredSizeEffect, storedObjectSize } from './stored-object-size'

const s3StoredSize = (...args: Parameters<typeof s3StoredSizeEffect>) =>
  Effect.runPromise(s3StoredSizeEffect(...args))

const sizeOf = (key: string, read: () => Promise<number | undefined>) =>
  Effect.runPromise(Effect.result(storedObjectSize(key, read)))

describe('storedObjectSize', () => {
  test('answers the size the store reports', async () => {
    const outcome = await sizeOf('deployments/crm/r4.tar.gz', async () => 4096)
    expect(Result.isSuccess(outcome) && outcome.success).toEqual({ size: 4096 })
  })

  test('nothing stored under the key is the not-found verdict, naming the key', async () => {
    const outcome = await sizeOf('deployments/crm/never.tar.gz', async () => undefined)
    expect(Result.isFailure(outcome)).toBe(true)
    if (Result.isFailure(outcome)) {
      expect(isStorageObjectNotFound(outcome.failure)).toBe(true)
      expect(String((outcome.failure.cause as Error).message)).toContain(
        'deployments/crm/never.tar.gz'
      )
    }
  })

  test.each([Number.NaN, -1, 1.5, Number.POSITIVE_INFINITY])(
    'a store reporting no usable size (%p) fails naming the key, never as a size',
    async (reported) => {
      const outcome = await sizeOf('deployments/crm/odd.tar.gz', async () => reported)
      expect(Result.isFailure(outcome)).toBe(true)
      if (Result.isFailure(outcome)) {
        expect(isStorageObjectNotFound(outcome.failure)).toBe(false)
        expect(String(outcome.failure.cause)).toContain('deployments/crm/odd.tar.gz')
      }
    }
  )

  test('a store that cannot answer fails, carrying its cause', async () => {
    const outage = new Error('connection reset')
    const outcome = await sizeOf('k', () => Promise.reject(outage))
    expect(Result.isFailure(outcome) && outcome.failure.cause).toBe(outage)
  })
})

/** An S3 client whose `stat` answers `answer` for every key, recording each key asked. */
const s3Answering = (answer: () => Promise<{ readonly size: number }>) => {
  const asked: string[] = []
  const client = {
    file: (key: string) => {
      asked.push(key)
      return { stat: answer }
    },
  } as unknown as Bun.S3Client
  return { client, asked }
}

describe('s3StoredSize', () => {
  test('reads the size from a HEAD on the key', async () => {
    const { client, asked } = s3Answering(async () => ({ size: 2048 }))
    expect(await s3StoredSize(client, 'fleet', 'deployments/crm/r4.tar.gz')).toBe(2048)
    expect(asked).toEqual(['deployments/crm/r4.tar.gz'])
  })

  test('a NoSuchKey answer means nothing is stored, and is not retried', async () => {
    const { client, asked } = s3Answering(() =>
      Promise.reject(
        Object.assign(new Error('The specified key does not exist.'), {
          code: 'NoSuchKey',
        })
      )
    )
    expect(await s3StoredSize(client, 'fleet', 'deployments/crm/never.tar.gz')).toBeUndefined()
    expect(asked).toHaveLength(1)
  })

  test('a permanent refusal other than a missing key reaches the caller', async () => {
    const denied = Object.assign(new Error('Access Denied'), { code: 'AccessDenied' })
    const { client } = s3Answering(() => Promise.reject(denied))
    await expect(s3StoredSize(client, 'fleet', 'k')).rejects.toBe(denied)
  })
})
