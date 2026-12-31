/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readTarEntries } from './tar-entries'
import { TAR_END_OF_ARCHIVE, tarBodyPadding, tarFileHeader } from './tar-headers'

const encode = (text: string) => new TextEncoder().encode(text)

const tarOf = (files: readonly (readonly [string, string])[]): Uint8Array =>
  Uint8Array.from(
    files
      .flatMap(([path, text]) => {
        const body = encode(text)
        return [
          ...tarFileHeader(path, body.byteLength, 1_764_000_000),
          ...body,
          ...tarBodyPadding(body.byteLength),
        ]
      })
      .concat([...TAR_END_OF_ARCHIVE])
  )

describe('tarBodyPadding', () => {
  test('pads a body to a whole number of 512-byte blocks', () => {
    expect(tarBodyPadding(0).byteLength).toBe(0)
    expect(tarBodyPadding(1).byteLength).toBe(511)
    expect(tarBodyPadding(512).byteLength).toBe(0)
    expect(tarBodyPadding(513).byteLength).toBe(511)
  })
})

describe('tarFileHeader', () => {
  test('a short path is one ustar header block', () => {
    expect(tarFileHeader('manifest.json', 10, 0).byteLength).toBe(512)
  })

  test('a path over 100 bytes that splits at a slash stays in one ustar block', () => {
    const path = `project/config/pages/${'quarterly-revenue-report/'.repeat(4)}page.yaml`
    expect(path.length).toBeGreaterThan(100)
    expect(tarFileHeader(path, 3, 0).byteLength).toBe(512)
  })

  test('a path no ustar split fits takes a pax header before the entry', () => {
    const path = `storage/${'invoices-2026-archive-folder/'.repeat(10)}INV-0421.pdf`
    expect(tarFileHeader(path, 3, 0).byteLength).toBeGreaterThan(512)
  })

  test('every spelling reads back through the header reader, as regular 0644 files', () => {
    const files = [
      ['manifest.json', '{"format":"sovrium-backup"}\n'],
      [`project/config/pages/${'quarterly-revenue-report/'.repeat(4)}page.yaml`, 'name: Q\n'],
      [`project/config/pages/${'quarterly-revenue-report-'.repeat(4)}page.yaml`, 'name: R\n'],
      [`storage/${'invoices-2026-archive-folder/'.repeat(10)}INV-0421.pdf`, '%PDF-1.7'],
      ['storage/empty.txt', ''],
      ['storage/café-menu.pdf', 'menu'],
    ] as const
    const entries = readTarEntries(tarOf(files))
    expect(entries?.map((entry) => [entry.path, entry.type, entry.mode])).toEqual(
      files.map(([path]) => [path, 'file', 0o644])
    )
    expect(entries?.map((entry) => new TextDecoder().decode(entry.bytes))).toEqual(
      files.map(([, text]) => text)
    )
  })

  test('reads back through Bun.Archive, the reader a restore uses', async () => {
    const files = [
      ['database.sql', 'SELECT 1;\n'],
      [`storage/${'invoices-2026-archive-folder/'.repeat(10)}INV-0421.pdf`, '%PDF-1.7'],
    ] as const
    const read = await new Bun.Archive(tarOf(files)).files()
    expect([...read.keys()]).toEqual(files.map(([path]) => path))
    expect(await read.get('database.sql')?.text()).toBe('SELECT 1;\n')
  })

  test('a size of 8 GiB or more is carried by a pax size record', () => {
    const header = tarFileHeader('database.sql', 8 * 1024 ** 3, 0)
    expect(header.byteLength).toBeGreaterThan(512)
    expect(new TextDecoder().decode(header.subarray(512, 1024))).toContain(
      `size=${8 * 1024 ** 3}\n`
    )
  })

  test('the pax record length counts its own digits', () => {
    const path = `storage/${'x/'.repeat(200)}file.bin`
    const header = tarFileHeader(path, 1, 0)
    const body = new TextDecoder().decode(header.subarray(512, 1024)).replace(/\0+$/, '')
    const [length] = body.split(' ')
    expect(Number(length)).toBe(new TextEncoder().encode(body).byteLength)
  })
})
