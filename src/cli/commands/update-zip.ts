/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Read one file out of a zip archive held in memory.
 *
 * The Windows release is a `.zip`. Reading the one entry in-process keeps the
 * self-update free of any outside program: no `tar.exe` (present only on recent
 * Windows builds, and shadowed by any other `tar` earlier on PATH) and no
 * PowerShell `Expand-Archive` (slow, and subject to the machine's PowerShell
 * policy). The archive was already verified against its checksum and signature
 * before it reaches this reader, which needs only the two methods a release
 * uses: stored and deflate.
 *
 * `Bun.Archive` reads zip since Bun 1.5.0, but not as the skill install needs
 * (`readZipEntries`): its files carry no Unix mode, a symbolic link is dropped
 * without a word, a name is rewritten (`../x` reads as `x`), and it answers
 * only asynchronously. The tests pin each of those facts.
 */

import { inflateRawSync } from 'node:zlib'

const END_OF_CENTRAL_DIRECTORY = 0x06_05_4b_50
const CENTRAL_DIRECTORY_ENTRY = 0x02_01_4b_50
const LOCAL_FILE_HEADER = 0x04_03_4b_50
/** The fixed part of the end record plus the longest comment a zip can carry. */
const END_RECORD_SEARCH_SPAN = 22 + 0xff_ff
const ZIP64_MARKER = 0xff_ff_ff_ff
/** The "version made by" host byte a Unix tool writes; its external attributes then carry the mode. */
const UNIX_HOST = 3

/** One central-directory entry, as far as extraction needs it. */
interface ZipEntry {
  readonly name: string
  readonly method: number
  readonly compressedSize: number
  readonly size: number
  readonly localHeaderOffset: number
  /** The POSIX mode bits, when a Unix tool wrote the entry; `undefined` otherwise. */
  readonly unixMode: number | undefined
}

/** The end record's offset: the LAST signature in the tail, since a comment may come after it. */
const findEndRecord = (zip: Buffer): number => {
  const floor = Math.max(0, zip.length - END_RECORD_SEARCH_SPAN)
  const signature = Buffer.alloc(4)
  signature.writeUInt32LE(END_OF_CENTRAL_DIRECTORY)
  const found = zip.subarray(floor).lastIndexOf(signature)
  if (found === -1) throw new Error('Not a zip archive: no end-of-central-directory record.')
  return floor + found
}

const readEntries = (
  zip: Buffer,
  offset: number,
  remaining: number,
  entries: readonly ZipEntry[]
): readonly ZipEntry[] => {
  if (remaining === 0) return entries
  if (zip.readUInt32LE(offset) !== CENTRAL_DIRECTORY_ENTRY) {
    throw new Error('Corrupt zip archive: bad central-directory entry.')
  }
  const nameLength = zip.readUInt16LE(offset + 28)
  const entry: ZipEntry = {
    method: zip.readUInt16LE(offset + 10),
    compressedSize: zip.readUInt32LE(offset + 20),
    size: zip.readUInt32LE(offset + 24),
    localHeaderOffset: zip.readUInt32LE(offset + 42),
    unixMode:
      zip.readUInt8(offset + 5) === UNIX_HOST ? zip.readUInt32LE(offset + 38) >>> 16 : undefined,
    name: zip.toString('utf8', offset + 46, offset + 46 + nameLength),
  }
  const next =
    offset + 46 + nameLength + zip.readUInt16LE(offset + 30) + zip.readUInt16LE(offset + 32)
  return readEntries(zip, next, remaining - 1, [...entries, entry])
}

const decompress = (entry: ZipEntry, data: Buffer): Buffer => {
  if (entry.method === 0) return data
  if (entry.method === 8) return inflateRawSync(data)
  throw new Error(`Unsupported zip compression method ${entry.method} for ${entry.name}.`)
}

/** Every central-directory entry of `zip`, or a thrown `Error` (not a zip, or a zip64 archive). */
const centralDirectory = (buffer: Buffer): readonly ZipEntry[] => {
  if (buffer.length < 22) throw new Error('Not a zip archive: too short.')
  const end = findEndRecord(buffer)
  const directoryOffset = buffer.readUInt32LE(end + 16)
  if (directoryOffset === ZIP64_MARKER) throw new Error('Zip64 archives are not supported.')
  return readEntries(buffer, directoryOffset, buffer.readUInt16LE(end + 10), [])
}

const asBuffer = (zip: Uint8Array): Buffer =>
  Buffer.from(zip.buffer, zip.byteOffset, zip.byteLength)

/** One entry's name and, when a Unix tool wrote it, its POSIX mode bits. */
export interface ZipEntryListing {
  readonly name: string
  readonly unixMode: number | undefined
}

/** The bytes of one entry, checked against the size its directory record states. */
const extract = (buffer: Buffer, entry: ZipEntry): Buffer => {
  const local = entry.localHeaderOffset
  if (buffer.readUInt32LE(local) !== LOCAL_FILE_HEADER) {
    throw new Error(`Corrupt zip archive: bad local header for ${entry.name}.`)
  }
  const dataStart = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28)
  const bytes = decompress(entry, buffer.subarray(dataStart, dataStart + entry.compressedSize))
  if (bytes.length !== entry.size) {
    throw new Error(
      `Corrupt zip archive: ${entry.name} is ${bytes.length} bytes, expected ${entry.size}.`
    )
  }
  return bytes
}

/**
 * The bytes of the file named `name` in `zip`, or a thrown `Error` saying why
 * not (not a zip, a zip64 archive, no such entry, an unknown method, or a size
 * that does not match the directory).
 */
export const readZipEntry = (zip: Uint8Array, name: string): Buffer => {
  const buffer = asBuffer(zip)
  const entry = centralDirectory(buffer).find((candidate) => candidate.name === name)
  if (entry === undefined) throw new Error(`${name} is not in the archive.`)
  return extract(buffer, entry)
}

/** Every entry `select` keeps, read in one pass over the directory, with its bytes. */
export const readZipEntries = (
  zip: Uint8Array,
  select: (entry: ZipEntryListing) => boolean
): ReadonlyArray<ZipEntryListing & { readonly bytes: Buffer }> => {
  const buffer = asBuffer(zip)
  return centralDirectory(buffer)
    .filter((entry) => select({ name: entry.name, unixMode: entry.unixMode }))
    .map((entry) => ({ name: entry.name, unixMode: entry.unixMode, bytes: extract(buffer, entry) }))
}
