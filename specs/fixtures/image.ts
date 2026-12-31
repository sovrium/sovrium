/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { deflateSync } from 'node:zlib'

/**
 * Image assertion helpers for the transform specs.
 *
 * ## Why these exist
 *
 * Asserting only `status === 200` and `body.length > 0` against a 1x1 PNG holds when
 * the transform pipeline runs AND when it silently returns the original bytes, so a
 * spec written that way cannot fail, not even on a binary that performs no image
 * transform at all.
 *
 * The oracle here reads the RESPONSE BYTES: generate a source image of a known,
 * deliberately non-square size, then assert the returned image's decoded dimensions and
 * container format. A passthrough returns the source dimensions and the source format,
 * so it fails loudly.
 *
 * Everything here is dependency-free and runs under either runtime — no `sharp`, and no
 * `Bun.Image` (which does not exist under Node). PNG dimensions come from the IHDR
 * header and formats from magic bytes, both of which are fixed-offset reads no decoder
 * is needed for.
 */

/** CRC-32 table (IEEE 802.3 polynomial), used for PNG chunk checksums. */
const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xed_b8_83_20 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

/** CRC-32 of a byte range, as PNG chunk trailers require. */
const crc32 = (bytes: Uint8Array): number => {
  let c = 0xff_ff_ff_ff
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xff_ff_ff_ff) >>> 0
}

/** Frame `data` as a PNG chunk: length, 4-char type, payload, CRC. */
const pngChunk = (type: string, data: Uint8Array): Uint8Array => {
  const typeBytes = new TextEncoder().encode(type)
  const typed = new Uint8Array(typeBytes.length + data.length)
  typed.set(typeBytes)
  typed.set(data, typeBytes.length)

  const out = new Uint8Array(8 + data.length + 4)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  out.set(typed, 4)
  view.setUint32(8 + data.length, crc32(typed))
  return out
}

/** The 8-byte PNG signature. */
const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/**
 * Build a real, decodable 8-bit RGB PNG of exactly `width` x `height`.
 *
 * The pixels carry a horizontal/vertical gradient rather than a flat colour so
 * the image has genuine detail to resample and does not compress to a
 * degenerate size — a flat image encodes to nearly the same bytes at every
 * dimension, which would weaken a size-based assertion.
 *
 * Prefer a NON-SQUARE size in specs: a square source makes an aspect-preserving
 * resize indistinguishable from a stretch, so a square fixture silently
 * disarms exactly the assertions these helpers exist to make.
 */
export const makeTestPng = (width: number, height: number): Buffer => {
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  header[8] = 8 // bit depth
  header[9] = 2 // colour type: truecolour (RGB)

  const stride = 1 + width * 3
  const raw = new Uint8Array(height * stride)
  for (let y = 0; y < height; y++) {
    const rowStart = y * stride
    raw[rowStart] = 0 // filter type: none
    for (let x = 0; x < width; x++) {
      const p = rowStart + 1 + x * 3
      raw[p] = Math.round((x * 255) / Math.max(1, width - 1))
      raw[p + 1] = Math.round((y * 255) / Math.max(1, height - 1))
      raw[p + 2] = 128
    }
  }

  return Buffer.concat(
    [
      PNG_SIGNATURE,
      pngChunk('IHDR', header),
      pngChunk('IDAT', new Uint8Array(deflateSync(Buffer.from(raw)))),
      pngChunk('IEND', new Uint8Array(0)),
    ].map((part) => Buffer.from(part))
  )
}

/**
 * A few-hundred-byte PNG whose header DECLARES `width` x `height` pixels.
 *
 * ## Why the pixels are missing
 *
 * The danger of an oversized image is not the bytes on disk but the buffer a
 * decoder allocates from the header: 16000 x 16000 is 256 million pixels, about
 * 1 GiB of RGBA, from a file smaller than this comment. Generating real pixel
 * data at that size would cost the test runner the same gigabyte, so the IDAT
 * carries one compressed scanline and nothing more. A pipeline that reads the
 * header first refuses the file on its declared size; one that decodes first
 * allocates for the declared size and then fails on the missing rows — the two
 * answer differently, which is what a spec on the pixel cap asserts.
 */
export const makeOversizedHeaderPng = (width: number, height: number): Buffer => {
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  header[8] = 8 // bit depth
  header[9] = 2 // colour type: truecolour (RGB)

  const firstScanline = new Uint8Array(1 + width * 3) // filter byte + one black row
  return Buffer.concat(
    [
      PNG_SIGNATURE,
      pngChunk('IHDR', header),
      pngChunk('IDAT', new Uint8Array(deflateSync(Buffer.from(firstScanline)))),
      pngChunk('IEND', new Uint8Array(0)),
    ].map((part) => Buffer.from(part))
  )
}

/**
 * A valid 32x32 baseline JPEG (three components, Huffman tables 0 and 1),
 * encoded once by `Bun.Image` from `makeTestPng(32, 32)`. Only
 * {@link UNDECODABLE_JPEG} reads it; it is kept as bytes rather than
 * re-encoded at import so the fixture is synchronous and engine-independent.
 */
const VALID_32PX_JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAgACADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDwq003p8tbVppvT5a2bTTenFbVppvTivpq+O8zHKcy21Ma003p8tbVppvT5a2rTTenFbVppvTivGr47zP0vKcy21MS003pxW1aab04rZtNN6fLW3aab0+WvGr47zP51yrMttTFtNN6cVt2mm9OK2bTTeny1tWmm9Plrxq+O8z9LyrMttT/2Q==',
  'base64'
)

/**
 * A JPEG whose headers parse but whose scan cannot be decoded.
 *
 * ## Construction
 *
 * {@link VALID_32PX_JPEG} with ONE defect: its start-of-scan (`SOS`) segment
 * points every component at DC/AC Huffman table 3, which the file never
 * defines. Everything a cheap inspection reads is intact — the `SOI` magic
 * number, the `SOF0` frame header (32x32, three components), the quantisation
 * and Huffman table segments, the `EOI` terminator — so `Bun.Image`'s
 * `metadata()` answers `32x32 jpeg`. The decoder only meets the defect when
 * it starts the scan, and libjpeg-turbo treats an undefined Huffman table as a
 * FATAL error (`JERR_NO_HUFF_TABLE`), not a warning it can recover from: every
 * encode then fails with `ERR_IMAGE_DECODE_FAILED`.
 *
 * ## Why the defect is structural, not damage
 *
 * The decoder tolerates what libjpeg-turbo reports as a warning — stray bytes, a
 * missing `EOI`, a truncated scan. Damage of that kind is RECOVERED, so it does not
 * make an undecodable input. A scan referencing a table that does not exist leaves the
 * decoder nothing to recover WITH: libjpeg-turbo raises it through `ERREXIT`, never
 * `WARNMS`, whether the output is JPEG, PNG or WebP.
 *
 * ## What it is for
 *
 * An extension, a MIME type, a magic number and a parseable header all say "image", so
 * nothing short of attempting the decode tells this file apart from a transformable
 * one. That makes it the sharpest available test of one rule: a transform that cannot
 * be performed must be REPORTED, never answered with the original bytes and a plausible
 * `Content-Type`.
 *
 * If a future decoder ever starts accepting it, the spec asserting a 400 fails.
 * That is the intended signal, not a flake — re-measure, and replace the
 * defect with one the new decoder still refuses.
 */
export const UNDECODABLE_JPEG: Buffer = (() => {
  const bytes = Buffer.from(VALID_32PX_JPEG)
  const sos = bytes.indexOf(Buffer.from([0xff, 0xda]))
  // SOS layout: FF DA, length (2 bytes), component count, then per component
  // its id and one byte packing the DC (high nibble) and AC (low nibble)
  // Huffman table selectors.
  const componentCount = bytes[sos + 4] ?? 0
  for (let index = 0; index < componentCount; index++) {
    bytes[sos + 6 + index * 2] = 0x33
  }
  return bytes
})()

/** Pixel dimensions of an image. */
export interface ImageDimensions {
  readonly width: number
  readonly height: number
}

/**
 * Read a PNG's pixel dimensions straight out of its IHDR chunk.
 *
 * The IHDR is always the first chunk, so width and height sit at fixed offsets
 * 16 and 20 — no decoding, no dependency. Throws when the bytes are not a PNG,
 * which is itself a useful failure: a spec expecting PNG output that receives
 * something else should fail here rather than silently compare undefineds.
 */
export const readPngDimensions = (bytes: Uint8Array): ImageDimensions => {
  if (bytes.length < 24 || !PNG_SIGNATURE.every((b, i) => bytes[i] === b)) {
    throw new Error(
      `Expected PNG bytes, received ${detectImageFormat(bytes)} (${bytes.length} bytes)`
    )
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

/** Container formats the transform pipeline can emit, plus a catch-all. */
export type DetectedImageFormat = 'png' | 'jpeg' | 'webp' | 'avif' | 'gif' | 'unknown'

/** ASCII decode of a byte slice, for the magic-byte comparisons below. */
const ascii = (bytes: Uint8Array, start: number, end: number): string =>
  String.fromCharCode(...bytes.slice(start, end))

/**
 * Identify an image container from its magic bytes.
 *
 * This is the assertion that catches a passthrough on a format conversion: a
 * request for WebP that silently returns the stored bytes still answers `200`
 * with a plausible `Content-Type`, but the BYTES are still a PNG.
 */
export const detectImageFormat = (bytes: Uint8Array): DetectedImageFormat => {
  if (bytes.length >= 8 && PNG_SIGNATURE.every((b, i) => bytes[i] === b)) return 'png'
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return 'jpeg'
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') {
    return 'webp'
  }
  // ISOBMFF: a 4-byte box length, then 'ftyp', then the brand.
  if (bytes.length >= 12 && ascii(bytes, 4, 8) === 'ftyp' && ascii(bytes, 8, 12) === 'avif') {
    return 'avif'
  }
  if (bytes.length >= 6 && ascii(bytes, 0, 3) === 'GIF') return 'gif'
  return 'unknown'
}
