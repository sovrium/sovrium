/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { inflateRawSync } from 'node:zlib'
import { Chunk } from 'effect'

/**
 * Minimal, dependency-free ZIP container READER — the counterpart to the
 * writer in `zip.ts`.
 *
 * ## Why this is a separate module, not an extension of `zip.ts`
 *
 * `zip.ts` is write-only and emits STORE for the `file/compress` action, which
 * controls its own output. Reading a `.xlsx` a USER supplies is a different
 * problem: the container was written by Excel,
 * LibreOffice or a library, all of which DEFLATE (method 8). A reader built and
 * exercised only against Sovrium's own STORE output would never run an inflate
 * and would fail on the first real workbook.
 *
 * ## Why `node:zlib`'s `inflateRawSync`
 *
 * Three dependency-free routes exist in this runtime — `node:zlib`
 * `inflateRawSync`, `Bun.inflateSync`, and `DecompressionStream('deflate-raw')`.
 * All three decompress correctly; `inflateRawSync` is chosen because:
 *
 *  - it is SYNCHRONOUS, so the whole `.xlsx` codec stays a pure
 *    `bytes -> data` function instead of an Effect/async pipeline threaded
 *    through the parser for no reason (`DecompressionStream` is async);
 *  - it is EXPLICITLY raw. ZIP method 8 stores a bare DEFLATE stream with no
 *    zlib header, which is exactly what `inflateRaw` expects. `Bun.inflateSync`
 *    sniffs the framing instead, and framing we already know from the ZIP
 *    header should not be re-guessed from the payload;
 *  - `node:*` builtins are established in this layer already (`crypto.ts` uses
 *    `node:crypto`, `code.ts` uses `node:vm`).
 *
 * ## Why not `Bun.Archive`
 *
 * The runtime reads zip since Bun 1.5.0, but its only listing is the inflated
 * contents, asynchronously, so none of what a caller vets here happens before
 * a byte is inflated: the declared entry count, the declared sizes, the ratio.
 * Its own ceiling is 1,032 times the archive and never under 64 MiB, far above
 * the callers' limits, and it rewrites names (`../x` reads as `x`) that the
 * callers judge as written. The runtime-reader tests of
 * `src/infrastructure/ai/docx-text.test.ts` pin each of those facts.
 *
 * ## Failure model
 *
 * Every unreadable container — missing end-of-central-directory record, a
 * truncated header, an unsupported compression method, corrupt DEFLATE data —
 * collapses to `undefined`. The caller turns that into a NAMED error; this
 * module never guesses at a partial archive, because a half-read `.xlsx` reads
 * downstream as "the sheet had no rows".
 */

export interface ZipReadEntry {
  readonly name: string
  readonly bytes: Uint8Array
}

const EOCD_SIGNATURE = 0x06_05_4b_50
const CENTRAL_SIGNATURE = 0x02_01_4b_50
const LOCAL_SIGNATURE = 0x04_03_4b_50

const EOCD_SIZE = 22
const CENTRAL_HEADER_SIZE = 46
const LOCAL_HEADER_SIZE = 30

/** Max ZIP comment length, per APPNOTE — the furthest back an EOCD can sit. */
const MAX_COMMENT = 0xff_ff

const METHOD_STORE = 0
const METHOD_DEFLATE = 8

/**
 * Locate the end-of-central-directory record.
 *
 * The fast path (no archive comment) puts it at exactly `length - 22`; only
 * when that misses do we scan backwards over the comment window. Scanning
 * unconditionally would allocate a 64K candidate list for every workbook.
 */
const findEocdOffset = (view: DataView, length: number): number | undefined => {
  if (length < EOCD_SIZE) return undefined
  const fast = length - EOCD_SIZE
  if (view.getUint32(fast, true) === EOCD_SIGNATURE) return fast
  const lowest = Math.max(0, fast - MAX_COMMENT)
  return Array.from({ length: fast - lowest }, (_unused, i) => fast - 1 - i).find(
    (offset) => view.getUint32(offset, true) === EOCD_SIGNATURE
  )
}

/** One central-directory record, read without touching the entry's payload. */
export interface ZipDirectoryEntry {
  readonly name: string
  readonly method: number
  readonly compressedSize: number
  /** As DECLARED by the archive — a reader that trusts it must bound the inflate to it. */
  readonly uncompressedSize: number
  readonly localHeaderOffset: number
}

type CentralEntry = ZipDirectoryEntry

/**
 * Read one central-directory header, returning it plus the offset of the next.
 * `undefined` when the signature does not match — a truncated or non-ZIP
 * directory, which fails the whole read rather than yielding a partial list.
 */
const readCentralEntry = (
  bytes: Uint8Array,
  view: DataView,
  offset: number
): { readonly entry: CentralEntry; readonly next: number } | undefined => {
  if (offset + CENTRAL_HEADER_SIZE > bytes.length) return undefined
  if (view.getUint32(offset, true) !== CENTRAL_SIGNATURE) return undefined
  const nameLength = view.getUint16(offset + 28, true)
  const extraLength = view.getUint16(offset + 30, true)
  const commentLength = view.getUint16(offset + 32, true)
  const nameStart = offset + CENTRAL_HEADER_SIZE
  if (nameStart + nameLength > bytes.length) return undefined
  return {
    entry: {
      name: new TextDecoder().decode(bytes.subarray(nameStart, nameStart + nameLength)),
      method: view.getUint16(offset + 10, true),
      // Sizes are read from the CENTRAL header on purpose: when the
      // data-descriptor flag (general-purpose bit 3) is set, the local header
      // carries zeros and only the central directory has the real values.
      compressedSize: view.getUint32(offset + 20, true),
      uncompressedSize: view.getUint32(offset + 24, true),
      localHeaderOffset: view.getUint32(offset + 42, true),
    },
    next: nameStart + nameLength + extraLength + commentLength,
  }
}

/**
 * Walk `count` central-directory headers from `start`.
 *
 * The list grows through `Chunk.append`, not an array spread: a spread copies
 * every entry read so far for each new one, so the walk would cost the square
 * of the entry count, and the count is whatever the archive declares.
 */
const readCentralDirectory = (
  bytes: Uint8Array,
  view: DataView,
  start: number,
  count: number
): ReadonlyArray<CentralEntry> | undefined => {
  const walked = Array.from({ length: count }).reduce<
    { readonly entries: Chunk.Chunk<CentralEntry>; readonly offset: number } | undefined
  >(
    (state) => {
      if (state === undefined) return undefined
      const read = readCentralEntry(bytes, view, state.offset)
      if (read === undefined) return undefined
      return { entries: Chunk.append(state.entries, read.entry), offset: read.next }
    },
    { entries: Chunk.empty(), offset: start }
  )
  return walked === undefined ? undefined : Chunk.toReadonlyArray(walked.entries)
}

/** Extract and decompress one entry's payload via its local file header. */
const readEntryBytes = (
  bytes: Uint8Array,
  view: DataView,
  entry: CentralEntry,
  bounded: boolean
): Uint8Array | undefined => {
  const offset = entry.localHeaderOffset
  if (offset + LOCAL_HEADER_SIZE > bytes.length) return undefined
  if (view.getUint32(offset, true) !== LOCAL_SIGNATURE) return undefined
  const nameLength = view.getUint16(offset + 26, true)
  const extraLength = view.getUint16(offset + 28, true)
  const start = offset + LOCAL_HEADER_SIZE + nameLength + extraLength
  const end = start + entry.compressedSize
  if (end > bytes.length) return undefined
  const payload = bytes.subarray(start, end)
  if (entry.method === METHOD_STORE) {
    return bounded && payload.length !== entry.uncompressedSize ? undefined : payload
  }
  if (entry.method !== METHOD_DEFLATE) return undefined
  try {
    // Bounded: an entry that inflates past the size its directory DECLARED is
    // refused mid-stream (`maxOutputLength` throws), so a caller that vetted the
    // declared sizes never allocates more than it vetted. `Bun.inflateSync` has
    // no such cap, which is why this reader stays on `node:zlib`.
    return bounded
      ? new Uint8Array(
          inflateRawSync(payload, { maxOutputLength: Math.max(1, entry.uncompressedSize) })
        )
      : new Uint8Array(inflateRawSync(payload))
  } catch {
    return undefined
  }
}

/** Where the end-of-central-directory record says the directory is, and how many entries it holds. */
const readEndOfDirectory = (
  view: DataView,
  length: number
): { readonly count: number; readonly centralOffset: number } | undefined => {
  const eocd = findEocdOffset(view, length)
  if (eocd === undefined) return undefined
  // ZIP64 is not read: its 0xFFFF / 0xFFFFFFFF escapes are taken at face
  // value, so an archive that needs them reads as a smaller or unreadable one.
  return {
    count: view.getUint16(eocd + 10, true),
    centralOffset: view.getUint32(eocd + 16, true),
  }
}

/**
 * How many entries the archive's end-of-central-directory record DECLARES, or
 * `undefined` when the bytes are not a readable archive. Reading it costs one
 * record, so a caller with an entry limit checks it before any walk.
 */
export const readZipDeclaredEntryCount = (bytes: Uint8Array): number | undefined =>
  readEndOfDirectory(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), bytes.length)
    ?.count

export interface ZipDirectoryOptions {
  /**
   * Most entries the caller accepts. An archive declaring more is refused
   * (`undefined`) before a single header is walked; check
   * `readZipDeclaredEntryCount` first to tell that refusal apart.
   */
  readonly maxEntries?: number
}

/**
 * Read the central directory alone — names, methods and DECLARED sizes, no
 * payload inflated — or `undefined` when the bytes are not a readable archive.
 * This is what a zip-bomb guard inspects before deciding to read anything.
 *
 * The walk visits exactly the declared number of headers and never more, so an
 * archive that under-declares cannot make it read past `maxEntries`.
 */
export const readZipDirectory = (
  bytes: Uint8Array,
  options: ZipDirectoryOptions = {}
): ReadonlyArray<ZipDirectoryEntry> | undefined => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const end = readEndOfDirectory(view, bytes.length)
  if (end === undefined) return undefined
  if (options.maxEntries !== undefined && end.count > options.maxEntries) return undefined
  return readCentralDirectory(bytes, view, end.centralOffset, end.count)
}

export interface ZipReadOptions extends ZipDirectoryOptions {
  /**
   * Hold every entry to the uncompressed size its directory declares: an entry
   * that inflates further is refused instead of read. Set it whenever the
   * declared sizes were checked against a limit (`readZipDirectory`).
   */
  readonly boundByDeclaredSize?: boolean
}

/**
 * Read every entry of a ZIP container, or `undefined` when the bytes are not a
 * readable archive.
 */
export const readZipEntries = (
  bytes: Uint8Array,
  options: ZipReadOptions = {}
): ReadonlyArray<ZipReadEntry> | undefined => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const central = readZipDirectory(bytes, options)
  if (central === undefined) return undefined

  const entries = central.map((entry) => {
    const payload = readEntryBytes(bytes, view, entry, options.boundByDeclaredSize === true)
    return payload === undefined ? undefined : { name: entry.name, bytes: payload }
  })
  return entries.every((e): e is ZipReadEntry => e !== undefined) ? entries : undefined
}
