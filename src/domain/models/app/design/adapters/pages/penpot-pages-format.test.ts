/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isSafePenpotEntryName,
  penpotContainerOf,
  penpotContainerRefusal,
  penpotFilePathOf,
  penpotUuidOf,
} from './penpot-pages-format'

describe('penpotUuidOf', () => {
  test('one seed always gives the same UUID, shaped as a v4 one', () => {
    expect(penpotUuidOf('desk:file')).toBe(penpotUuidOf('desk:file'))
    expect(penpotUuidOf('desk:file')).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/
    )
  })

  test('two seeds give two UUIDs', () => {
    expect(penpotUuidOf('desk:page:a')).not.toBe(penpotUuidOf('desk:page:b'))
  })
})

describe('penpotContainerOf', () => {
  test('a ZIP is the current format', () => {
    expect(penpotContainerOf(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0]))).toBe('zip')
  })

  test("Penpot's older binary format is told apart, and refused naming the way out", () => {
    const container = penpotContainerOf(new Uint8Array([0x01, 0x0b, 0x1a, 0x86, 0]))
    expect(container).toBe('binfile-v1')
    expect(penpotContainerRefusal(container)).toContain('export it again')
  })

  test('anything else is no Penpot file', () => {
    expect(penpotContainerOf(new TextEncoder().encode('{}'))).toBe('unknown')
    expect(penpotContainerOf(new Uint8Array([0x50]))).toBe('unknown')
    expect(penpotContainerRefusal('unknown')).toContain('ZIP archive')
  })
})

describe('isSafePenpotEntryName', () => {
  test('an entry inside the archive is safe', () => {
    expect(isSafePenpotEntryName('manifest.json')).toBe(true)
    expect(isSafePenpotEntryName('files/a/pages/b/c.json')).toBe(true)
  })

  test('a name climbing out of the archive, or absolute, is not', () => {
    for (const name of [
      '../evil.json',
      'files/../../evil.json',
      '/etc/passwd',
      'C:/evil.json',
      'files\\evil.json',
      'files/./a.json',
      'a\u0000.json',
      '',
    ]) {
      expect(isSafePenpotEntryName(name), name).toBe(false)
    }
  })
})

describe('penpotFilePathOf', () => {
  test('the file is named after the app, in its own adapter folder', () => {
    expect(penpotFilePathOf('harbour-desk')).toBe('adapters/penpot/harbour-desk.penpot')
  })
})
