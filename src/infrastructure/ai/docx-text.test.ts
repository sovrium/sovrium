/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { crc32, deflateRawSync } from 'node:zlib'
import { describe, expect, test } from 'bun:test'
import { DOCX_MAX_UNPACKED_BYTES, docxToText, wordXmlToText } from './docx-text'

const u16 = (value: number): number[] => [value & 0xff, (value >> 8) & 0xff]
const u32 = (value: number): number[] => [...u16(value & 0xff_ff), ...u16(value >>> 16)]

/** A minimal ZIP archive holding `entries`, each stored or deflated. */
const zip = (
  entries: readonly { readonly name: string; readonly body: string; readonly deflate: boolean }[]
): Uint8Array => {
  const encoder = new TextEncoder()
  const parts = entries.map((entry) => {
    const name = encoder.encode(entry.name)
    const raw = encoder.encode(entry.body)
    const data = entry.deflate ? new Uint8Array(deflateRawSync(raw)) : raw
    return { name, data, method: entry.deflate ? 8 : 0, size: raw.length }
  })
  const locals = parts.map((part) => [
    ...u32(0x04_03_4b_50),
    ...u16(20),
    ...u16(0),
    ...u16(part.method),
    ...u32(0),
    ...u32(0),
    ...u32(part.data.length),
    ...u32(part.size),
    ...u16(part.name.length),
    ...u16(0),
    ...part.name,
    ...part.data,
  ])
  const offsets = locals.reduce<number[]>(
    (acc, local, index) => [...acc, (acc[index] ?? 0) + local.length],
    [0]
  )
  const central = parts.flatMap((part, index) => [
    ...u32(0x02_01_4b_50),
    ...u16(20),
    ...u16(20),
    ...u16(0),
    ...u16(part.method),
    ...u32(0),
    ...u32(0),
    ...u32(part.data.length),
    ...u32(part.size),
    ...u16(part.name.length),
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u32(0),
    ...u32(offsets[index] ?? 0),
    ...part.name,
  ])
  const centralStart = offsets[parts.length] ?? 0
  const eocd = [
    ...u32(0x06_05_4b_50),
    ...u16(0),
    ...u16(0),
    ...u16(parts.length),
    ...u16(parts.length),
    ...u32(central.length),
    ...u32(centralStart),
    ...u16(0),
  ]
  return Uint8Array.from([...locals.flat(), ...central, ...eocd])
}

const BODY =
  '<w:document><w:body>' +
  '<w:p><w:r><w:t>Quote Q-2026-114</w:t></w:r></w:p>' +
  '<w:p><w:r><w:t xml:space="preserve">Workshop</w:t><w:tab/><w:t>2 400 &amp; VAT</w:t></w:r></w:p>' +
  '</w:body></w:document>'

describe('docxToText', () => {
  test('reads the body of a deflated document, after other entries', () => {
    const archive = zip([
      { name: '[Content_Types].xml', body: '<Types/>', deflate: true },
      { name: 'word/document.xml', body: BODY, deflate: true },
    ])
    expect(docxToText(archive)).toBe('Quote Q-2026-114\nWorkshop\t2 400 & VAT')
  })

  test('reads a stored (uncompressed) body', () => {
    expect(docxToText(zip([{ name: 'word/document.xml', body: BODY, deflate: false }]))).toBe(
      'Quote Q-2026-114\nWorkshop\t2 400 & VAT'
    )
  })

  test('a ZIP without a body, and bytes that are not a ZIP, answer undefined', () => {
    expect(docxToText(zip([{ name: 'data.csv', body: 'a,b', deflate: false }]))).toBeUndefined()
    expect(docxToText(new TextEncoder().encode('not a zip archive at all'))).toBeUndefined()
    expect(docxToText(new Uint8Array(4))).toBeUndefined()
  })
})

/** One entry of {@link craftZip}: its payload is deflated for method 8, and its sizes may lie. */
interface CraftedEntry {
  readonly name: string
  readonly data: Uint8Array
  readonly method?: number
  readonly declaredSize?: number
}

/**
 * A ZIP archive built from buffers, with true CRC-32s: what a hostile fixture
 * needs that the helper above, built for small text, cannot hold.
 */
const craftZip = (entries: readonly CraftedEntry[]): Buffer => {
  const parts = entries.map((entry) => {
    const name = Buffer.from(entry.name, 'utf8')
    const method = entry.method ?? 0
    const data = method === 8 ? deflateRawSync(entry.data) : Buffer.from(entry.data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04_03_4b_50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(crc32(entry.data), 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(entry.declaredSize ?? entry.data.length, 22)
    local.writeUInt16LE(name.length, 26)
    return { entry, method, name, data, local: Buffer.concat([local, name, data]) }
  })
  const ends = { total: 0 }
  const offsets = parts.map((part) => {
    const at = ends.total
    ends.total += part.local.length
    return at
  })
  const central = Buffer.concat(
    parts.map((part, index) => {
      const header = Buffer.alloc(46)
      header.writeUInt32LE(0x02_01_4b_50, 0)
      header.writeUInt16LE(20, 4)
      header.writeUInt16LE(20, 6)
      header.writeUInt16LE(part.method, 10)
      header.writeUInt32LE(crc32(part.entry.data), 16)
      header.writeUInt32LE(part.data.length, 20)
      header.writeUInt32LE(part.entry.declaredSize ?? part.entry.data.length, 24)
      header.writeUInt16LE(part.name.length, 28)
      header.writeUInt32LE(offsets[index] ?? 0, 42)
      return Buffer.concat([header, part.name])
    })
  )
  const body = Buffer.concat(parts.map((part) => part.local))
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06_05_4b_50, 0)
  end.writeUInt16LE(parts.length, 8)
  end.writeUInt16LE(parts.length, 10)
  end.writeUInt32LE(central.length, 12)
  end.writeUInt32LE(body.length, 16)
  return Buffer.concat([body, central, end])
}

const MIB = 1024 * 1024
const BODY_BYTES = new TextEncoder().encode(BODY)

describe('docxToText against hostile archives', () => {
  test('refuses a body that unpacks past the cap, without allocating it', () => {
    const bomb = craftZip([
      { name: 'word/document.xml', data: new Uint8Array(DOCX_MAX_UNPACKED_BYTES + MIB), method: 8 },
    ])
    // A thousandfold: the archive is a few dozen kilobytes.
    expect(bomb.length).toBeLessThan(128 * 1024)
    expect(docxToText(bomb)).toBeUndefined()
  })

  test('holds the cap whatever size the directory declares', () => {
    const lying = craftZip([
      {
        name: 'word/document.xml',
        data: new Uint8Array(DOCX_MAX_UNPACKED_BYTES + MIB),
        method: 8,
        declaredSize: 10,
      },
    ])
    expect(docxToText(lying)).toBeUndefined()
  })

  test('takes no traversal name for the body: names are compared as written', () => {
    const elsewhere = ['../word/document.xml', '/word/document.xml', 'word\\document.xml']
    elsewhere.forEach((name) =>
      expect(docxToText(craftZip([{ name, data: BODY_BYTES }]))).toBeUndefined()
    )
  })

  test('reads the first of two bodies of the same name', () => {
    const twice = craftZip([
      { name: 'word/document.xml', data: BODY_BYTES },
      {
        name: 'word/document.xml',
        data: new TextEncoder().encode('<w:p><w:t>second</w:t></w:p>'),
      },
    ])
    expect(docxToText(twice)).toBe('Quote Q-2026-114\nWorkshop\t2 400 & VAT')
  })

  test('refuses a truncated directory; an over-declared count fails only once the walk passes the body', () => {
    const whole = craftZip([
      { name: '[Content_Types].xml', data: new TextEncoder().encode('<Types/>') },
      { name: 'word/document.xml', data: BODY_BYTES },
    ])
    const centralOffset = whole.readUInt32LE(whole.length - 6)
    const truncated = Buffer.concat([
      whole.subarray(0, centralOffset + 30),
      whole.subarray(whole.length - 22),
    ])
    expect(docxToText(truncated)).toBeUndefined()
    const overDeclared = Buffer.from(whole)
    overDeclared.writeUInt16LE(9, overDeclared.length - 12)
    overDeclared.writeUInt16LE(9, overDeclared.length - 14)
    // The body comes second, within the two real headers: the walk finds it before the lie.
    expect(docxToText(overDeclared)).toBe('Quote Q-2026-114\nWorkshop\t2 400 & VAT')
    const bodyFirstMissing = craftZip([{ name: 'a.xml', data: new TextEncoder().encode('<a/>') }])
    bodyFirstMissing.writeUInt16LE(9, bodyFirstMissing.length - 12)
    expect(docxToText(bodyFirstMissing)).toBeUndefined()
  })

  test('refuses a body in a method it does not read, encryption included', () => {
    // 14 is LZMA, 99 the AES encryption of WinZip.
    ;[14, 99].forEach((method) => {
      const archive = craftZip([{ name: 'word/document.xml', data: BODY_BYTES }])
      const centralOffset = archive.readUInt32LE(archive.length - 6)
      archive.writeUInt16LE(method, centralOffset + 10)
      expect(docxToText(archive)).toBeUndefined()
    })
  })

  test('walks the largest directory a ZIP can declare and answers undefined', () => {
    const many = craftZip(
      Array.from({ length: 0xff_ff }, (_unused, index) => ({
        name: `p${index}`,
        data: new Uint8Array(0),
      }))
    )
    const started = performance.now()
    expect(docxToText(many)).toBeUndefined()
    expect(performance.now() - started).toBeLessThan(2000)
  })
})

/**
 * Why the readers of an archive a user supplies do not go through the
 * runtime's own zip reader (`Bun.Archive`, which reads zip since Bun 1.5.0).
 * Each test pins one fact of that reader that the hand-written readers need
 * otherwise; a runtime upgrade that turns one red is a reason to look again.
 */
describe('Bun.Archive is not a bounded reader of a user-supplied archive', () => {
  test('it inflates a body past the 64 MiB this reader refuses, from a small archive', async () => {
    // 1,032 times the archive, never less than 64 MiB: an incompressible
    // 128 KiB part lifts the ceiling past the body, which docxToText refuses.
    const noise = new Uint8Array(128 * 1024).map((_unused, index) => (index * 2_654_435_761) >>> 24)
    const archive = craftZip([
      { name: 'media/noise.bin', data: noise },
      { name: 'word/document.xml', data: new Uint8Array(DOCX_MAX_UNPACKED_BYTES + MIB), method: 8 },
    ])
    expect(archive.length).toBeLessThan(256 * 1024)
    expect(docxToText(archive)).toBeUndefined()
    const files = await new Bun.Archive(archive).files('word/document.xml')
    expect(files.get('word/document.xml')?.size).toBe(DOCX_MAX_UNPACKED_BYTES + MIB)
  })

  test('it inflates an entry a thousandfold, with no ratio a caller can set', async () => {
    const archive = craftZip([{ name: 'bomb.bin', data: new Uint8Array(8 * MIB), method: 8 }])
    expect(archive.length).toBeLessThan(16 * 1024)
    const files = await new Bun.Archive(archive).files()
    expect(files.get('bomb.bin')?.size).toBe(8 * MIB)
  })

  test('it lists the entries only by inflating them, and only asynchronously', async () => {
    const methods = Object.getOwnPropertyNames(Bun.Archive.prototype).toSorted()
    expect(methods).toEqual(['blob', 'bytes', 'constructor', 'extract', 'files'])
    const archive = craftZip([{ name: 'word/document.xml', data: BODY_BYTES }])
    expect(new Bun.Archive(archive).files()).toBeInstanceOf(Promise)
  })

  test('it rewrites a traversal name into one this reader would take for the body', async () => {
    const archive = craftZip([{ name: '../word/document.xml', data: BODY_BYTES }])
    expect(docxToText(archive)).toBeUndefined()
    const files = await new Bun.Archive(archive).files()
    expect([...files.keys()]).toEqual(['word/document.xml'])
  })

  test('it keeps the last of two entries of one name, where this reader keeps the first', async () => {
    const archive = craftZip([
      { name: 'word/document.xml', data: new TextEncoder().encode('first') },
      { name: 'word/document.xml', data: new TextEncoder().encode('second') },
    ])
    const files = await new Bun.Archive(archive).files()
    expect(await files.get('word/document.xml')?.text()).toBe('second')
  })
})

describe('wordXmlToText', () => {
  test('decodes entities and turns breaks into new lines', () => {
    expect(wordXmlToText('<w:p><w:t>a&lt;b&#x41;&#66;</w:t><w:br/><w:t>c</w:t></w:p>')).toBe(
      'a<bAB\nc'
    )
  })
})
