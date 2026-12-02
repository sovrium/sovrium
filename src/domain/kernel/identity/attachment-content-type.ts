/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sniffImage } from './content-sniff'
import { decodedText, markupType, utf16Encoding } from './markup-root'
import { canonicalMimeType, inferMimeFromKey } from './mime-types'

/**
 * What an uploaded file IS, read from its bytes — never from its name or the
 * type the uploader declared, both of which the uploader controls.
 *
 * The content decides the family:
 *
 *  - markup by its root element ({@link markupType}): HTML, SVG, or XML;
 *  - raster images by their magic number ({@link sniffImage});
 *  - PDF, by its `%PDF-` header within the first 1024 bytes, as readers take it;
 *  - an Office document (`.docx`, `.xlsx`, `.pptx`), by the ZIP local-file
 *    signature AND the main part its central directory names; an
 *    OpenDocument file or an EPUB by its own `mimetype`
 *    entry; any other ZIP is `application/zip`;
 *  - text, when its prefix is UTF-16 with a byte-order mark, or holds no NUL
 *    and no control character other than tab, line feed, form feed and
 *    carriage return, whatever the 8-bit encoding ({@link isReadableText});
 *  - binary media, archives and fonts by their signature: BMP, TIFF, ICO,
 *    AVIF and HEIC images; MP4, QuickTime, WebM, AVI video; MP3, M4A, WAV,
 *    FLAC, Ogg audio; gzip, 7z, RAR, tar archives; WOFF, WOFF2, TrueType and
 *    OpenType fonts; a legacy Office compound file; and the Windows, ELF and
 *    Mach-O executables.
 *
 * The declared type (or the extension) only picks WITHIN a family the content
 * already proves: among the text types (`text/csv`, `text/markdown`,
 * `application/json`, plain text…), because the bytes of a CSV and of a plain
 * note are indistinguishable; among the legacy Office types a compound file
 * may hold; and among WebM and Matroska. A declared type can never turn
 * content into another family.
 *
 * The judge reads a bounded part of the file ({@link JUDGE_PREFIX_BYTES}),
 * never the whole body.
 *
 * Anything else answers `undefined`: the content is not a type this judge
 * recognises. What an upload road makes of that, and of the file's own claims,
 * is `upload-claims.ts`.
 */

/** The media type of a Word document (Office Open XML). */
export const DOCX_MEDIA_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

/** The text types a declared type or an extension may pick among. */
const TEXT_MEDIA_TYPES: ReadonlySet<string> = new Set([
  'text/plain',
  'text/csv',
  'text/markdown',
  'text/tab-separated-values',
  'text/calendar',
  'text/vcard',
  'application/json',
  'application/rtf',
])

const PDF_SIGNATURE = [0x25, 0x50, 0x44, 0x46, 0x2d] as const // "%PDF-"
/** How far into a file a reader looks for the `%PDF-` header. */
const PDF_HEADER_WINDOW = 1024
const ZIP_SIGNATURE = [0x50, 0x4b, 0x03, 0x04] as const // "PK\x03\x04"
const DOCX_MAIN_PART = 'word/document.xml'

const startsWith = (bytes: Uint8Array, signature: readonly number[]): boolean =>
  bytes.length >= signature.length && signature.every((byte, index) => bytes[index] === byte)

/**
 * How much of a file the judge reads: 64 KiB from its start. Every signature
 * sits in its first bytes, a ZIP's part names are read from its directory at
 * its end, and the markup root comes after the preamble. A real SVG's preamble
 * (the XML prolog, the editor's comments, a doctype with an entity subset, as
 * Illustrator writes it) runs to a few kilobytes, so 64 KiB holds it many times
 * over; a longer preamble is not judged markup at all, and the file's claims
 * decide, never "HTML".
 */
export const JUDGE_PREFIX_BYTES = 64 * 1024

/** True for a byte no text file carries: NUL and the C0 controls bar \t \n \f \r, and DEL. */
const isBinaryByte = (byte: number): boolean =>
  (byte < 0x20 && byte !== 0x09 && byte !== 0x0a && byte !== 0x0c && byte !== 0x0d) || byte === 0x7f

/** A UTF-16 byte-order mark, either way round. */
/** True for a decoded character no text carries: the same controls as {@link isBinaryByte}. */
const isControlCharacter = (character: string): boolean =>
  isBinaryByte(character.codePointAt(0) ?? 0)

/**
 * Whether the bytes are text in any common encoding, read over the judge's
 * prefix: no NUL and no control character other than tab, line feed, form
 * feed and carriage return, in the bytes, or, behind a UTF-16 byte-order mark,
 * in the characters they decode to
 * (UTF-8, Latin-1 and Windows-1252 alike, so a CSV Excel exports in French is
 * text). An empty file is not text: it carries nothing to judge.
 */
export const isReadableText = (bytes: Uint8Array): boolean => {
  const prefix = bytes.subarray(0, JUDGE_PREFIX_BYTES)
  if (prefix.length === 0) return false
  if (utf16Encoding(prefix) === undefined) return !prefix.some(isBinaryByte)
  const text = decodedText(prefix)
  return text.length > 0 && ![...text].some(isControlCharacter)
}

/** The main part each Office Open XML document names in its archive, and its type. */
const OFFICE_MAIN_PARTS: readonly (readonly [string, string])[] = [
  [DOCX_MAIN_PART, DOCX_MEDIA_TYPE],
  ['xl/workbook.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  [
    'ppt/presentation.xml',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ],
]

/** A packaged document's own `mimetype` entry (OpenDocument, EPUB): stored first and uncompressed. */
const PACKAGE_MIMETYPE = /^mimetype(application\/(?:vnd\.oasis\.opendocument\.[a-z.-]+|epub\+zip))/

/** The ZIP end-of-central-directory record, and how far from the end it may sit (its comment is at most 64 KiB). */
const ZIP_DIRECTORY_END = 'PK\x05\x06'
const ZIP_DIRECTORY_END_SPAN = 22 + 0xff_ff
/** The most of a ZIP's central directory the judge reads for its part names. */
const ZIP_DIRECTORY_READ_BYTES = 1024 * 1024

const latin1 = (bytes: Uint8Array): string => new TextDecoder('latin1').decode(bytes)

const uint32At = (bytes: Uint8Array, offset: number): number =>
  ((bytes[offset] ?? 0) |
    ((bytes[offset + 1] ?? 0) << 8) |
    ((bytes[offset + 2] ?? 0) << 16) |
    ((bytes[offset + 3] ?? 0) << 24)) >>>
  0

/**
 * A file too large to hold whole, as the judge reads it: its first bytes, its
 * last bytes, and its length. Every rule reads within the first
 * {@link JUDGE_PREFIX_BYTES}, except a ZIP's part names, read from the
 * directory at its end: the last {@link SAMPLE_TAIL_BYTES} hold that directory
 * when it is as large as the judge reads one. A stream is judged this way
 * without being held in memory.
 */
export interface ByteSample {
  readonly head: Uint8Array
  readonly tail: Uint8Array
  readonly length: number
}

/** How much of a file's end a {@link ByteSample} keeps: a ZIP's end record and the directory before it. */
export const SAMPLE_TAIL_BYTES = ZIP_DIRECTORY_END_SPAN + ZIP_DIRECTORY_READ_BYTES

/** The bytes the judge reads: the head, the tail and where it starts, and the file's length. */
interface JudgedBytes {
  readonly head: Uint8Array
  readonly tail: Uint8Array
  readonly tailStart: number
  readonly length: number
}

/** A whole file is its own head and tail; a sample keeps its two ends. */
const judgedBytesOf = (bytes: Uint8Array | ByteSample): JudgedBytes =>
  bytes instanceof Uint8Array
    ? { head: bytes, tail: bytes, tailStart: 0, length: bytes.length }
    : {
        head: bytes.head,
        tail: bytes.tail,
        tailStart: bytes.length - bytes.tail.length,
        length: bytes.length,
      }

/** The first bytes of a whole file or a sample: what every rule but a ZIP's reads. */
export const headOf = (bytes: Uint8Array | ByteSample): Uint8Array =>
  bytes instanceof Uint8Array ? bytes : bytes.head

/** The file's bytes from `start` to `end`, as far as the judge holds them: the tail's, else the head's. */
const rangeOf = (file: JudgedBytes, start: number, end: number): Uint8Array =>
  start >= file.tailStart
    ? file.tail.subarray(start - file.tailStart, end - file.tailStart)
    : file.head.subarray(start, end)

/**
 * The part names a ZIP lists, read from its central directory (found from the
 * end-of-directory record), never by decoding its body; a ZIP with no
 * directory to be found (truncated) is read by the local headers in the
 * judge's prefix.
 */
const zipPartNames = (file: JudgedBytes): string => {
  const tailStart = Math.max(0, file.length - ZIP_DIRECTORY_END_SPAN)
  const end = latin1(rangeOf(file, tailStart, file.length)).lastIndexOf(ZIP_DIRECTORY_END)
  if (end === -1) return latin1(file.head.subarray(0, JUDGE_PREFIX_BYTES))
  const record = rangeOf(file, tailStart + end, tailStart + end + 22)
  const size = Math.min(uint32At(record, 12), ZIP_DIRECTORY_READ_BYTES)
  const offset = uint32At(record, 16)
  return latin1(rangeOf(file, offset, offset + size))
}

/** What a ZIP archive is: an office document by the part it names, a package by its `mimetype` entry, else a ZIP. */
const zipType = (file: JudgedBytes): string => {
  const names = zipPartNames(file)
  const office = OFFICE_MAIN_PARTS.find(([part]) => names.includes(part))
  if (office !== undefined) return office[1]
  const packaged = PACKAGE_MIMETYPE.exec(latin1(file.head.subarray(30, 120)))
  return packaged?.[1] ?? 'application/zip'
}

/** The text type the declaration or, failing it, the file name points to; plain text otherwise. */
const declaredTextType = (declared: DeclaredFile): string => {
  const reported = canonicalMimeType(declared.mimeType)
  if (TEXT_MEDIA_TYPES.has(reported)) return reported
  const byName = inferMimeFromKey(declared.name)
  return TEXT_MEDIA_TYPES.has(byName) ? byName : 'text/plain'
}

/** The legacy Office types one compound-file container may hold, which its first bytes do not tell apart. */
const COMPOUND_FILE_TYPES: ReadonlySet<string> = new Set([
  'application/msword',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
  'application/vnd.ms-outlook',
])

/** `bytes` at `offset` spell `text` (ASCII). */
const spells = (bytes: Uint8Array, offset: number, text: string): boolean =>
  bytes.length >= offset + text.length &&
  [...text].every((char, index) => bytes[offset + index] === char.charCodeAt(0))

/** The ISO media family (`ftyp` box) brands, and the type each names. */
const FTYP_BRANDS: Readonly<Record<string, string>> = {
  avif: 'image/avif',
  avis: 'image/avif',
  heic: 'image/heic',
  heix: 'image/heic',
  mif1: 'image/heif',
  'M4A ': 'audio/mp4',
  'qt  ': 'video/quicktime',
}

/** An ISO media file's type, by the brand its `ftyp` box names: an MP4 video unless a brand says otherwise. */
const isoMediaType = (bytes: Uint8Array): string | undefined => {
  if (!spells(bytes, 4, 'ftyp')) return undefined
  const brand = String.fromCharCode(...bytes.subarray(8, 12))
  return FTYP_BRANDS[brand] ?? 'video/mp4'
}

/** Binary signatures read at the start of the file, each with the type it names. */
const BINARY_SIGNATURES: readonly (readonly [readonly number[], string])[] = [
  [[0x42, 0x4d], 'image/bmp'],
  [[0x49, 0x49, 0x2a, 0x00], 'image/tiff'],
  [[0x4d, 0x4d, 0x00, 0x2a], 'image/tiff'],
  [[0x00, 0x00, 0x01, 0x00], 'image/x-icon'],
  [[0x49, 0x44, 0x33], 'audio/mpeg'],
  [[0xff, 0xfb], 'audio/mpeg'],
  [[0xff, 0xf3], 'audio/mpeg'],
  [[0xff, 0xf2], 'audio/mpeg'],
  [[0x66, 0x4c, 0x61, 0x43], 'audio/flac'],
  [[0x4f, 0x67, 0x67, 0x53], 'audio/ogg'],
  [[0x1f, 0x8b], 'application/gzip'],
  [[0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c], 'application/x-7z-compressed'],
  [[0x52, 0x61, 0x72, 0x21, 0x1a, 0x07], 'application/vnd.rar'],
  [[0x77, 0x4f, 0x46, 0x46], 'font/woff'],
  [[0x77, 0x4f, 0x46, 0x32], 'font/woff2'],
  [[0x00, 0x01, 0x00, 0x00], 'font/ttf'],
  [[0x4f, 0x54, 0x54, 0x4f], 'font/otf'],
  [[0x7f, 0x45, 0x4c, 0x46], 'application/x-executable'],
  [[0xfe, 0xed, 0xfa, 0xce], 'application/x-mach-binary'],
  [[0xfe, 0xed, 0xfa, 0xcf], 'application/x-mach-binary'],
  [[0xce, 0xfa, 0xed, 0xfe], 'application/x-mach-binary'],
  [[0xcf, 0xfa, 0xed, 0xfe], 'application/x-mach-binary'],
  [[0x4d, 0x5a], 'application/x-msdownload'],
]

/** The types a container signature leaves to the declaration, among those it may hold. */
const claimAmong = (
  declared: DeclaredFile,
  among: ReadonlySet<string>,
  fallback: string
): string => {
  const reported = canonicalMimeType(declared.mimeType)
  if (among.has(reported)) return reported
  const byName = inferMimeFromKey(declared.name)
  return among.has(byName) ? byName : fallback
}

/** A binary file's type by its signature: media, archives, fonts, legacy Office documents, executables. */
const binaryType = (bytes: Uint8Array, declared: DeclaredFile): string | undefined => {
  if (spells(bytes, 0, 'RIFF')) {
    if (spells(bytes, 8, 'WAVE')) return 'audio/wav'
    if (spells(bytes, 8, 'AVI ')) return 'video/x-msvideo'
  }
  if (startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3])) {
    return claimAmong(
      declared,
      new Set(['video/webm', 'audio/webm', 'video/x-matroska']),
      'video/webm'
    )
  }
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    return claimAmong(declared, COMPOUND_FILE_TYPES, 'application/x-ole-storage')
  }
  if (spells(bytes, 257, 'ustar')) return 'application/x-tar'
  return (
    isoMediaType(bytes) ??
    BINARY_SIGNATURES.find(([signature]) => startsWith(bytes, signature))?.[1]
  )
}

/** Whether `%PDF-` opens the file within the window a PDF reader searches. */
const hasPdfHeader = (bytes: Uint8Array): boolean =>
  latin1(bytes.subarray(0, PDF_HEADER_WINDOW + PDF_SIGNATURE.length)).includes('%PDF-')

/** What the uploader said about the file: never trusted for the family, only to name a text type. */
export interface DeclaredFile {
  readonly name: string
  readonly mimeType: string
}

/**
 * The media type the content of `bytes` announces, or `undefined` when it is
 * not one this judge recognises (including an empty file). `bytes` is the
 * whole file, or a {@link ByteSample} of one too large to hold.
 */
export const detectAttachmentType = (
  bytes: Uint8Array | ByteSample,
  declared: DeclaredFile
): string | undefined => {
  const file = judgedBytesOf(bytes)
  const { head } = file
  if (file.length === 0) return undefined
  if (startsWith(head, PDF_SIGNATURE)) return 'application/pdf'
  if (startsWith(head, ZIP_SIGNATURE)) return zipType(file)
  const sniffed = markupType(head.subarray(0, JUDGE_PREFIX_BYTES), file.length) ?? sniffImage(head)
  if (sniffed !== undefined) return sniffed
  if (hasPdfHeader(head)) return 'application/pdf'
  // Text before the binary signatures: a note that happens to open with "BM" stays a note.
  return isReadableText(head) ? declaredTextType(declared) : binaryType(head, declared)
}

/**
 * Whether `mediaType` is in an `accept` list. An entry is a full media type
 * (`text/csv`) or a family wildcard (`image/*`); comparison ignores case and
 * parameters.
 */
export const isAcceptedMediaType = (mediaType: string, accept: readonly string[]): boolean => {
  const type = canonicalMimeType(mediaType)
  return accept.some((entry) => {
    const wanted = canonicalMimeType(entry)
    if (wanted.endsWith('/*')) return type.startsWith(wanted.slice(0, -1))
    return wanted === type
  })
}

/** The picture types a model reads as an image: the raster formats every vision API takes. */
const MODEL_IMAGE_TYPES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
])

/**
 * Whether an upload of `mediaType` goes to a model as a PICTURE. Only the
 * raster formats do: an SVG is markup, so it is read as text like any other
 * document, never sent as an image a provider would refuse on every later turn
 * of its conversation.
 */
export const isModelImageType = (mediaType: string): boolean =>
  MODEL_IMAGE_TYPES.has(canonicalMimeType(mediaType))
