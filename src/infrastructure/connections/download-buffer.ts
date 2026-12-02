/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The bytes of one download, held once, in ONE buffer.
 *
 * The first allocation is the size the server announced, when it gave one,
 * but never more than {@link FIRST_MAX_BYTES} nor the bound: an announced size
 * is the server's word, not a reason to reserve the whole bound at once. From
 * there, and without an announced size, the buffer grows by doubling, never
 * past the bound, its bytes copied once per growth. Nothing is kept per chunk
 * (no list of chunks, no array rebuilt). The bytes are handed on as a view of
 * that buffer, or, when they fill less than half of it, as a copy sized to
 * them, so a large allocation is not kept alive by a small file.
 *
 * Each chunk is counted against the bound before it is copied: past it, the
 * buffer is released and nothing more is kept.
 */

/** The first capacity when the server announced no size. */
const INITIAL_BYTES = 64 * 1024

/** The largest first allocation, whatever size the server announced. */
export const FIRST_MAX_BYTES = 8 * 1024 * 1024

export interface DownloadBuffer {
  /** Copy `chunk` in; `false` (nothing kept, the buffer released) once the total passes the bound. */
  readonly add: (chunk: Uint8Array) => boolean
  /** Whether a chunk took the total past the bound. */
  readonly over: () => boolean
  /** The bytes received: a view of the one buffer, or a copy when they fill under half of it. */
  readonly bytes: () => Uint8Array
  /** The bytes the buffer holds now, for the peak a test measures. */
  readonly capacity: () => number
}

/**
 * A buffer for a download of at most `maxBytes`, sized from `announced`
 * when the server gave a size.
 */
export const createDownloadBuffer = (maxBytes: number, announced?: number): DownloadBuffer => {
  const first =
    announced !== undefined && Number.isSafeInteger(announced) && announced > 0
      ? Math.min(announced, maxBytes, FIRST_MAX_BYTES)
      : Math.min(INITIAL_BYTES, maxBytes)
  const state = { buffer: new Uint8Array(first), received: 0, over: false }
  const grow = (needed: number): void => {
    const larger = new Uint8Array(Math.min(maxBytes, Math.max(needed, state.buffer.length * 2)))
    larger.set(state.buffer.subarray(0, state.received))
    state.buffer = larger
  }
  return {
    add: (chunk) => {
      if (state.over) return false
      const needed = state.received + chunk.byteLength
      if (needed > maxBytes) {
        state.over = true
        state.buffer = new Uint8Array(0)
        return false
      }
      if (needed > state.buffer.length) grow(needed)
      state.buffer.set(chunk, state.received)
      state.received = needed
      return true
    },
    over: () => state.over,
    bytes: () => {
      if (state.received === state.buffer.length) return state.buffer
      return state.received * 2 < state.buffer.length
        ? state.buffer.slice(0, state.received)
        : state.buffer.subarray(0, state.received)
    },
    capacity: () => state.buffer.length,
  }
}
