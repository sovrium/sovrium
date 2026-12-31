/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildDeflatedZip, buildStoredZip } from '../action-handlers/file/zip'
import {
  readZipDeclaredEntryCount,
  readZipDirectory,
  readZipEntries,
} from '../action-handlers/file/zip-read'
import { DEFAULT_OOXML_PACKAGE_LIMITS, readOoxmlPackage } from './ooxml-package'

/**
 * The container half of the OOXML engine: the DEFLATE writer it emits with,
 * and the zip-bomb guards it reads a user's template through.
 */

const encoder = new TextEncoder()
const entry = (name: string, text: string) => ({ name, bytes: encoder.encode(text) })

/** Overwrite the declared uncompressed size of the first central-directory entry. */
const lieAboutFirstSize = (zip: Uint8Array, declared: number): Uint8Array => {
  const copy = new Uint8Array(zip)
  const view = new DataView(copy.buffer)
  const eocd = copy.length - 22
  const central = view.getUint32(eocd + 16, true)
  view.setUint32(central + 24, declared, true)
  return copy
}

/** Overwrite the entry count the end-of-central-directory record declares. */
const declareEntryCount = (zip: Uint8Array, count: number): Uint8Array => {
  const copy = new Uint8Array(zip)
  const view = new DataView(copy.buffer)
  const eocd = copy.length - 22
  view.setUint16(eocd + 8, count, true)
  view.setUint16(eocd + 10, count, true)
  return copy
}

/** A bare central directory of `count` one-letter headers and its end record, no payloads. */
const directoryOfSize = (count: number): Uint8Array => {
  const record = 47
  const bytes = new Uint8Array(count * record + 22)
  const view = new DataView(bytes.buffer)
  Array.from({ length: count }, (_unused, i) => i * record).forEach((offset) => {
    view.setUint32(offset, 0x02_01_4b_50, true)
    view.setUint16(offset + 28, 1, true)
    bytes.set([0x61], offset + 46)
  })
  const eocd = count * record
  view.setUint32(eocd, 0x06_05_4b_50, true)
  view.setUint16(eocd + 8, count, true)
  view.setUint16(eocd + 10, count, true)
  view.setUint32(eocd + 12, count * record, true)
  return bytes
}

describe('buildDeflatedZip', () => {
  test('DEFLATEs compressible entries and the reader inflates them back', () => {
    const xml = `<w:document>${'<w:p><w:r><w:t>repeated</w:t></w:r></w:p>'.repeat(200)}</w:document>`
    const zip = buildDeflatedZip([entry('word/document.xml', xml), entry('a.txt', 'x')])
    const directory = readZipDirectory(zip) ?? []
    expect(directory.map((e) => [e.name, e.method])).toEqual([
      ['word/document.xml', 8],
      ['a.txt', 0],
    ])
    expect(directory[0]?.uncompressedSize).toBe(xml.length)
    expect(directory[0]?.compressedSize).toBeLessThan(xml.length / 10)
    const read = readZipEntries(zip) ?? []
    expect(new TextDecoder().decode(read[0]?.bytes)).toBe(xml)
  })

  test('keeps an incompressible entry STORED', () => {
    const noise = crypto.getRandomValues(new Uint8Array(4096))
    const zip = buildDeflatedZip([{ name: 'media/image1.png', bytes: noise }])
    expect(readZipDirectory(zip)?.[0]?.method).toBe(0)
    expect(readZipEntries(zip)?.[0]?.bytes).toEqual(noise)
  })
})

describe('readZipEntries with boundByDeclaredSize', () => {
  test('refuses an entry that inflates past the size its directory declares', () => {
    const zip = lieAboutFirstSize(
      buildDeflatedZip([entry('word/document.xml', 'a'.repeat(100_000))]),
      100
    )
    expect(readZipEntries(zip, { boundByDeclaredSize: true })).toBeUndefined()
  })

  test('reads the same archive unbounded, which is why the guard opts in', () => {
    const zip = lieAboutFirstSize(
      buildDeflatedZip([entry('word/document.xml', 'a'.repeat(100_000))]),
      100
    )
    expect(readZipEntries(zip)?.[0]?.bytes.length).toBe(100_000)
  })
})

describe('readOoxmlPackage', () => {
  test('reads a package within the limits', () => {
    const read = readOoxmlPackage(buildStoredZip([entry('[Content_Types].xml', '<Types/>')]))
    expect(read.ok).toBe(true)
  })

  test('refuses bytes that are not a ZIP container', () => {
    const read = readOoxmlPackage(encoder.encode('%PDF-1.4 not a zip'))
    expect(read).toMatchObject({ ok: false, reason: 'not_a_package' })
  })

  test('refuses more entries than allowed', () => {
    const entries = Array.from({ length: 6 }, (_unused, i) => entry(`part${i}.xml`, '<a/>'))
    const read = readOoxmlPackage(buildStoredZip(entries), {
      ...DEFAULT_OOXML_PACKAGE_LIMITS,
      maxEntries: 5,
    })
    expect(read).toMatchObject({ ok: false, reason: 'package_too_large' })
  })

  test('refuses a package declaring more inflated bytes than allowed, before inflating', () => {
    const zip = lieAboutFirstSize(buildStoredZip([entry('word/document.xml', '<a/>')]), 2 ** 31)
    const read = readOoxmlPackage(zip)
    expect(read).toMatchObject({ ok: false, reason: 'package_too_large' })
    if (!read.ok) expect(read.message).toContain('expands to')
  })

  test('refuses a zip bomb: one entry that compresses a thousandfold', () => {
    const bomb = buildDeflatedZip([
      { name: 'word/document.xml', bytes: new Uint8Array(8 * 1024 * 1024) },
    ])
    const read = readOoxmlPackage(bomb)
    expect(read).toMatchObject({ ok: false, reason: 'package_too_large' })
    if (!read.ok) expect(read.message).toContain('word/document.xml')
  })

  test('refuses an entry whose directory understates its size', () => {
    const zip = lieAboutFirstSize(
      buildDeflatedZip([entry('word/document.xml', 'a'.repeat(50_000))]),
      10
    )
    expect(readOoxmlPackage(zip)).toMatchObject({ ok: false, reason: 'not_a_package' })
  })

  test('refuses an over-declared entry count before walking a single header', () => {
    // Only the end record is present: a walk would fail on the first missing
    // header and report "not a package". The size refusal proves none ran.
    const endRecordOnly = declareEntryCount(buildStoredZip([]), 0xff_ff)
    const read = readOoxmlPackage(endRecordOnly)
    expect(read).toMatchObject({ ok: false, reason: 'package_too_large' })
    if (!read.ok) {
      expect(read.message).toBe(
        `holds 65535 entries, more than the ${DEFAULT_OOXML_PACKAGE_LIMITS.maxEntries} allowed`
      )
    }
  })

  test('refuses the largest directory a ZIP can declare in bounded time', () => {
    const started = performance.now()
    const read = readOoxmlPackage(directoryOfSize(0xff_ff))
    expect(read).toMatchObject({ ok: false, reason: 'package_too_large' })
    // Generous on purpose: the refusal reads one record.
    expect(performance.now() - started).toBeLessThan(1000)
  })

  test('reads a package holding exactly the allowed number of entries', () => {
    const entries = Array.from({ length: 5 }, (_unused, i) => entry(`part${i}.xml`, '<a/>'))
    const read = readOoxmlPackage(buildStoredZip(entries), {
      ...DEFAULT_OOXML_PACKAGE_LIMITS,
      maxEntries: 5,
    })
    expect(read.ok).toBe(true)
    if (read.ok) expect(read.entries).toHaveLength(5)
  })
})

describe('readZipDirectory', () => {
  test('walks a large directory in linear time', () => {
    // A square-cost walk takes seconds on 65,535 entries and would blow the
    // test timeout; the linear one takes a few dozen milliseconds.
    expect(readZipDirectory(directoryOfSize(0xff_ff))).toHaveLength(0xff_ff)
  })

  test('refuses a directory declaring more entries than maxEntries', () => {
    const zip = buildStoredZip(Array.from({ length: 4 }, (_unused, i) => entry(`p${i}`, 'x')))
    expect(readZipDeclaredEntryCount(zip)).toBe(4)
    expect(readZipDirectory(zip, { maxEntries: 3 })).toBeUndefined()
    expect(readZipDirectory(zip, { maxEntries: 4 })).toHaveLength(4)
  })

  test('never walks past the count the archive declares', () => {
    const zip = buildStoredZip(Array.from({ length: 10 }, (_unused, i) => entry(`p${i}`, 'x')))
    expect(readZipDirectory(declareEntryCount(zip, 3), { maxEntries: 5 })).toHaveLength(3)
  })
})
