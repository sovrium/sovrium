/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readCappedStream } from './from-url'

/**
 * The 1 MB cap on a fetched config, and the thing that makes it a cap.
 *
 * A CLI spec covers the REFUSAL end to end, against a 2 MB fixture. What it cannot
 * see is how much was read before the refusal: the exit code, the stderr and the
 * absent scaffold are the same whether the body was streamed or bought whole.
 *
 * So the oracle has to be the READS, which means driving the function with a stream
 * that counts its own pulls. That is what these do.
 */
describe('readCappedStream', () => {
  const CHUNK_BYTES = 256 * 1024
  const MEGABYTE = 1024 * 1024

  /**
   * A body of `chunks` fixed-size chunks that records how many were pulled.
   *
   * `pull` rather than a pre-filled queue: a `ReadableStream` only calls `pull`
   * when the consumer asks for more, so the counter measures demand rather than
   * production. Built with `highWaterMark: 0` so the stream does not helpfully
   * pre-fetch one chunk of its own accord and make the count off by one.
   */
  const countingBody = (
    chunks: number,
    chunkBytes: number = CHUNK_BYTES
  ): { readonly body: ReadableStream<Uint8Array>; readonly pulled: () => number } => {
    const state = { served: 0 }
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (state.served >= chunks) {
            controller.close()
            return
          }
          state.served += 1
          controller.enqueue(new Uint8Array(chunkBytes).fill(0x78))
        },
      },
      { highWaterMark: 0 }
    )
    return { body, pulled: () => state.served }
  }

  test('reads a small document whole', async () => {
    const body = new Blob(['name: small\n']).stream()

    const read = await readCappedStream(body as ReadableStream<Uint8Array>)

    expect(read.overflowed).toBe(false)
    expect(read.text).toBe('name: small\n')
  })

  test('STOPS PULLING once past 1 MB, instead of buffering the whole body', async () => {
    // 8 chunks of 256 KB = 2 MB, the size a CLI init remote spec's fixture serves.
    // The limit is crossed by the fifth chunk (1.25 MB), so that is the last one
    // read — four more remain unasked-for.
    const { body, pulled } = countingBody(8)

    const read = await readCappedStream(body)

    expect(read.overflowed).toBe(true)
    expect(
      pulled(),
      `the whole body was pulled before the cap fired, so the limit is a complaint about a ` +
        `document already in memory rather than a bound on what is read`
    ).toBeLessThan(8)
    // And it is not merely "fewer": it is the smallest number that can decide.
    expect(pulled()).toBe(Math.floor(MEGABYTE / CHUNK_BYTES) + 1)
  })

  test('holds against a publisher that sends one chunk at a time', async () => {
    // The adversarial shape: 8 KB chunks, so a naive implementation that only
    // checked every N reads, or trusted Content-Length, would read for a long
    // time. 256 chunks of 8 KB is 2 MB.
    const { body, pulled } = countingBody(256, 8 * 1024)

    const read = await readCappedStream(body)

    expect(read.overflowed).toBe(true)
    expect(pulled()).toBe(Math.floor(MEGABYTE / (8 * 1024)) + 1)
  })

  test('accepts a document exactly at the limit, and refuses one byte more', async () => {
    // The boundary is `> MAX`, not `>=`: a document of exactly 1 MB is legal, so
    // an off-by-one here would refuse a config the message says is fine.
    const atLimit = await readCappedStream(
      new Blob([new Uint8Array(MEGABYTE)]).stream() as ReadableStream<Uint8Array>
    )
    expect(atLimit.overflowed).toBe(false)

    const overLimit = await readCappedStream(
      new Blob([new Uint8Array(MEGABYTE + 1)]).stream() as ReadableStream<Uint8Array>
    )
    expect(overLimit.overflowed).toBe(true)
  })

  test('keeps a multi-byte character split across a chunk boundary intact', async () => {
    // Why the decode is incremental (`stream: true`) rather than per chunk: a
    // per-chunk `decode()` turns a half-read `é` into two replacement characters,
    // which would corrupt a perfectly legal config rather than refuse it.
    const utf8 = new TextEncoder().encode('name: café-app\n')
    const split = utf8.findIndex((byte) => byte === 0xc3) + 1

    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(utf8.slice(0, split))
        controller.enqueue(utf8.slice(split))
        controller.close()
      },
    })

    const read = await readCappedStream(body)

    expect(read.overflowed).toBe(false)
    expect(read.text).toBe('name: café-app\n')
  })
})
