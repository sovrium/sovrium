/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DOCX_MEDIA_TYPE,
  JUDGE_PREFIX_BYTES,
  detectAttachmentType,
  isAcceptedMediaType,
  isModelImageType,
} from './attachment-content-type'

const text = (value: string): Uint8Array => new TextEncoder().encode(value)
const bytes = (...values: readonly number[]): Uint8Array => Uint8Array.from(values)

describe('detectAttachmentType', () => {
  test('a PDF is a PDF whatever it is called', () => {
    expect(detectAttachmentType(text('%PDF-1.7\n...'), { name: 'notes.txt', mimeType: '' })).toBe(
      'application/pdf'
    )
  })

  test('a ZIP naming word/document.xml is a Word document; any other ZIP is a ZIP', () => {
    const docx = new Uint8Array([...bytes(0x50, 0x4b, 0x03, 0x04), ...text('word/document.xml')])
    expect(detectAttachmentType(docx, { name: 'a.docx', mimeType: '' })).toBe(DOCX_MEDIA_TYPE)
    const zip = new Uint8Array([...bytes(0x50, 0x4b, 0x03, 0x04), ...text('data/x.csv')])
    expect(detectAttachmentType(zip, { name: 'a.docx', mimeType: DOCX_MEDIA_TYPE })).toBe(
      'application/zip'
    )
  })

  test('an executable renamed and declared as a PDF is an executable', () => {
    const exe = new Uint8Array([...text('MZ'), ...new Uint8Array(62), ...text('DOS mode.')])
    expect(detectAttachmentType(exe, { name: 'invoice.pdf', mimeType: 'application/pdf' })).toBe(
      'application/x-msdownload'
    )
    const elf = bytes(0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00)
    expect(detectAttachmentType(elf, { name: 'a.png', mimeType: '' })).toBe(
      'application/x-executable'
    )
  })

  test('a PNG declared as CSV is a PNG', () => {
    const png = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0)
    expect(detectAttachmentType(png, { name: 'rates.csv', mimeType: 'text/csv' })).toBe('image/png')
  })

  test('text takes the declared text type, then the extension, then plain', () => {
    const csv = text('a,b\n1,2\n')
    expect(detectAttachmentType(csv, { name: 'x', mimeType: 'text/csv; charset=utf-8' })).toBe(
      'text/csv'
    )
    expect(detectAttachmentType(csv, { name: 'x.csv', mimeType: 'application/octet-stream' })).toBe(
      'text/csv'
    )
    expect(detectAttachmentType(text('# Title'), { name: 'n.md', mimeType: '' })).toBe(
      'text/markdown'
    )
    expect(detectAttachmentType(text('hello'), { name: 'n.bin', mimeType: 'image/png' })).toBe(
      'text/plain'
    )
  })

  test('8-bit text is text; a control byte and an empty file are not', () => {
    expect(detectAttachmentType(bytes(0x52, 0xe9, 0x6e), { name: 'a.txt', mimeType: '' })).toBe(
      'text/plain'
    )
    expect(detectAttachmentType(text('a\u0001b'), { name: 'a.txt', mimeType: '' })).toBeUndefined()
    expect(detectAttachmentType(new Uint8Array(), { name: 'a.txt', mimeType: '' })).toBeUndefined()
  })
})

/** A ZIP whose first entry is named `entry`. */
const zipNaming = (entry: string) =>
  new Uint8Array([...bytes(0x50, 0x4b, 0x03, 0x04), ...new Uint8Array(26), ...text(entry)])
/** An ISO media file of `brand`. */
const iso = (brand: string) => new Uint8Array([0, 0, 0, 0x18, ...text(`ftyp${brand}`), 0, 0])
/** A RIFF container of `kind`. */
const riff = (kind: string) => new Uint8Array([...text('RIFF'), 1, 2, 3, 0, ...text(kind)])

describe('detectAttachmentType — office, packages, media, archives and fonts', () => {
  test('an Office archive by the part it names, and an OpenDocument or EPUB by its mimetype entry', () => {
    expect(detectAttachmentType(zipNaming('xl/workbook.xml'), { name: 'a', mimeType: '' })).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    )
    expect(
      detectAttachmentType(zipNaming('ppt/presentation.xml'), { name: 'a', mimeType: '' })
    ).toBe('application/vnd.openxmlformats-officedocument.presentationml.presentation')
    expect(
      detectAttachmentType(zipNaming('mimetypeapplication/vnd.oasis.opendocument.text'), {
        name: 'a',
        mimeType: '',
      })
    ).toBe('application/vnd.oasis.opendocument.text')
    expect(
      detectAttachmentType(zipNaming('mimetypeapplication/epub+zip'), { name: 'a', mimeType: '' })
    ).toBe('application/epub+zip')
  })

  test('media, archives and fonts by their signature, whatever they are called', () => {
    const named = { name: 'cover.pdf', mimeType: 'application/pdf' }
    expect(detectAttachmentType(iso('isom'), named)).toBe('video/mp4')
    expect(detectAttachmentType(iso('avif'), named)).toBe('image/avif')
    expect(detectAttachmentType(iso('M4A '), named)).toBe('audio/mp4')
    expect(detectAttachmentType(riff('WAVE'), named)).toBe('audio/wav')
    expect(detectAttachmentType(bytes(0x49, 0x44, 0x33, 4, 0, 0), named)).toBe('audio/mpeg')
    expect(detectAttachmentType(bytes(0x1f, 0x8b, 8, 0), named)).toBe('application/gzip')
    expect(detectAttachmentType(bytes(0x42, 0x4d, 0x3a, 0, 0, 0), named)).toBe('image/bmp')
    expect(detectAttachmentType(bytes(0x77, 0x4f, 0x46, 0x32, 0, 1), named)).toBe('font/woff2')
  })

  test('a container its signature cannot tell apart takes the declared type within its family', () => {
    const ole = bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0)
    expect(detectAttachmentType(ole, { name: 'old.xls', mimeType: '' })).toBe(
      'application/vnd.ms-excel'
    )
    expect(detectAttachmentType(ole, { name: 'old.pdf', mimeType: 'application/pdf' })).toBe(
      'application/x-ole-storage'
    )
  })

  test('a JSON file, and a note that opens with a signature, stay text', () => {
    expect(detectAttachmentType(text('{"a":1}'), { name: 'a.json', mimeType: '' })).toBe(
      'application/json'
    )
    expect(detectAttachmentType(text('BMW,1\nAudi,2\n'), { name: 'cars.csv', mimeType: '' })).toBe(
      'text/csv'
    )
  })
})

describe('detectAttachmentType — PDF header window and XML', () => {
  test('a PDF whose header sits behind a few bytes of junk is a PDF, as readers take it', () => {
    const junk = new Uint8Array([...bytes(0x00, 0x01, 0x02), ...text('%PDF-1.4\n')])
    expect(detectAttachmentType(junk, { name: 'a.pdf', mimeType: '' })).toBe('application/pdf')
  })

  test('an XML document is XML, never HTML', () => {
    const gpx = text('<?xml version="1.0"?>\n<gpx version="1.1"><trk/></gpx>')
    expect(detectAttachmentType(gpx, { name: 'ridge.gpx', mimeType: '' })).toBe('application/xml')
  })
})

describe('detectAttachmentType — the judge reads a bounded prefix', () => {
  test('bytes past the prefix are never read: a NUL there leaves a large note text', () => {
    const large = new Uint8Array(JUDGE_PREFIX_BYTES + 4 * 1024 * 1024).fill(0x61)
    expect(detectAttachmentType(large, { name: 'notes.txt', mimeType: '' })).toBe('text/plain')
  })

  test('a preamble longer than the prefix is not judged markup, never HTML', () => {
    const comment = `<!-- ${'x'.repeat(JUDGE_PREFIX_BYTES)} -->`
    const page = text(`${comment}<html><body>late</body></html>`)
    expect(detectAttachmentType(page, { name: 'notes.txt', mimeType: '' })).toBe('text/plain')
  })

  test("a ZIP's parts are read from its central directory, not its body", () => {
    const body = text('word/document.xml appears only inside a stored file')
    const directory = text('PK\x01\x02 data/rows.csv')
    const end = new Uint8Array(22)
    end.set(text('PK\x05\x06'))
    const offset = 4 + body.length
    end.set([directory.length, 0, 0, 0], 12)
    end.set([offset & 0xff, (offset >> 8) & 0xff, 0, 0], 16)
    const zip = new Uint8Array([...bytes(0x50, 0x4b, 0x03, 0x04), ...body, ...directory, ...end])
    expect(detectAttachmentType(zip, { name: 'a.docx', mimeType: '' })).toBe('application/zip')
  })
})

describe('isAcceptedMediaType', () => {
  test('matches a full type, a family wildcard, and ignores case and parameters', () => {
    expect(isAcceptedMediaType('text/csv', ['application/pdf', 'text/csv'])).toBe(true)
    expect(isAcceptedMediaType('image/png', ['image/*'])).toBe(true)
    expect(isAcceptedMediaType('TEXT/CSV', ['text/csv; charset=utf-8'])).toBe(true)
    expect(isAcceptedMediaType('image/png', ['text/csv'])).toBe(false)
    expect(isAcceptedMediaType('text/csv', [])).toBe(false)
  })
})

describe('isModelImageType', () => {
  test('the raster formats are pictures; SVG and every other type are not', () => {
    expect(isModelImageType('image/png')).toBe(true)
    expect(isModelImageType('IMAGE/JPEG')).toBe(true)
    expect(isModelImageType('image/webp')).toBe(true)
    expect(isModelImageType('image/svg+xml')).toBe(false)
    expect(isModelImageType('text/csv')).toBe(false)
  })
})
