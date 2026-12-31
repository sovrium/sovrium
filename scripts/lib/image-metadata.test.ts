/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { imageMetadata } from './image-metadata'

const latin1 = (text: string): readonly number[] => [...Buffer.from(text, 'latin1')]
const bytes = (...parts: readonly (string | readonly number[])[]): Uint8Array =>
  Uint8Array.from(parts.flatMap((part) => (typeof part === 'string' ? latin1(part) : [...part])))

const u32 = (value: number): readonly number[] => [
  (value >>> 24) & 255,
  (value >>> 16) & 255,
  (value >>> 8) & 255,
  value & 255,
]
const pngChunk = (type: string, data: string): Uint8Array =>
  bytes(u32(data.length), type, data, [0, 0, 0, 0])
const png = (...chunks: readonly Uint8Array[]): Uint8Array =>
  bytes('\u0089PNG\r\n\u001a\n', ...chunks.map((chunk) => [...chunk]))
const box = (type: string, body: string): readonly number[] => [
  ...u32(body.length + 8),
  ...latin1(type + body),
]
const riffChunk = (type: string, data: string): readonly number[] => [
  ...latin1(type),
  ...[...u32(data.length)].reverse(),
  ...latin1(data),
  ...(data.length % 2 ? [0] : []),
]

const blocks = (image: Uint8Array): readonly string[] | 'unknown' => {
  const result = imageMetadata(image)
  return result.kind === 'read' ? result.blocks : 'unknown'
}

describe('imageMetadata', () => {
  test('reads EXIF, XMP and IPTC segments of a JPEG, past other segments', () => {
    const xmp = 'http://ns.adobe.com/xap/1.0/\0<x/>'
    const image = bytes(
      [0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1],
      [0xff, 0xe1, 0, 8],
      'Exif\0\0',
      [0xff, 0xe1, 0, xmp.length + 2],
      xmp,
      [0xff, 0xed, 0, 4, 1, 1, 0xff, 0xda]
    )
    expect(blocks(image)).toEqual(['EXIF', 'XMP', 'IPTC'])
  })

  test('ignores a JPEG colour profile, and marker letters in the pixels', () => {
    const image = bytes([0xff, 0xd8, 0xff, 0xe2, 0, 6], 'ICC_', [0xff, 0xda, 0, 2], 'Exif')
    expect(blocks(image)).toEqual([])
  })

  test('reads eXIf and text chunks of a PNG, never the letters inside another chunk', () => {
    expect(blocks(png(pngChunk('IDAT', 'a tEXt b eXIf'), pngChunk('IEND', '')))).toEqual([])
    expect(
      blocks(png(pngChunk('eXIf', 'x'), pngChunk('iTXt', 'y'), pngChunk('tEXt', 'z')))
    ).toEqual(['EXIF', 'text'])
  })

  test('reads the item list of an AVIF', () => {
    const ftyp = box('ftyp', 'avif')
    const exifItem = 'infe\u0002\0\0\0\0\u0002\0\0Exif'
    expect(blocks(bytes(ftyp, box('meta', exifItem)))).toEqual(['EXIF'])
    expect(blocks(bytes(ftyp, box('meta', 'application/rdf+xml')))).toEqual(['XMP'])
    expect(blocks(bytes(ftyp, box('meta', 'plain'), box('mdat', exifItem)))).toEqual([])
  })

  test('reads the chunks of a WebP, odd lengths padded', () => {
    const image = bytes('RIFF', u32(0), 'WEBP', riffChunk('VP8 ', 'abc'), riffChunk('EXIF', 'x'))
    expect(blocks(image)).toEqual(['EXIF'])
  })

  test('says so when the bytes are no known container', () => {
    expect(blocks(bytes('<svg/>'))).toBe('unknown')
    expect(blocks(new Uint8Array())).toBe('unknown')
  })

  test('terminates on a truncated or zero-length structure', () => {
    expect(blocks(bytes([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toEqual([])
    expect(blocks(bytes(u32(0), 'ftyp'))).toEqual([])
  })
})
