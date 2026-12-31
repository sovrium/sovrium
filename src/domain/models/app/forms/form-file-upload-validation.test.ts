/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  acceptEntryAdmits,
  admitFormFile,
  canonicalAcceptAttribute,
  effectiveFileType,
  isAcceptedFileType,
} from './form-file-upload-validation'

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2])
const HTML = new TextEncoder().encode('<!DOCTYPE html><script>1</script>')
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>')
const PDF = new TextEncoder().encode('%PDF-1.7 a document')

const file = (name: string, declaredType: string, bytes: Uint8Array) => ({
  name,
  declaredType,
  bytes,
})

describe('effectiveFileType', () => {
  test('the content wins over the claim when it announces a type', () => {
    expect(effectiveFileType(file('a.png', 'image/png', HTML))).toBe('text/html')
    expect(effectiveFileType(file('a.png', 'image/png', JPEG))).toBe('image/jpeg')
  })

  test('a claim the content refutes gives way to the content, one it cannot check stands, and no claim on unknown content is a byte stream', () => {
    expect(effectiveFileType(file('a.pdf', 'application/pdf', PDF))).toBe('application/pdf')
    expect(effectiveFileType(file('a.png', 'image/png', PDF))).toBe('application/pdf')
    expect(effectiveFileType(file('a.webm', 'audio/webm;codecs=opus', PDF))).toBe('audio/webm')
    expect(effectiveFileType(file('a.bin', '', Uint8Array.from([0, 1, 2])))).toBe(
      'application/octet-stream'
    )
  })
})

describe('admitFormFile judges by content', () => {
  const ZIP = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0, 0, 0])

  test('an archive named .pdf is refused by a PDF field, by extension or by type; a real PDF is admitted as one', () => {
    for (const accept of ['.pdf', 'application/pdf']) {
      expect(admitFormFile({ accept }, file('report.pdf', 'application/pdf', ZIP)).admitted).toBe(
        false
      )
      expect(admitFormFile({ accept }, file('report.pdf', 'application/pdf', PDF))).toEqual({
        admitted: true,
        mimeType: 'application/pdf',
      })
    }
  })

  test('a claim the judge cannot check stands; a content that claims nothing is a byte stream a list refuses', () => {
    const drawing = file('drawing.dwg', 'application/acad', Uint8Array.from([0, 0x13, 0x37]))
    expect(admitFormFile({ accept: '.dwg' }, drawing)).toEqual({
      admitted: true,
      mimeType: 'application/acad',
    })
    const unclaimed = file('blob', '', Uint8Array.from([0, 0x13, 0x37]))
    expect(admitFormFile({ accept: 'application/pdf' }, unclaimed).admitted).toBe(false)
    expect(admitFormFile({}, unclaimed)).toEqual({
      admitted: true,
      mimeType: 'application/octet-stream',
    })
  })
})

describe('isAcceptedFileType', () => {
  test('an absent or empty list admits everything', () => {
    expect(isAcceptedFileType(undefined, 'text/html', 'a.html')).toBe(true)
    expect(isAcceptedFileType(' , ', 'image/png', 'a.png')).toBe(true)
  })

  test('a wildcard admits its family but never scriptable markup', () => {
    expect(isAcceptedFileType('image/*', 'image/png', 'a.png')).toBe(true)
    expect(isAcceptedFileType('image/*', 'image/svg+xml', 'a.svg')).toBe(false)
    expect(isAcceptedFileType('text/*', 'text/html', 'a.html')).toBe(false)
    expect(isAcceptedFileType('text/*', 'text/csv', 'a.csv')).toBe(true)
  })

  test('an exact entry admits its own type, scriptable or not', () => {
    expect(isAcceptedFileType('image/png, image/svg+xml', 'image/svg+xml', 'logo.svg')).toBe(true)
    expect(isAcceptedFileType('IMAGE/PNG', 'image/png', 'a.png')).toBe(true)
    expect(isAcceptedFileType('image/png', 'image/jpeg', 'a.png')).toBe(false)
  })

  test('a legacy JPEG spelling names image/jpeg, and nothing else', () => {
    expect(isAcceptedFileType('image/jpg', 'image/jpeg', 'roof.jpg')).toBe(true)
    expect(isAcceptedFileType('image/pjpeg', 'image/jpeg', 'roof.jpg')).toBe(true)
    expect(isAcceptedFileType('image/jpg', 'image/png', 'roof.png')).toBe(false)
  })

  test('an extension entry admits by name, markup only when the extension names it', () => {
    expect(isAcceptedFileType('.pdf,.docx', 'application/pdf', 'CV.PDF')).toBe(true)
    expect(isAcceptedFileType('.png', 'text/html', 'headshot.png')).toBe(false)
    expect(isAcceptedFileType('.svg', 'image/svg+xml', 'logo.svg')).toBe(true)
    expect(isAcceptedFileType('.pdf', 'application/pdf', 'cv.doc')).toBe(false)
  })
})

describe('admitFormFile', () => {
  test('admits and returns the type to store', () => {
    expect(admitFormFile({ accept: 'image/*' }, file('a.png', 'image/png', JPEG))).toEqual({
      admitted: true,
      mimeType: 'image/jpeg',
    })
  })

  test('refuses markup disguised as an image', () => {
    const verdict = admitFormFile({ accept: 'image/*' }, file('a.png', 'image/png', HTML))
    expect(verdict).toMatchObject({ admitted: false, reason: 'type' })
    expect(admitFormFile({ accept: 'image/*' }, file('a.svg', 'image/svg+xml', SVG))).toMatchObject(
      { admitted: false, reason: 'type' }
    )
  })

  test('the size limit is inclusive and judged before the type', () => {
    expect(admitFormFile({ maxFileSize: PNG.length }, file('a.png', 'image/png', PNG))).toEqual({
      admitted: true,
      mimeType: 'image/png',
    })
    expect(
      admitFormFile(
        { accept: 'application/pdf', maxFileSize: PNG.length - 1 },
        file('a.png', 'image/png', PNG)
      )
    ).toMatchObject({ admitted: false, reason: 'size' })
  })
})

describe('acceptEntryAdmits', () => {
  const cases: readonly (readonly [string, string, string, boolean])[] = [
    ['image/*', 'image/png', 'a.png', true],
    ['image/*', 'image/svg+xml', 'a.svg', false],
    ['image/svg+xml', 'image/svg+xml', 'a.svg', true],
    ['.svg', 'image/svg+xml', 'logo.SVG', true],
    ['.png', 'text/html', 'a.png', false],
    ['.pdf', 'application/pdf', 'a.pdf', true],
    ['.pdf', 'application/pdf', 'pdf', false],
    ['text/*', 'text/html', 'a.html', false],
    ['audio/*', 'video/webm', 'voice-note.webm', true],
    ['audio/*', 'video/mp4', 'clip.mp4', false],
    ['video/*', 'video/webm', 'clip.webm', true],
  ]

  test('answers the server rule for wildcards, extensions and exact types', () => {
    for (const [entry, type, name, admitted] of cases) {
      expect(acceptEntryAdmits(entry, type, name), `${entry} ${type} ${name}`).toBe(admitted)
    }
  })

  test('its source runs on its own, as the page file picker runs it', () => {
    const transcribed = new Function(
      `${String(acceptEntryAdmits)}; return acceptEntryAdmits;`
    )() as typeof acceptEntryAdmits
    for (const [entry, type, name, admitted] of cases) {
      expect(transcribed(entry, type, name), `${entry} ${type} ${name}`).toBe(admitted)
    }
  })
})

describe('canonicalAcceptAttribute', () => {
  test('writes each MIME entry in its registered spelling, once', () => {
    expect(canonicalAcceptAttribute('image/jpg')).toBe('image/jpeg')
    expect(canonicalAcceptAttribute('image/jpg, image/jpeg,image/pjpeg')).toBe('image/jpeg')
    expect(canonicalAcceptAttribute('audio/x-m4a,application/pdf')).toBe(
      'audio/mp4,application/pdf'
    )
  })

  test('leaves wildcards and extensions as written, and drops empty entries', () => {
    expect(canonicalAcceptAttribute('image/*, .JPG ,,.pdf')).toBe('image/*,.JPG,.pdf')
    expect(canonicalAcceptAttribute(' , ')).toBe('')
  })
})
