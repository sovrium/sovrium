/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  TAR_END_OF_ARCHIVE,
  tarBodyPadding,
  tarFileHeader,
} from '@/domain/kernel/format/tar-headers'
import type { BackupArchiveEntry } from '@/application/ports/services/backup-workspace'
import type { FileHandle } from 'node:fs/promises'

/**
 * The body of a file entry, read from disk as a stream. The size was measured
 * before the header naming it was written, so bytes that differ from it are
 * refused rather than truncated or padded: a file that changed meanwhile
 * would otherwise leave an archive whose header lies about its body.
 */
async function* fileBody(
  archivePath: string,
  file: { readonly path: string; readonly size: number }
): AsyncGenerator<Uint8Array> {
  let read = 0
  for await (const chunk of Bun.file(file.path).stream()) {
    read += chunk.byteLength
    if (read > file.size) break
    yield chunk
  }
  if (read !== file.size) {
    throw new Error(
      `${file.path} changed while ${archivePath} was being written: ${file.size} bytes were expected`
    )
  }
}

/** The tar of `entries`, block by block, a file entry read from disk as it goes. */
async function* tarChunks(
  archivePath: string,
  entries: ReadonlyMap<string, BackupArchiveEntry>,
  mtime: number
): AsyncGenerator<Uint8Array> {
  for (const [path, entry] of entries) {
    const size = entry instanceof Uint8Array ? entry.byteLength : entry.size
    yield tarFileHeader(path, size, mtime)
    if (entry instanceof Uint8Array) yield entry
    else yield* fileBody(archivePath, entry)
    yield tarBodyPadding(size)
  }
  yield TAR_END_OF_ARCHIVE
}

/** A pull stream over an async iterator: nothing is read before gzip asks for it. */
const pullStream = (chunks: AsyncIterator<Uint8Array>): ReadableStream<BufferSource> =>
  new ReadableStream<BufferSource>({
    async pull(controller) {
      const next = await chunks.next()
      if (next.done === true) controller.close()
      // Every chunk is a plain (never shared) buffer: headers, the caller's bytes, a file read.
      else controller.enqueue(next.value as Uint8Array<ArrayBuffer>)
    },
    async cancel() {
      await chunks.return?.(undefined)
    },
  })

/** Write every byte of `chunk`, however many calls the file system takes. */
const writeAll = async (handle: FileHandle, chunk: Uint8Array): Promise<void> => {
  let offset = 0
  while (offset < chunk.byteLength) {
    const { bytesWritten } = await handle.write(chunk, offset, chunk.byteLength - offset)
    offset += bytesWritten
  }
}

/**
 * Stream the gzipped tar of `entries` into an open file. Only a few chunks are
 * held at once, whatever the size of a file entry: the bytes go from disk
 * through gzip to `handle` as gzip asks for them.
 */
export const streamGzippedTar = async (
  handle: FileHandle,
  archivePath: string,
  entries: ReadonlyMap<string, BackupArchiveEntry>
): Promise<void> => {
  const mtime = Math.floor(Date.now() / 1000)
  const gzipped = pullStream(tarChunks(archivePath, entries, mtime)).pipeThrough(
    new CompressionStream('gzip')
  )
  for await (const chunk of gzipped) await writeAll(handle, chunk)
}
