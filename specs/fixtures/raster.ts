/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { deflateSync, inflateSync } from 'node:zlib'

/**
 * Pixel-level oracles for the image specs: decode a PNG the engine wrote and
 * read its pixels, and build solid-colour PNGs whose colour a spec can look
 * for afterwards.
 *
 * It uses no `Bun.Image`, the very decoder under test: it is a small PNG decoder over
 * `node:zlib` — 8-bit greyscale, RGB and RGBA, the five scanline filters, no
 * interlacing. It is enough for what the renderer and resvg emit; anything else throws
 * loudly rather than reading garbage.
 */

/** One decoded image: its size and a pixel reader returning `[r, g, b, a]`. */
export interface DecodedImage {
  readonly width: number
  readonly height: number
  readonly pixel: (x: number, y: number) => readonly [number, number, number, number]
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const paeth = (a: number, b: number, c: number): number => {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  return pb <= pc ? b : c
}

/** Decode a PNG into its pixels. */
export const decodePng = (bytes: Uint8Array): DecodedImage => {
  const buffer = Buffer.from(bytes)
  if (!buffer.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG')
  let at = 8
  let width = 0
  let height = 0
  let colourType = 0
  const idat: Buffer[] = []
  while (at < buffer.length) {
    const length = buffer.readUInt32BE(at)
    const type = buffer.toString('ascii', at + 4, at + 8)
    const data = buffer.subarray(at + 8, at + 8 + length)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      if (data[8] !== 8) throw new Error(`unsupported PNG bit depth ${data[8]}`)
      colourType = data[9] ?? 0
      if (data[12] !== 0) throw new Error('interlaced PNGs are not supported')
    } else if (type === 'IDAT') {
      idat.push(data)
    }
    at += 12 + length
  }
  const channels = ({ 0: 1, 2: 3, 4: 2, 6: 4 } as Record<number, number>)[colourType]
  if (channels === undefined) throw new Error(`unsupported PNG colour type ${colourType}`)
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * channels
  const pixels = new Uint8Array(height * stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)] ?? 0
    for (let i = 0; i < stride; i++) {
      const value = raw[y * (stride + 1) + 1 + i] ?? 0
      const left = i >= channels ? (pixels[y * stride + i - channels] ?? 0) : 0
      const up = y > 0 ? (pixels[(y - 1) * stride + i] ?? 0) : 0
      const upLeft = y > 0 && i >= channels ? (pixels[(y - 1) * stride + i - channels] ?? 0) : 0
      const predicted = [0, left, up, (left + up) >> 1, paeth(left, up, upLeft)][filter] ?? 0
      pixels[y * stride + i] = (value + predicted) & 0xff
    }
  }
  return {
    width,
    height,
    pixel: (x, y) => {
      const p = y * stride + x * channels
      const c = (i: number): number => pixels[p + i] ?? 0
      if (channels === 1) return [c(0), c(0), c(0), 255]
      if (channels === 2) return [c(0), c(0), c(0), c(1)]
      if (channels === 3) return [c(0), c(1), c(2), 255]
      return [c(0), c(1), c(2), c(3)]
    },
  }
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xed_b8_83_20 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

const chunk = (type: string, data: Buffer): Buffer => {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  let crc = 0xff_ff_ff_ff
  for (const byte of body) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8)
  const crcBytes = Buffer.alloc(4)
  crcBytes.writeUInt32BE((crc ^ 0xff_ff_ff_ff) >>> 0)
  return Buffer.concat([length, body, crcBytes])
}

/** A PNG of one flat colour, so a spec can find that colour in a render afterwards. */
export const makeSolidPng = (
  width: number,
  height: number,
  rgb: readonly [number, number, number]
): Buffer => {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 2
  const row = Buffer.alloc(1 + width * 3)
  for (let x = 0; x < width; x++) row.set(rgb, 1 + x * 3)
  const raw = Buffer.concat(Array.from({ length: height }, () => row))
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** Whether a pixel is within `tolerance` of a colour on every channel. */
export const isColour = (
  pixel: readonly [number, number, number, number],
  rgb: readonly [number, number, number],
  tolerance = 12
): boolean => rgb.every((value, i) => Math.abs((pixel[i] ?? 0) - value) <= tolerance)

/** How many pixels of a rectangle are within `tolerance` of a colour. */
export const countColour = (
  image: DecodedImage,
  rgb: readonly [number, number, number],
  area: {
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
  } = {
    x: 0,
    y: 0,
    width: image.width,
    height: image.height,
  }
): number => {
  let count = 0
  for (let y = area.y; y < area.y + area.height; y++) {
    for (let x = area.x; x < area.x + area.width; x++) {
      if (isColour(image.pixel(x, y), rgb)) count++
    }
  }
  return count
}

/** How many pixels differ between two images of the same size. */
export const differingPixels = (a: DecodedImage, b: DecodedImage): number => {
  if (a.width !== b.width || a.height !== b.height) return Number.POSITIVE_INFINITY
  let count = 0
  for (let y = 0; y < a.height; y++) {
    for (let x = 0; x < a.width; x++) {
      const pa = a.pixel(x, y)
      const pb = b.pixel(x, y)
      if (pa.some((v, i) => Math.abs(v - (pb[i] ?? 0)) > 8)) count++
    }
  }
  return count
}

/**
 * Whether a square area holds a QR code: the three 7 × 7 finder patterns —
 * a dark ring, a light ring and a dark 3 × 3 centre — at its top-left,
 * top-right and bottom-left corners, and none at the bottom-right.
 *
 * `area` is the code's own square without its quiet zone; `modules` is how many
 * modules wide the code is (21 for a version-1 code). The check samples the
 * centre of each module, so it reads any module size.
 */
export const hasQrFinderPatterns = (
  image: DecodedImage,
  area: { readonly x: number; readonly y: number; readonly size: number },
  modules: number
): boolean => {
  const moduleSize = area.size / modules
  const dark = (mx: number, my: number): boolean => {
    const [r, g, b] = image.pixel(
      Math.floor(area.x + (mx + 0.5) * moduleSize),
      Math.floor(area.y + (my + 0.5) * moduleSize)
    )
    return (r + g + b) / 3 < 128
  }
  const finderAt = (ox: number, oy: number): boolean => {
    for (let y = 0; y < 7; y++) {
      for (let x = 0; x < 7; x++) {
        const ring = Math.max(Math.abs(x - 3), Math.abs(y - 3))
        const expected = ring !== 2
        if (dark(ox + x, oy + y) !== expected) return false
      }
    }
    return true
  }
  const last = modules - 7
  return finderAt(0, 0) && finderAt(last, 0) && finderAt(0, last) && !finderAt(last, last)
}

/** A JPEG's pixel size, read from its first start-of-frame marker. */
export const readJpegDimensions = (
  bytes: Uint8Array
): { readonly width: number; readonly height: number } => {
  const buffer = Buffer.from(bytes)
  if (buffer[0] !== 0xff || buffer[1] !== 0xd8) throw new Error('not a JPEG')
  let at = 2
  while (at < buffer.length) {
    if (buffer[at] !== 0xff) throw new Error('corrupt JPEG marker stream')
    const marker = buffer[at + 1] ?? 0
    const length = buffer.readUInt16BE(at + 2)
    const isStartOfFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)
    if (isStartOfFrame) {
      return { height: buffer.readUInt16BE(at + 5), width: buffer.readUInt16BE(at + 7) }
    }
    at += 2 + length
  }
  throw new Error('JPEG has no start-of-frame marker')
}
