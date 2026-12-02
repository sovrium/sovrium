/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The header blocks of one regular file in a tar, as a writer that streams the
 * body separately needs them: the bytes that go BEFORE the body, the zeros that
 * pad it to a whole block, and the two zero blocks that end the archive.
 *
 * A path that fits ustar (a `name` of at most 100 bytes, after a `prefix` of at
 * most 155 cut at a `/`) is spelled there. Anything longer, and a size the
 * 11-digit octal field cannot hold (8 GiB and over), goes in a pax extended
 * header `x` placed before the entry, which every reader that matters
 * (`Bun.Archive`, GNU tar, `readTarEntries` beside this file) prefers to the
 * ustar fields. The entry is mode `0644`, owned by uid and gid 0, as
 * `Bun.Archive` writes its own.
 */

const BLOCK = 512
const NAME_BYTES = 100
const PREFIX_BYTES = 155
/** The largest size the 12-byte octal field spells: 11 octal digits. */
const MAX_OCTAL_SIZE = 8 ** 11 - 1
const FILE_MODE = 0o644

const encoder = new TextEncoder()

/** The two zero blocks that end a tar. */
export const TAR_END_OF_ARCHIVE: Uint8Array = new Uint8Array(BLOCK * 2)

/** The zeros that pad a body of `size` bytes to a whole number of blocks. */
export const tarBodyPadding = (size: number): Uint8Array =>
  new Uint8Array((BLOCK - (size % BLOCK)) % BLOCK)

/** `value` as zero-padded octal digits filling `length - 1` bytes, then a NUL. */
const octal = (value: number, length: number): Uint8Array =>
  encoder.encode(`${value.toString(8).padStart(length - 1, '0')}\0`)

/** A size too large for octal, as base-256: the high bit set, big-endian in 11 bytes. */
const base256 = (value: number): Uint8Array =>
  Uint8Array.from({ length: 12 }, (_, index) =>
    index === 0 ? 0x80 : Math.floor(value / 256 ** (11 - index)) % 256
  )

/** Where the `prefix` / `name` split of a ustar path falls, or `undefined` when none fits. */
const ustarSplit = (
  path: Uint8Array
): { readonly prefix: Uint8Array; readonly name: Uint8Array } | undefined => {
  if (path.byteLength <= NAME_BYTES) return { prefix: new Uint8Array(), name: path }
  const slash = 0x2f
  const cut = path
    .map((byte, index) => (byte === slash ? index : -1))
    .filter((index) => index !== -1)
    .find((index) => index <= PREFIX_BYTES && path.byteLength - index - 1 <= NAME_BYTES)
  if (cut === undefined || cut === path.byteLength - 1) return undefined
  return { prefix: path.subarray(0, cut), name: path.subarray(cut + 1) }
}

interface HeaderFields {
  readonly name: Uint8Array
  readonly prefix: Uint8Array
  readonly size: number
  readonly mtime: number
  readonly typeflag: string
}

/** One 512-byte ustar header block, its checksum computed. */
const headerBlock = ({ name, prefix, size, mtime, typeflag }: HeaderFields): Uint8Array => {
  const block = new Uint8Array(BLOCK)
  block.set(name.subarray(0, NAME_BYTES), 0)
  block.set(octal(FILE_MODE, 8), 100)
  block.set(octal(0, 8), 108)
  block.set(octal(0, 8), 116)
  block.set(size > MAX_OCTAL_SIZE ? base256(size) : octal(size, 12), 124)
  block.set(octal(mtime, 12), 136)
  block.set(encoder.encode(' '.repeat(8)), 148)
  block.set(encoder.encode(typeflag), 156)
  block.set(encoder.encode('ustar\u000000'), 257)
  block.set(prefix.subarray(0, PREFIX_BYTES), 345)
  const sum = block.reduce((total, byte) => total + byte, 0)
  block.set(encoder.encode(`${sum.toString(8).padStart(6, '0')}\0 `), 148)
  return block
}

/** One pax record, `<length> <key>=<value>\n`, its length counting its own digits. */
const paxRecord = (key: string, value: string): string => {
  const body = ` ${key}=${value}\n`
  const bodyBytes = encoder.encode(body).byteLength
  const digits = String(bodyBytes).length
  const length =
    String(bodyBytes + digits).length === digits ? bodyBytes + digits : bodyBytes + digits + 1
  return `${length}${body}`
}

/** Header blocks only: a few kilobytes at most, so spreading them is cheap. */
const concat = (parts: readonly Uint8Array[]): Uint8Array =>
  Uint8Array.from(parts.flatMap((part) => [...part]))

/**
 * The blocks that go before the body of a regular file at `path` holding
 * `size` bytes, modified at `mtime` (seconds since the epoch): one ustar
 * header, preceded by a pax header when the path or the size needs one.
 */
export const tarFileHeader = (path: string, size: number, mtime: number): Uint8Array => {
  const pathBytes = encoder.encode(path)
  const split = ustarSplit(pathBytes)
  const records = [
    ...(split === undefined ? [paxRecord('path', path)] : []),
    ...(size > MAX_OCTAL_SIZE ? [paxRecord('size', String(size))] : []),
  ]
  const entry = headerBlock({
    name: split?.name ?? pathBytes,
    prefix: split?.prefix ?? new Uint8Array(),
    size,
    mtime,
    typeflag: '0',
  })
  if (records.length === 0) return entry
  const paxBody = encoder.encode(records.join(''))
  const paxHeader = headerBlock({
    name: encoder.encode('PaxHeader'),
    prefix: new Uint8Array(),
    size: paxBody.byteLength,
    mtime,
    typeflag: 'x',
  })
  return concat([paxHeader, paxBody, tarBodyPadding(paxBody.byteLength), entry])
}
