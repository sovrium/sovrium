/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import { hashStream, readStreamWithin } from './bounded-read'

/** A stream of `chunk`-byte pieces, `total` bytes in all (endless when omitted), counting what it handed out. */
const countingStream = (chunk: number, total = Number.POSITIVE_INFINITY) => {
  const state = { handed: 0, cancelled: false }
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const size = Math.min(chunk, total - state.handed)
      if (size <= 0) {
        controller.close()
        return
      }
      state.handed += size
      controller.enqueue(new Uint8Array(size).fill(7))
    },
    cancel() {
      state.cancelled = true
    },
  })
  return { stream, state }
}

describe('readStreamWithin', () => {
  test('reads a stream within the cap whole', async () => {
    const { stream } = countingStream(10, 35)
    const bytes = await readStreamWithin(stream, 35)
    expect(bytes?.length).toBe(35)
    expect(bytes?.every((byte) => byte === 7)).toBe(true)
  })

  test('stops an endless stream once it passes the cap, and cancels it', async () => {
    const { stream, state } = countingStream(64)
    const bytes = await readStreamWithin(stream, 1000)
    expect(bytes).toBeUndefined()
    expect(state.cancelled).toBe(true)
    // Read up to the first piece past the cap, plus what the stream queued ahead.
    expect(state.handed).toBeLessThanOrEqual(1000 + 64 * 3)
  })

  test('a stream one byte past the cap is over it', async () => {
    const { stream } = countingStream(10, 101)
    expect(await readStreamWithin(stream, 100)).toBeUndefined()
  })

  test('an aborted read cancels the stream and rejects', async () => {
    const { stream, state } = countingStream(8)
    const controller = new AbortController()
    controller.abort(new Error('deadline'))
    await expect(readStreamWithin(stream, 1_000_000, controller.signal)).rejects.toThrow()
    expect(state.cancelled).toBe(true)
  })
})

describe('hashStream', () => {
  test('answers the length and SHA-256 of every piece the stream handed out', async () => {
    const { stream, state } = countingStream(10, 35)
    const hashed = await hashStream(stream)
    const expected = createHash('sha256').update(new Uint8Array(35).fill(7)).digest('hex')
    expect(hashed).toEqual({ size: 35, sha256: expected })
    expect(state.handed).toBe(35)
  })

  test('an empty stream is the hash of no bytes', async () => {
    const { stream } = countingStream(10, 0)
    expect(await hashStream(stream)).toEqual({
      size: 0,
      sha256: createHash('sha256').digest('hex'),
    })
  })

  test('an aborted read of an endless stream rejects and cancels it', async () => {
    const { stream, state } = countingStream(64)
    const controller = new AbortController()
    const hashing = hashStream(stream, controller.signal)
    controller.abort(new Error('deadline'))
    await expect(hashing).rejects.toThrow('deadline')
    expect(state.cancelled).toBe(true)
  })
})
