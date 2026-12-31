/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a store reads what `upload` hands it (`UploadContent`): bytes already
 * in memory, or a `Blob` — an upload spooled to disk as it arrived — read as a
 * stream, so a file's size never sets the memory its write takes.
 */

import type { UploadContent } from '@/application/ports/services/storage-service'
import type { FileHandle } from 'node:fs/promises'

/**
 * Hand `content` to `write` slice by slice: the bytes in memory at once, a
 * `Blob` one slice at a time, each written before the next is read.
 */
export const writeContentSlices = async (
  content: UploadContent,
  write: (slice: Uint8Array) => Promise<void>
): Promise<void> => {
  if (content instanceof Uint8Array) return write(content)
  const reader = content.stream().getReader()
  try {
    // One slice in hand at a time: the next is read once this one is written.
    while (true) {
      const { done, value } = await reader.read()
      if (done) return
      await write(value)
    }
  } finally {
    reader.releaseLock()
  }
}

/** Write every byte of `slice` to `handle`, however many writes the disk takes. */
const writeWhole = async (handle: FileHandle, slice: Uint8Array): Promise<void> => {
  const written = { bytes: 0 }
  // A short write is finished by the next one.
  while (written.bytes < slice.length) {
    const { bytesWritten } = await handle.write(slice, written.bytes)
    written.bytes += bytesWritten
  }
}

/** Write `content` to an open file, slice by slice. */
export const writeContentToHandle = (handle: FileHandle, content: UploadContent): Promise<void> =>
  writeContentSlices(content, (slice) => writeWhole(handle, slice))

/**
 * What a store that keeps a file as ONE value (the database provider) holds:
 * the bytes in memory as they are, never copied, or a `Blob` read once.
 */
export const contentBytes = async (content: UploadContent): Promise<Uint8Array> =>
  content instanceof Uint8Array ? content : content.bytes()
