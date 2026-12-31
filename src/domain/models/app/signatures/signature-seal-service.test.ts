/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Buffer } from 'node:buffer'
import { describe, expect, test } from 'bun:test'
import {
  BYTE_RANGE_PLACEHOLDER,
  SEAL_CONTENTS_BYTES,
  chainHeadImprint,
  fixSealSlot,
  lastPdfSignature,
  sha256Bytes,
  signedSpans,
  withSealContents,
} from './signature-seal-service'

const P = String(BYTE_RANGE_PLACEHOLDER)

/** A file shaped as the writer saves it: a prefix, then a signature dictionary with the placeholder. */
const saved = (prefix: string) =>
  new Uint8Array(
    Buffer.from(
      `${prefix}<< /Type /Sig /ByteRange [ 0 ${P} ${P} ${P} ] /Contents <${'0'.repeat(SEAL_CONTENTS_BYTES * 2)}> >>\ntrailer\n%%EOF\n`,
      'latin1'
    )
  )

/** A tiny DER SEQUENCE standing in for a CMS. */
const cms = Uint8Array.from([0x30, 0x03, 0x02, 0x01, 0x07])

describe('fixSealSlot', () => {
  test('writes the real byte range over the placeholder, keeping the length', () => {
    const file = saved('%PDF-1.7\nfrozen copy\n')
    const fixed = fixSealSlot(file, 0)
    expect(fixed).toBeDefined()
    if (fixed === undefined) return
    expect(fixed.bytes.length).toBe(file.length)
    const [start, first, second, rest] = fixed.slot.byteRange
    expect(start).toBe(0)
    expect(String.fromCharCode(fixed.bytes[first] ?? 0)).toBe('<')
    expect(String.fromCharCode(fixed.bytes[second - 1] ?? 0)).toBe('>')
    expect(second + rest).toBe(file.length)
    expect(Buffer.from(fixed.bytes).toString('latin1')).toContain(`/ByteRange [ 0 ${first} `)
  })

  test('finds no slot before `from`', () => {
    const file = saved('%PDF-1.7\n')
    expect(fixSealSlot(file, file.length)).toBeUndefined()
  })
})

describe('withSealContents and lastPdfSignature', () => {
  test('a CMS written into the slot reads back with its range covering the whole file', () => {
    const fixed = fixSealSlot(saved('%PDF-1.7\n'), 0)
    if (fixed === undefined) throw new Error('no slot')
    const sealed = withSealContents(fixed.bytes, fixed.slot, cms)
    if (sealed === undefined) throw new Error('did not fit')
    const signature = lastPdfSignature(sealed)
    expect(signature?.coversWholeFile).toBe(true)
    expect(Array.from(signature?.cms ?? [])).toEqual(Array.from(cms))
    // Only the /Contents string changed, so the spans hash the same before and after.
    expect(sha256Bytes(signedSpans(sealed, fixed.slot.byteRange))).toEqual(
      sha256Bytes(signedSpans(fixed.bytes, fixed.slot.byteRange))
    )
  })

  test('a CMS larger than the placeholder does not fit', () => {
    const fixed = fixSealSlot(saved(''), 0)
    if (fixed === undefined) throw new Error('no slot')
    expect(
      withSealContents(fixed.bytes, fixed.slot, new Uint8Array(SEAL_CONTENTS_BYTES + 1))
    ).toBeUndefined()
  })

  test('a file without a signature reads as none', () => {
    expect(lastPdfSignature(new Uint8Array(Buffer.from('%PDF-1.7\n%%EOF\n')))).toBeUndefined()
  })

  test('a byte range that leaves bytes out of the file is reported', () => {
    const fixed = fixSealSlot(saved('%PDF\n'), 0)
    if (fixed === undefined) throw new Error('no slot')
    const sealed = withSealContents(fixed.bytes, fixed.slot, cms) ?? new Uint8Array()
    const appended = new Uint8Array(Buffer.concat([sealed, Buffer.from('more\n')]))
    expect(lastPdfSignature(appended)?.coversWholeFile).toBe(false)
  })
})

describe('chainHeadImprint', () => {
  test('is the 32 octets of the head hash', () => {
    expect(Buffer.from(chainHeadImprint('ab'.repeat(32))).toString('hex')).toBe('ab'.repeat(32))
  })
})
