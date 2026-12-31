/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  CLAIM_FAMILIES,
  claimFamilyOf,
  isAdmittedBy,
  judgeUpload,
  nameClaimOf,
  type UploadVerdict,
} from './upload-claims'

const text = (value: string): Uint8Array => new TextEncoder().encode(value)
const bytes = (...values: readonly number[]): Uint8Array => Uint8Array.from(values)
const ZIP = bytes(0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00)
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d)
/** `value` as UTF-16 little-endian behind its byte-order mark (code points below U+0100 only). */
const utf16le = (value: string): Uint8Array =>
  Uint8Array.from([0xff, 0xfe, ...[...value].flatMap((c) => [c.charCodeAt(0), 0])])
const listOf =
  (...types: readonly string[]) =>
  (type: string): boolean =>
    types.includes(type)
const admitted = (verdict: Readonly<UploadVerdict>, ...types: readonly string[]): boolean =>
  isAdmittedBy(verdict, listOf(...types))

describe('the claim families', () => {
  test('each type belongs to one family, and every OpenDocument type is a ZIP', () => {
    const members = Object.values(CLAIM_FAMILIES).flat()
    expect(new Set(members).size).toBe(members.length)
    expect(claimFamilyOf('application/vnd.oasis.opendocument.text')).toBe('zip')
    expect(claimFamilyOf('image/vnd.dwg')).toBeUndefined()
  })

  test('the name claims the type its extension gives, or nothing', () => {
    expect(nameClaimOf('launch.key')).toBe('application/vnd.apple.keynote')
    expect(nameClaimOf('plan.dwg')).toBe('image/vnd.dwg')
    expect(nameClaimOf('blob')).toBeUndefined()
    expect(nameClaimOf('blob.qqq')).toBeUndefined()
  })
})

describe('judgeUpload — a checkable claim must hold', () => {
  test('an archive whose name and declaration say PDF holds no claim', () => {
    const verdict = judgeUpload(ZIP, { name: 'report.pdf', mimeType: 'application/pdf' }, 'name')
    expect(verdict.holding).toEqual([])
    expect(verdict.stored).toBe('application/zip')
    expect(admitted(verdict, 'application/pdf')).toBe(false)
  })

  test('a Keynote deck, a ZIP inside, holds its claim and is stored as Keynote', () => {
    const verdict = judgeUpload(
      ZIP,
      { name: 'launch.key', mimeType: 'application/vnd.apple.keynote' },
      'name'
    )
    expect(admitted(verdict, 'application/vnd.apple.keynote')).toBe(true)
    expect(verdict.stored).toBe('application/vnd.apple.keynote')
  })

  test('a PNG named as a JPEG holds the raster claim and is stored as a PNG', () => {
    const verdict = judgeUpload(PNG, { name: 'a.jpg', mimeType: 'image/jpeg' }, 'name')
    expect(admitted(verdict, 'image/jpeg')).toBe(true)
    expect(verdict.stored).toBe('image/png')
  })

  test('text named as a PNG holds no claim', () => {
    const verdict = judgeUpload(text('not a picture'), { name: 'a.png', mimeType: '' }, 'name')
    expect(verdict.nameStands).toBe(false)
    expect(admitted(verdict, 'image/png')).toBe(false)
    expect(verdict.stored).toBe('text/plain')
  })
})

describe('judgeUpload — claims the content cannot check, and text claims', () => {
  test('a drawing nobody recognises keeps the type it claims', () => {
    const dwg = new Uint8Array([...text('AC1032'), ...bytes(0, 0, 0, 0, 0, 0x1f)])
    const verdict = judgeUpload(dwg, { name: 'plan.dwg', mimeType: 'image/vnd.dwg' }, 'name')
    expect(admitted(verdict, 'image/vnd.dwg')).toBe(true)
    expect(verdict.stored).toBe('image/vnd.dwg')
  })

  test('a GPX track is admitted as GPX, never judged HTML', () => {
    const gpx = text('<?xml version="1.0"?><gpx version="1.1"/>')
    const verdict = judgeUpload(gpx, { name: 'ridge.gpx', mimeType: 'application/gpx+xml' }, 'name')
    expect(admitted(verdict, 'application/gpx+xml')).toBe(true)
    expect(verdict.stored).toBe('application/gpx+xml')
  })

  test('a CSV Windows declares as Excel is admitted as Excel and stored as a CSV', () => {
    const csv = text('order,total\n1042,1280.00\n')
    const verdict = judgeUpload(
      csv,
      { name: 'march.csv', mimeType: 'application/vnd.ms-excel' },
      'declared'
    )
    expect(admitted(verdict, 'application/vnd.ms-excel')).toBe(true)
    expect(verdict.stored).toBe('text/csv')
  })

  test('a text claim fails on binary content', () => {
    const verdict = judgeUpload(bytes(0, 1, 2, 3), { name: 'a.yaml', mimeType: '' }, 'name')
    expect(verdict.holding).toEqual([])
    expect(verdict.stored).toBe('application/octet-stream')
  })
})

describe('judgeUpload — text in any common encoding, and empty files', () => {
  test('a Windows-1252 CSV with accented letters is admitted as a CSV', () => {
    const csv = Uint8Array.from([
      ...text('nom;ville\nRen'),
      0xe9,
      ...text(';Orl'),
      0xe9,
      0x61,
      0x6e,
      0x73,
      0x0d,
      0x0a,
    ])
    const verdict = judgeUpload(csv, { name: 'clients.csv', mimeType: 'text/csv' }, 'name')
    expect(admitted(verdict, 'text/csv')).toBe(true)
    expect(verdict.stored).toBe('text/csv')
  })

  test('a UTF-16 text file with its byte-order mark is admitted as text', () => {
    const utf16 = Uint8Array.from([0xff, 0xfe, 0x48, 0x00, 0x69, 0x00, 0x0d, 0x00, 0x0a, 0x00])
    const verdict = judgeUpload(utf16, { name: 'notes.txt', mimeType: 'text/plain' }, 'name')
    expect(admitted(verdict, 'text/plain')).toBe(true)
    expect(verdict.stored).toBe('text/plain')
  })

  test('an empty .txt and an empty .csv each take their claim', () => {
    const empty = new Uint8Array(0)
    const note = judgeUpload(empty, { name: 'empty.txt', mimeType: '' }, 'name')
    expect(admitted(note, 'text/plain')).toBe(true)
    expect(note.stored).toBe('text/plain')
    const sheet = judgeUpload(empty, { name: 'empty.csv', mimeType: 'text/csv' }, 'declared')
    expect(admitted(sheet, 'text/csv')).toBe(true)
    expect(sheet.stored).toBe('text/csv')
  })
})

describe('judgeUpload — markup past the 64 KiB the judge reads', () => {
  const KIB_100 = 100 * 1024

  test('a 100 KiB SVG whose root is at byte 0 is an SVG, admitted where SVG is named', () => {
    const svg = text(`<svg xmlns="http://www.w3.org/2000/svg">${'<g/>'.repeat(KIB_100 / 4)}</svg>`)
    const verdict = judgeUpload(svg, { name: 'map.svg', mimeType: 'image/svg+xml' }, 'name')
    expect(verdict.judged).toBe('image/svg+xml')
    expect(admitted(verdict, 'image/svg+xml')).toBe(true)
  })

  test('a 100 KiB HTML page is HTML, refused under a text-only list', () => {
    const page = text(`<html><body>${'<p>row</p>'.repeat(KIB_100 / 10)}</body></html>`)
    const verdict = judgeUpload(page, { name: 'notes.txt', mimeType: 'text/plain' }, 'declared')
    expect(verdict.judged).toBe('text/html')
    expect(admitted(verdict, 'text/plain', 'text/csv')).toBe(false)
  })

  test('a file whose preamble alone runs past the prefix falls to its claims', () => {
    const page = text(`<!-- ${'x'.repeat(KIB_100)} --><html><body>late</body></html>`)
    const verdict = judgeUpload(page, { name: 'notes.txt', mimeType: 'text/plain' }, 'declared')
    expect(verdict.judged).toBe('text/plain')
    expect(admitted(verdict, 'text/plain')).toBe(true)
  })
})

describe('judgeUpload — UTF-16 is decoded before it is judged', () => {
  test('UTF-16 HTML is HTML', () => {
    const page = utf16le('<html><script>alert(1)</script></html>')
    const verdict = judgeUpload(page, { name: 'notes.txt', mimeType: 'text/plain' }, 'name')
    expect(verdict.judged).toBe('text/html')
    expect(admitted(verdict, 'text/plain')).toBe(false)
  })

  test('a UTF-16 CSV stays text; UTF-16 that decodes to control characters is not text', () => {
    const csv = utf16le('nom;ville\r\nRen\u00e9;Orl\u00e9ans\r\n')
    const verdict = judgeUpload(csv, { name: 'clients.csv', mimeType: 'text/csv' }, 'name')
    expect(admitted(verdict, 'text/csv')).toBe(true)
    expect(verdict.stored).toBe('text/csv')
    const binary = Uint8Array.from([0xff, 0xfe, 0x01, 0x00, 0x02, 0x00])
    expect(judgeUpload(binary, { name: 'a.csv', mimeType: '' }, 'name').holding).toEqual([])
  })
})

describe('judgeUpload — active content keeps its type', () => {
  test('HTML named as a note or a picture is stored as HTML, holding no other claim', () => {
    const page = text('<html><script>alert(1)</script></html>')
    const verdict = judgeUpload(page, { name: 'notes.txt', mimeType: 'text/plain' }, 'name')
    expect(verdict.holding).toEqual([])
    expect(verdict.nameStands).toBe(false)
    expect(verdict.stored).toBe('text/html')
    expect(admitted(verdict, 'text/plain')).toBe(false)
  })

  test('an executable named as a drawing is stored as an executable', () => {
    const exe = new Uint8Array([...text('MZ'), ...new Uint8Array(30)])
    const verdict = judgeUpload(exe, { name: 'plan.dwg', mimeType: 'image/vnd.dwg' }, 'name')
    expect(verdict.stored).toBe('application/x-msdownload')
    expect(admitted(verdict, 'image/vnd.dwg')).toBe(false)
  })
})
