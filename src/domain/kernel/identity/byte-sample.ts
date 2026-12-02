/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { JUDGE_PREFIX_BYTES, SAMPLE_TAIL_BYTES, type ByteSample } from './attachment-content-type'

/**
 * A file's sample as it streams in: its first bytes, its last bytes so far,
 * and how many bytes have passed. However large the file, it holds at most
 * {@link JUDGE_PREFIX_BYTES} of head and {@link SAMPLE_TAIL_BYTES} of tail plus
 * the slice that last arrived, which is all the content judge reads
 * ({@link ByteSample}).
 */
export interface StreamingSample {
  readonly head: Uint8Array
  /** The last slices, oldest first: together at least the tail, at most one slice more. */
  readonly tailSlices: readonly Uint8Array[]
  readonly tailBytes: number
  readonly length: number
}

/** The sample of a file no byte of which has arrived yet. */
export const emptySample: StreamingSample = {
  head: new Uint8Array(0),
  tailSlices: [],
  tailBytes: 0,
  length: 0,
}

/** The head with as much of `slice` as still fits in it. */
const grownHead = (head: Uint8Array, slice: Uint8Array): Uint8Array => {
  const room = JUDGE_PREFIX_BYTES - head.length
  if (room <= 0) return head
  const taken = slice.subarray(0, room)
  const next = new Uint8Array(head.length + taken.length)
  next.set(head)
  next.set(taken, head.length)
  return next
}

/** The tail slices without those the tail no longer needs: what follows them already fills it. */
const trimmedTail = (
  slices: readonly Uint8Array[],
  bytes: number
): { readonly slices: readonly Uint8Array[]; readonly bytes: number } => {
  const [oldest, ...rest] = slices
  if (oldest === undefined || bytes - oldest.length < SAMPLE_TAIL_BYTES) return { slices, bytes }
  return trimmedTail(rest, bytes - oldest.length)
}

/**
 * The sample once `slice` has arrived. The slice is kept by reference, never
 * copied, except for the part that completes the head.
 */
export const appendToSample = (sample: StreamingSample, slice: Uint8Array): StreamingSample => {
  const tail = trimmedTail([...sample.tailSlices, slice], sample.tailBytes + slice.length)
  return {
    head: grownHead(sample.head, slice),
    tailSlices: tail.slices,
    tailBytes: tail.bytes,
    length: sample.length + slice.length,
  }
}

/** The sample as the content judge reads it: the head, the last bytes, and the length. */
export const sampleOf = (sample: StreamingSample): ByteSample => {
  const joined = new Uint8Array(sample.tailBytes)
  const filled = sample.tailSlices.reduce((offset, slice) => {
    joined.set(slice, offset)
    return offset + slice.length
  }, 0)
  return {
    head: sample.head,
    tail: joined.subarray(Math.max(0, filled - SAMPLE_TAIL_BYTES)),
    length: sample.length,
  }
}
