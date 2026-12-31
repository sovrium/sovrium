/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which descriptive metadata a raster image carries, read from its container.
 *
 * A camera, a phone or a screenshot tool writes who, where and with what into
 * the file: EXIF (device, software, GPS), XMP and IPTC (author, title). This
 * walks the container's own structure (JPEG segments, PNG chunks, the AVIF/HEIF
 * `meta` box, RIFF chunks) instead of searching the whole file for a marker,
 * because compressed pixels contain any four bytes sooner or later: one tracked
 * PNG holds the letters `GPS` in its pixel data.
 *
 * No external tool is needed, so there is no "could not run" outcome. A file
 * that is not one of the known containers is reported as such, never as clean.
 *
 * Not metadata here: an ICC colour profile, which describes a colour space.
 */

export type ImageMetadata =
  | { readonly kind: 'read'; readonly blocks: readonly string[] }
  /** The bytes are no container this module knows. */
  | { readonly kind: 'unknown-container' }

const ascii = (bytes: Uint8Array, start: number, length: number): string =>
  String.fromCharCode(...bytes.subarray(start, start + length))

const uint32 = (bytes: Uint8Array, at: number): number =>
  ((bytes[at] ?? 0) * 0x1_00_00_00 +
    (((bytes[at + 1] ?? 0) << 16) | ((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0))) >>>
  0

const uint32LittleEndian = (bytes: Uint8Array, at: number): number =>
  uint32(Uint8Array.from([3, 2, 1, 0].map((offset) => bytes[at + offset] ?? 0)), 0)

const XMP_NAMESPACE = 'http://ns.adobe.com/xap/'

/** APP1 holds EXIF or XMP; APP13 holds the Photoshop/IPTC record. */
const jpegBlocks = (bytes: Uint8Array): readonly string[] => {
  const found: string[] = []
  let at = 2
  while (at + 4 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1] ?? 0
    // Start of scan or end of image: only pixels follow.
    if (marker === 0xda || marker === 0xd9) break
    const length = ((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0)
    if (marker === 0xe1 && ascii(bytes, at + 4, 4) === 'Exif') found.push('EXIF')
    if (marker === 0xe1 && ascii(bytes, at + 4, XMP_NAMESPACE.length) === XMP_NAMESPACE)
      found.push('XMP')
    if (marker === 0xed) found.push('IPTC')
    at += 2 + Math.max(length, 2)
  }
  return found
}

const PNG_METADATA: Readonly<Record<string, string>> = {
  eXIf: 'EXIF',
  // Every textual chunk: author, software, comment, and XMP under its own keyword.
  iTXt: 'text',
  tEXt: 'text',
  zTXt: 'text',
}

const pngBlocks = (bytes: Uint8Array): readonly string[] => {
  const found: string[] = []
  let at = 8
  while (at + 8 <= bytes.length) {
    const block = PNG_METADATA[ascii(bytes, at + 4, 4)]
    if (block !== undefined) found.push(block)
    at += 12 + uint32(bytes, at)
  }
  return found
}

/** RIFF (WebP): chunks named `EXIF` and `XMP `, padded to an even length. */
const webpBlocks = (bytes: Uint8Array): readonly string[] => {
  const found: string[] = []
  let at = 12
  while (at + 8 <= bytes.length) {
    const name = ascii(bytes, at, 4)
    if (name === 'EXIF' || name === 'XMP ') found.push(name.trim())
    const length = uint32LittleEndian(bytes, at + 4)
    at += 8 + length + (length % 2)
  }
  return found
}

/** ISO base media (AVIF, HEIC): the item list of the top-level `meta` box names each item's type. */
const isoBlocks = (bytes: Uint8Array): readonly string[] => {
  let at = 0
  while (at + 8 <= bytes.length) {
    const size = uint32(bytes, at)
    if (ascii(bytes, at + 4, 4) === 'meta') {
      const meta = Buffer.from(bytes.subarray(at, at + size)).toString('latin1')
      return [
        ...(/infe[\s\S]{8}Exif/.test(meta) ? ['EXIF'] : []),
        ...(meta.includes('application/rdf+xml') ? ['XMP'] : []),
      ]
    }
    // 0 means "to the end of the file"; 1 a 64-bit size, which no image header needs.
    if (size < 8) return []
    at += size
  }
  return []
}

const PNG_SIGNATURE = '\u0089PNG'

/** The metadata blocks of one raster image. Pure. */
export const imageMetadata = (bytes: Uint8Array): ImageMetadata => {
  const read = (blocks: readonly string[]): ImageMetadata => ({
    kind: 'read',
    blocks: [...new Set(blocks)],
  })
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return read(jpegBlocks(bytes))
  if (ascii(bytes, 0, 4) === PNG_SIGNATURE) return read(pngBlocks(bytes))
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return read(webpBlocks(bytes))
  if (ascii(bytes, 4, 4) === 'ftyp') return read(isoBlocks(bytes))
  return { kind: 'unknown-container' }
}
