/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Bytes that arrive piece by piece, gathered in ONE buffer: its size follows
 * how many bytes came, never how many pieces they came in. A list of pieces
 * costs an object for each, a hundred times the byte a one-byte piece brings.
 *
 * The first piece is kept as it is, so bytes that come at once are not copied.
 * From the second, the buffer doubles as it fills. Once {@link withPiece} has
 * answered, only what it answered is to be read or added to.
 */
export interface GrowingBytes {
  readonly buffer: Uint8Array
  readonly length: number
}

/** Nothing gathered yet. */
export const NO_BYTES: GrowingBytes = { buffer: new Uint8Array(0), length: 0 }

const enlarged = ({ buffer, length }: GrowingBytes, needed: number): Uint8Array => {
  const larger = new Uint8Array(Math.max(needed, buffer.length * 2))
  larger.set(buffer.subarray(0, length))
  return larger
}

/** `gathered` with `piece` after it. */
export const withPiece = (gathered: GrowingBytes, piece: Uint8Array): GrowingBytes => {
  if (piece.length === 0) return gathered
  if (gathered.length === 0) return { buffer: piece, length: piece.length }
  const length = gathered.length + piece.length
  const buffer = length > gathered.buffer.length ? enlarged(gathered, length) : gathered.buffer
  buffer.set(piece, gathered.length)
  return { buffer, length }
}

/** The bytes gathered so far, in the order they came. */
export const gatheredBytes = ({ buffer, length }: GrowingBytes): Uint8Array =>
  buffer.subarray(0, length)
