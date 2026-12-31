/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { createDownloadBuffer, FIRST_MAX_BYTES } from './download-buffer'

const CHUNK = 32 * 1024

/** Feed `size` bytes in 32 KiB chunks; answer the bytes and the largest capacity seen. */
const fill = (size: number, maxBytes: number, announced?: number) => {
  const held = createDownloadBuffer(maxBytes, announced)
  const chunk = new Uint8Array(CHUNK).fill(1)
  const fed = Array.from({ length: Math.ceil(size / CHUNK) }, (_, index) =>
    chunk.subarray(0, Math.min(CHUNK, size - index * CHUNK))
  )
  const peak = fed.reduce((largest, piece) => {
    held.add(piece)
    return Math.max(largest, held.capacity())
  }, held.capacity())
  return { held, peak }
}

describe('createDownloadBuffer', () => {
  test('an announced size under the first allocation is held once, in one buffer of exactly that size', () => {
    const { held, peak } = fill(4 * 1024 * 1024, 100 * 1024 * 1024, 4 * 1024 * 1024)
    expect(peak).toBe(4 * 1024 * 1024)
    expect(held.bytes().byteLength).toBe(4 * 1024 * 1024)
    expect(held.bytes().buffer.byteLength).toBe(4 * 1024 * 1024)
  })

  test('an announced 2^40 bytes allocates at most 8 MiB first, and a small file is handed on sized to it', () => {
    const held = createDownloadBuffer(256 * 1024 * 1024, 2 ** 40)
    expect(held.capacity()).toBe(FIRST_MAX_BYTES)
    held.add(new Uint8Array(1000).fill(7))
    expect(held.bytes().byteLength).toBe(1000)
    expect(held.bytes().buffer.byteLength).toBe(1000)
  })

  test('a file of exactly the bound is held whole, and one byte more is refused', () => {
    const bound = 20 * 1024 * 1024
    const { held, peak } = fill(bound, bound, bound)
    expect(held.over()).toBe(false)
    expect(peak).toBe(bound)
    expect(held.bytes().byteLength).toBe(bound)
    expect(held.add(new Uint8Array(1))).toBe(false)
    expect(held.over()).toBe(true)
  })

  test('without a size, the buffer grows by doubling and stays under twice the file', () => {
    const size = 3 * 1024 * 1024 + 17
    const { held, peak } = fill(size, 100 * 1024 * 1024)
    expect(held.bytes().byteLength).toBe(size)
    expect(peak).toBeLessThan(2 * size)
  })

  test('the buffer never grows past the bound', () => {
    const { peak } = fill(1_000_000, 1_000_000)
    expect(peak).toBeLessThanOrEqual(1_000_000)
  })

  test('past the bound nothing more is kept and the buffer is released', () => {
    const { held } = fill(70_000, 65_536, 1000)
    expect(held.over()).toBe(true)
    expect(held.capacity()).toBe(0)
    expect(held.add(new Uint8Array(1))).toBe(false)
  })

  test('the bytes are the ones fed, in order', () => {
    const held = createDownloadBuffer(1024)
    held.add(Uint8Array.of(1, 2))
    held.add(Uint8Array.of(3))
    expect([...held.bytes()]).toEqual([1, 2, 3])
  })

  test('measured: a 64 MiB download with its size announced adds about 64 MiB to the heap', () => {
    // `external` counts a typed array's store. `arrayBuffers` misses one whose
    // `.buffer` nothing has read, which is what the download buffer holds.
    Bun.gc(true)
    const before = process.memoryUsage().external
    const { held } = fill(64 * 1024 * 1024, 256 * 1024 * 1024, 64 * 1024 * 1024)
    Bun.gc(true)
    const added = process.memoryUsage().external - before
    expect(held.bytes().byteLength).toBe(64 * 1024 * 1024)
    // One copy of the file (the feeding chunk is shared): well under twice its size,
    // and well over nothing, which is what a counter blind to the buffer would read.
    expect(added).toBeLessThan(1.5 * 64 * 1024 * 1024)
    expect(added).toBeGreaterThan(0.5 * 64 * 1024 * 1024)
  })
})
