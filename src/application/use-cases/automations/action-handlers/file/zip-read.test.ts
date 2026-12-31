/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildDeflatedZip, buildStoredZip } from './zip'
import { readZipDeclaredEntryCount, readZipDirectory, readZipEntries } from './zip-read'

/**
 * The reader against hostile archives. Its callers vet the directory it
 * reports (names, counts, declared sizes) before they read a byte, so what is
 * pinned here is that the directory is reported as the archive WROTE it —
 * never normalised, never partial — and that a read bounded by the declared
 * sizes refuses anything that does not live up to them.
 */

const encoder = new TextEncoder()
const entry = (name: string, text: string) => ({ name, bytes: encoder.encode(text) })
const text = (bytes: Uint8Array | undefined): string | undefined =>
  bytes === undefined ? undefined : new TextDecoder().decode(bytes)

const EOCD_SIZE = 22

/** A copy of `zip` with `edit` applied to it, through a view over the copy. */
const edited = (zip: Uint8Array, edit: (view: DataView, centralOffset: number) => void) => {
  const copy = new Uint8Array(zip)
  const view = new DataView(copy.buffer)
  edit(view, view.getUint32(copy.length - EOCD_SIZE + 16, true))
  return copy
}

/** A one-entry archive whose directory names compression `method`. */
const withMethod = (method: number) =>
  edited(buildStoredZip([entry('a.txt', 'hello')]), (view, central) => {
    view.setUint16(central + 10, method, true)
  })

describe('readZipDirectory against hostile archives', () => {
  test('reports a path-traversal name verbatim, so the caller judges the real name', () => {
    const names = ['../evil.txt', '/etc/passwd', '..\\evil.txt', 'C:/evil.txt', 'a/../../b.txt']
    const zip = buildStoredZip(names.map((name) => entry(name, 'x')))
    expect(readZipDirectory(zip)?.map((found) => found.name)).toEqual(names)
    expect(readZipEntries(zip, { boundByDeclaredSize: true })?.map((read) => read.name)).toEqual(
      names
    )
  })

  test('reports every entry of a duplicated name, in directory order', () => {
    const zip = buildStoredZip([entry('a.txt', 'first'), entry('a.txt', 'second')])
    const read = readZipEntries(zip, { boundByDeclaredSize: true }) ?? []
    expect(read.map((found) => [found.name, text(found.bytes)])).toEqual([
      ['a.txt', 'first'],
      ['a.txt', 'second'],
    ])
  })

  test('refuses a truncated central directory rather than list part of it', () => {
    const zip = buildStoredZip([entry('a.txt', 'a'), entry('b.txt', 'b')])
    const centralOffset = new DataView(zip.buffer).getUint32(zip.length - EOCD_SIZE + 16, true)
    // Thirty bytes into the first header, the rest of the directory is gone; the end record stays.
    const truncated = Uint8Array.from([
      ...zip.subarray(0, centralOffset + 30),
      ...zip.subarray(zip.length - EOCD_SIZE),
    ])
    expect(readZipDirectory(truncated)).toBeUndefined()
    expect(readZipEntries(truncated, { boundByDeclaredSize: true })).toBeUndefined()
  })

  test('refuses a directory that declares more entries than it holds', () => {
    const zip = edited(buildStoredZip([entry('a.txt', 'a')]), (view) => {
      view.setUint16(view.byteLength - EOCD_SIZE + 8, 5, true)
      view.setUint16(view.byteLength - EOCD_SIZE + 10, 5, true)
    })
    expect(readZipDeclaredEntryCount(zip)).toBe(5)
    expect(readZipDirectory(zip)).toBeUndefined()
  })

  test('refuses a directory that starts past the end of the archive', () => {
    const zip = edited(buildStoredZip([entry('a.txt', 'a')]), (view) =>
      view.setUint32(view.byteLength - EOCD_SIZE + 16, 0xff_ff_ff_00, true)
    )
    expect(readZipDirectory(zip)).toBeUndefined()
  })

  test('takes a Zip64 escape at face value: the archive reads as unreadable', () => {
    const zip = edited(buildStoredZip([entry('a.txt', 'a')]), (view) =>
      view.setUint32(view.byteLength - EOCD_SIZE + 16, 0xff_ff_ff_ff, true)
    )
    expect(readZipDirectory(zip)).toBeUndefined()
  })

  test('reports a huge declared size as declared, and the bounded read refuses it', () => {
    const zip = edited(buildStoredZip([entry('a.txt', 'hello')]), (view, central) =>
      view.setUint32(central + 24, 0xff_ff_ff_fe, true)
    )
    expect(readZipDirectory(zip)?.[0]?.uncompressedSize).toBe(0xff_ff_ff_fe)
    expect(readZipEntries(zip, { boundByDeclaredSize: true })).toBeUndefined()
  })

  test('reports a zip bomb by its declared size, before anything is inflated', () => {
    const bomb = buildDeflatedZip([{ name: 'bomb.bin', bytes: new Uint8Array(4 * 1024 * 1024) }])
    const [found] = readZipDirectory(bomb) ?? []
    expect(found?.uncompressedSize).toBe(4 * 1024 * 1024)
    expect(found?.compressedSize).toBeLessThan(8 * 1024)
  })

  test('refuses an entry that inflates past its declared size, mid-stream', () => {
    const bomb = edited(
      buildDeflatedZip([{ name: 'bomb.bin', bytes: new Uint8Array(4 * 1024 * 1024) }]),
      (view, central) => view.setUint32(central + 24, 1024, true)
    )
    expect(readZipEntries(bomb, { boundByDeclaredSize: true })).toBeUndefined()
  })

  test('hands a nested archive back as bytes: it is never opened', () => {
    const inner = buildDeflatedZip([{ name: 'bomb.bin', bytes: new Uint8Array(1024 * 1024) }])
    const outer = buildStoredZip([{ name: 'inner.zip', bytes: inner }])
    const [read] = readZipEntries(outer, { boundByDeclaredSize: true }) ?? []
    expect(read?.bytes).toEqual(inner)
  })

  test('reads a symbolic-link entry as the text of its target, following nothing', () => {
    const link = edited(buildStoredZip([entry('link', '/etc/passwd')]), (view, central) => {
      view.setUint16(central + 4, 0x03_14, true) // made by a Unix tool
      view.setUint32(central + 38, (0o12_0777 << 16) >>> 0, true) // S_IFLNK | 0777
    })
    const [read] = readZipEntries(link, { boundByDeclaredSize: true }) ?? []
    expect([read?.name, text(read?.bytes)]).toEqual(['link', '/etc/passwd'])
  })

  test('refuses a compression method it does not read, encryption included', () => {
    // 14 is LZMA, 99 the AES encryption of WinZip.
    expect(readZipEntries(withMethod(14), { boundByDeclaredSize: true })).toBeUndefined()
    expect(readZipEntries(withMethod(99), { boundByDeclaredSize: true })).toBeUndefined()
  })

  test('refuses an entry whose local header is not where the directory says', () => {
    const moved = edited(buildStoredZip([entry('a.txt', 'a'), entry('b.txt', 'b')]), (view) =>
      view.setUint32(0, 0, true)
    )
    expect(readZipEntries(moved, { boundByDeclaredSize: true })).toBeUndefined()
  })

  test('refuses bytes that are not an archive, and an empty input', () => {
    expect(readZipDirectory(encoder.encode('not a zip archive at all, only text'))).toBeUndefined()
    expect(readZipDirectory(new Uint8Array(0))).toBeUndefined()
    expect(readZipDeclaredEntryCount(new Uint8Array(0))).toBeUndefined()
  })
})
