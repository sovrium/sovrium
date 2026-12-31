/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { pictureDimensions } from './picture-dimensions'

/** A PNG header: signature, then an IHDR chunk of `width` × `height`. */
const pngHeader = (width: number, height: number): Uint8Array => {
  const bytes = new Uint8Array(33)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13], 0)
  bytes.set([0x49, 0x48, 0x44, 0x52], 12)
  new DataView(bytes.buffer).setUint32(16, width)
  new DataView(bytes.buffer).setUint32(20, height)
  return bytes
}

/** A JPEG: SOI, an APP0 segment, then a baseline SOF0 of `width` × `height`. */
const jpegHeader = (width: number, height: number): Uint8Array =>
  new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xe0,
    0x00,
    0x04,
    0x00,
    0x00,
    0xff,
    0xc0,
    0x00,
    0x11,
    0x08,
    height >> 8,
    height & 0xff,
    width >> 8,
    width & 0xff,
    0x03,
  ])

describe('pictureDimensions', () => {
  test('reads a PNG header', () => {
    expect(pictureDimensions(pngHeader(300, 100))).toEqual({ width: 300, height: 100 })
  })

  test('reads a JPEG start-of-frame past other segments', () => {
    expect(pictureDimensions(jpegHeader(1600, 900))).toEqual({ width: 1600, height: 900 })
  })

  test('reads a GIF logical screen', () => {
    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x40, 0x01, 0xc8, 0x00])
    expect(pictureDimensions(gif)).toEqual({ width: 320, height: 200 })
  })

  test('says nothing of a file that is not a picture', () => {
    expect(pictureDimensions(new TextEncoder().encode('<svg></svg>'))).toBeUndefined()
  })
})
