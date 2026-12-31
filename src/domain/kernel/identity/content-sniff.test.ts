/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isScriptableMarkupType, sniffContentType } from './content-sniff'

const bytes = (...values: readonly number[]): Uint8Array => Uint8Array.from(values)
const text = (value: string): Uint8Array => new TextEncoder().encode(value)

describe('sniffContentType', () => {
  test('recognises the four raster image magic numbers', () => {
    expect(sniffContentType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe(
      'image/png'
    )
    expect(sniffContentType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg')
    expect(sniffContentType(text('GIF89a...'))).toBe('image/gif')
    expect(sniffContentType(text('RIFF\u0000\u0000\u0000\u0000WEBPVP8 '))).toBe('image/webp')
  })

  test('a RIFF container that is not WebP has no opinion', () => {
    expect(sniffContentType(text('RIFF\u0000\u0000\u0000\u0000WAVEfmt '))).toBeUndefined()
  })

  test('markup is HTML unless an svg element appears', () => {
    expect(sniffContentType(text('<!DOCTYPE html><html></html>'))).toBe('text/html')
    expect(sniffContentType(text('<?xml version="1.0"?><svg xmlns="x"></svg>'))).toBe(
      'image/svg+xml'
    )
    expect(sniffContentType(text('<SVG>'))).toBe('image/svg+xml')
  })

  test('a BOM and leading whitespace do not hide markup', () => {
    expect(sniffContentType(bytes(0xef, 0xbb, 0xbf, 0x20, 0x0a, 0x3c, 0x62))).toBe('text/html')
    expect(sniffContentType(text('\n\t  <script>alert(1)</script>'))).toBe('text/html')
  })

  test('anything else has no opinion', () => {
    expect(sniffContentType(text('%PDF-1.7 passport'))).toBeUndefined()
    expect(sniffContentType(text('name,email\n'))).toBeUndefined()
    expect(sniffContentType(new Uint8Array())).toBeUndefined()
    expect(sniffContentType(text('   '))).toBeUndefined()
  })
})

describe('isScriptableMarkupType', () => {
  test('names HTML and SVG only', () => {
    expect(isScriptableMarkupType('text/html')).toBe(true)
    expect(isScriptableMarkupType('image/svg+xml')).toBe(true)
    expect(isScriptableMarkupType('image/png')).toBe(false)
    expect(isScriptableMarkupType('text/plain')).toBe(false)
  })
})
