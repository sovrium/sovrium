/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An S3 write is bounded by its progress: held below E2E with a double of the
 * store (an injected client, never `mock.module()`), on real timers shrunk to
 * milliseconds.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { isAbandonedS3Request } from '@/domain/errors/s3-timeout-error'
import { claimStaleAfterMs } from './catalog-claim'
import { s3Upload, s3UploadCreateOnly } from './s3-adapter'
import { watchWriteProgress } from './s3-write-progress'

const SLICE = 1024
const content = new Uint8Array(16 * SLICE).map((_, index) => index % 251)

/** A blob whose stream hands out `SLICE`-byte slices, as a spooled file read from disk does. */
class SlicedBlob extends Blob {
  constructor() {
    super([content])
  }

  override stream(): ReadableStream<Uint8Array<ArrayBuffer>> {
    const state = { next: 0 }
    return new ReadableStream({
      pull: (controller) => {
        if (state.next === 16) {
          controller.close()
          return
        }
        controller.enqueue(content.slice(state.next * SLICE, (state.next + 1) * SLICE))
        state.next += 1
      },
    })
  }
}

const sliced = (): Blob => new SlicedBlob()

/**
 * What the store double saw of one write: the bytes it read, whether the
 * stream it was handed failed (the client's abort), and whether it stored
 * an object.
 */
interface StoreSeen {
  bytes: number
  failed: boolean
  stored: boolean
}

/**
 * A store double that reads the write's stream, waiting `pauseMs` between
 * slices, and stops reading for good after `stopAfter` slices. A stream that
 * fails aborts the write: nothing is stored, as Bun's client aborts the
 * multipart upload.
 */
const storeDouble = (options: { readonly pauseMs: number; readonly stopAfter?: number }) => {
  const seen: StoreSeen = { bytes: 0, failed: false, stored: false }
  const read = async (body: ReadableStream<Uint8Array>): Promise<number> => {
    const reader = body.getReader()
    try {
      for (let slice = 0; ; slice += 1) {
        if (options.stopAfter !== undefined && slice >= options.stopAfter) {
          // The link went quiet: the store never asks for more.
          await reader.closed
        }
        const { done, value } = await reader.read()
        if (done) break
        seen.bytes += value.length
        await Bun.sleep(options.pauseMs)
      }
    } catch (cause) {
      seen.failed = true
      throw cause
    }
    seen.stored = true
    return seen.bytes
  }
  const client = {
    write: async (_key: string, data: Response) => {
      if (data.body === null) throw new TypeError('a write must reach the client as a stream')
      return read(data.body)
    },
    exists: async () => false,
    presign: () => 'https://s3.test/bucket/key',
  } as unknown as Bun.S3Client
  return { client, read, seen }
}

const params = (client: Bun.S3Client) => ({
  client,
  bucket: 'b',
  key: 'recordings/call.webm',
  content: sliced(),
  mimeType: 'video/webm',
})

const failureOf = async (effect: Effect.Effect<unknown, unknown>): Promise<unknown> => {
  const result = await Effect.runPromise(Effect.result(effect))
  return result._tag === 'Failure' ? result.failure : undefined
}

describe('an S3 write bounded by its progress', () => {
  test('a write that keeps moving is never cut, however long it takes in all', async () => {
    const store = storeDouble({ pauseMs: 10 })
    // 16 slices at 10 ms each: five times the stall window, in all.
    await Effect.runPromise(s3Upload(params(store.client), { stallMs: 40, ceilingMs: 5000 }))
    expect(store.seen).toEqual({ bytes: content.length, failed: false, stored: true })
  })

  test('a write the store stops taking is aborted: its stream fails, nothing is stored, and the failure is a storage timeout', async () => {
    const store = storeDouble({ pauseMs: 1, stopAfter: 3 })
    const failure = await failureOf(
      s3Upload(params(store.client), { stallMs: 40, ceilingMs: 5000 })
    )
    expect(isAbandonedS3Request(failure)).toBe(true)
    expect((failure as { readonly _tag?: string })._tag).toBe('S3TimeoutError')
    expect(store.seen.failed).toBe(true)
    expect(store.seen.stored).toBe(false)
    expect(store.seen.bytes).toBe(3 * SLICE)
  })

  test('a write past the upload ceiling is given up and aborted, even while it moves', async () => {
    const store = storeDouble({ pauseMs: 20 })
    const failure = await failureOf(
      s3Upload(params(store.client), { stallMs: 1000, ceilingMs: 60 })
    )
    expect(isAbandonedS3Request(failure)).toBe(true)
    // The stream is failed once the write is given up, so the store stores nothing.
    await Bun.sleep(50)
    expect(store.seen.stored).toBe(false)
  })

  test('the conditional PUT of a create-only write is aborted the same way', async () => {
    const store = storeDouble({ pauseMs: 1, stopAfter: 2 })
    const failure = await failureOf(
      s3UploadCreateOnly(
        { ...params(store.client), recordSend: async () => true },
        async (_url, init) => {
          await store.read(init.body as ReadableStream<Uint8Array>)
          return new Response(null, { status: 200 })
        },
        { stallMs: 40, ceilingMs: 5000 }
      )
    )
    expect(isAbandonedS3Request(failure)).toBe(true)
    expect(store.seen.failed).toBe(true)
    expect(store.seen.stored).toBe(false)
  })
})

describe('watchWriteProgress', () => {
  test('hands the store every byte, in order, when it reads to the end', async () => {
    const watched = watchWriteProgress(sliced(), 1000)
    const read = new Uint8Array(await new Response(watched.body).arrayBuffer())
    watched.stop()
    expect(read).toEqual(content)
    expect(watched.stalled()).toBe(false)
  })

  test('bytes held in memory are watched the same way', async () => {
    const watched = watchWriteProgress(content, 1000)
    expect(new Uint8Array(await new Response(watched.body).arrayBuffer())).toEqual(content)
    watched.stop()
  })
})

describe('claimStaleAfterMs', () => {
  test('is fifteen minutes under the default ten-minute upload ceiling', () => {
    expect(claimStaleAfterMs(600_000)).toBe(15 * 60_000)
  })

  test('outlasts a longer upload ceiling by five minutes', () => {
    expect(claimStaleAfterMs(30 * 60_000)).toBe(35 * 60_000)
  })
})
