/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAtMost } from './request-body'

/** A body sent in `count` pieces of one byte each. */
const inPieces = (count: number): ReadableStream<Uint8Array> =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      Array.from({ length: count }).forEach((_, i) => controller.enqueue(new Uint8Array([i % 256])))
      controller.close()
    },
  })

describe('readAtMost', () => {
  test('reads a body up to its limit, and no body as an empty one', async () => {
    expect(await readAtMost(inPieces(5), 5)).toEqual(new Uint8Array([0, 1, 2, 3, 4]))
    expect(await readAtMost(null, 5)).toEqual(new Uint8Array(0))
  })

  test('gives up a body at the first byte past its limit', async () => {
    const pulled = { count: 0, cancelled: false }
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled.count += 1
        controller.enqueue(new Uint8Array(10))
      },
      cancel() {
        pulled.cancelled = true
      },
    })
    expect(await readAtMost(endless, 25)).toBeUndefined()
    expect(pulled.cancelled).toBe(true)
    expect(pulled.count).toBeLessThan(6)
  })

  // Milliseconds when the work grows with the body, minutes when it grows with its square.
  test('reads a body sent in 500,000 pieces in time with their number', async () => {
    const read = await readAtMost(inPieces(500_000), 1024 * 1024)
    expect(read).toHaveLength(500_000)
    expect(read?.[499_999]).toBe(499_999 % 256)
  }, 20_000)
})
