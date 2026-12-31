/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A ZIP written part by part, for an archive too large to build whole: each
 * file goes out as soon as it is known, and only the list of them is kept.
 *
 * `zip.ts` beside it writes a small archive in one buffer. This one also names
 * files in UTF-8 and, past what the first ZIP format counts (65,535 files, or
 * 4 GB), adds the records of its 64-bit form, which every current tool reads.
 */

import { Chunk, Stream } from 'effect'

/** One file of the archive. `packed` says its bytes are compressed already: a photo, a PDF. */
export interface ZipPart {
  readonly name: string
  readonly bytes: Uint8Array
  readonly packed?: boolean
}

/** What the closing list says of one written file. */
interface WrittenPart {
  readonly name: Uint8Array
  readonly method: 0 | 8
  readonly crc: number
  readonly compressedSize: number
  readonly size: number
  readonly at: number
}

interface Progress {
  readonly written: Chunk.Chunk<WrittenPart>
  readonly offset: number
}

/** The largest number each width holds; written as it is, it sends the reader to the 64-bit record. */
const MOST_FILES = 0xff_ff
const MOST_BYTES = 0xff_ff_ff_ff

/** Names are UTF-8. */
const UTF8_NAMES = 0x08_00

const encoder = new TextEncoder()

type Field = readonly [value: number, width: 2 | 4 | 8]

/** The fields one after the other, little-endian, then `tail`. */
const recordOf = (fields: readonly Field[], tail: Uint8Array = new Uint8Array(0)): Uint8Array => {
  const length = fields.reduce((sum, [, width]) => sum + width, 0)
  const record = new Uint8Array(length + tail.length)
  const view = new DataView(record.buffer)
  // eslint-disable-next-line functional/no-expression-statements -- fills a buffer nobody else holds yet
  fields.reduce((at, [value, width]) => {
    if (width === 2) view.setUint16(at, value, true)
    else if (width === 4) view.setUint32(at, value, true)
    else view.setBigUint64(at, BigInt(value), true)
    return at + width
  }, 0)
  record.set(tail, length)
  return record
}

/** What the header before a file and its line in the closing list both say. */
const sharedFields = (part: WrittenPart): readonly Field[] => [
  [UTF8_NAMES, 2],
  [part.method, 2],
  [0, 2], // time
  [0x00_21, 2], // date: 1 January 1980, the first the format can say
  [part.crc, 4],
  [part.compressedSize, 4],
  [part.size, 4],
  [part.name.length, 2],
]

const headerOf = (part: WrittenPart): Uint8Array =>
  recordOf([[0x04_03_4b_50, 4], [20, 2], ...sharedFields(part), [0, 2]], part.name)

/** The line of one file in the closing list; a file past 4 GB says where it is in 64 bits. */
const lineOf = (part: WrittenPart): Uint8Array => {
  const far = part.at >= MOST_BYTES
  const wide = far
    ? recordOf([
        [0x00_01, 2],
        [8, 2],
        [part.at, 8],
      ])
    : new Uint8Array(0)
  const version = far ? 45 : 20
  return recordOf(
    [
      [0x02_01_4b_50, 4],
      [version, 2],
      [version, 2],
      ...sharedFields(part),
      [wide.length, 2],
      [0, 2], // comment
      [0, 2], // disk
      [0, 2], // internal attributes
      [0, 4], // external attributes
      [far ? MOST_BYTES : part.at, 4],
    ],
    Buffer.concat([part.name, wide])
  )
}

/** The 64-bit count and place of the closing list, and where that is said. */
const wideEnd = (files: number, size: number, at: number): readonly Uint8Array[] => [
  recordOf([
    [0x06_06_4b_50, 4],
    [44, 8],
    [45, 2],
    [45, 2],
    [0, 4],
    [0, 4],
    [files, 8],
    [files, 8],
    [size, 8],
    [at, 8],
  ]),
  recordOf([
    [0x07_06_4b_50, 4],
    [0, 4],
    [at + size, 8],
    [1, 4],
  ]),
]

/** The closing list of everything written: what makes the bytes before it a ZIP. */
export const closingOf = (progress: Progress): readonly Uint8Array[] => {
  const lines = Chunk.toReadonlyArray(progress.written).map(lineOf)
  const size = lines.reduce((sum, line) => sum + line.length, 0)
  const files = lines.length
  const wide = files >= MOST_FILES || size >= MOST_BYTES || progress.offset >= MOST_BYTES
  const end = recordOf([
    [0x06_05_4b_50, 4],
    [0, 2],
    [0, 2],
    [Math.min(files, MOST_FILES), 2],
    [Math.min(files, MOST_FILES), 2],
    [Math.min(size, MOST_BYTES), 4],
    [Math.min(progress.offset, MOST_BYTES), 4],
    [0, 2],
  ])
  return [...lines, ...(wide ? wideEnd(files, size, progress.offset) : []), end]
}

/** Write one file: its header and its bytes, compressed when that makes them smaller. */
const writePart = (
  progress: Progress,
  { name, bytes, packed }: ZipPart
): readonly [Progress, readonly Uint8Array[]] => {
  const squeezed =
    packed === true || bytes.length === 0 ? undefined : Bun.deflateSync(new Uint8Array(bytes))
  const data = squeezed !== undefined && squeezed.length < bytes.length ? squeezed : bytes
  const part: WrittenPart = {
    name: encoder.encode(name),
    method: data === bytes ? 0 : 8,
    crc: Bun.hash.crc32(bytes),
    compressedSize: data.length,
    size: bytes.length,
    at: progress.offset,
  }
  const header = headerOf(part)
  return [
    {
      written: Chunk.append(progress.written, part),
      offset: progress.offset + header.length + data.length,
    },
    [header, data],
  ]
}

/**
 * The archive of `parts`, as the bytes of it become known. Each part is under
 * 4 GB. The closing list follows the last part, and only when every part was
 * read: what a failure left behind opens as no archive.
 */
export const zipStreamOf = <E, R>(
  parts: Stream.Stream<ZipPart, E, R>
): Stream.Stream<Uint8Array, E, R> =>
  parts.pipe(
    Stream.map((part): ZipPart | undefined => part),
    Stream.concat(Stream.succeed(undefined)),
    Stream.mapAccum(
      (): Progress => ({ written: Chunk.empty(), offset: 0 }),
      (progress, part) =>
        part === undefined ? [progress, closingOf(progress)] : writePart(progress, part)
    )
  )
