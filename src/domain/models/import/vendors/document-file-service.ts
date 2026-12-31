/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The documents `sovrium import` reads into a form: which extensions they
 * carry, which kind each is, and whether the bytes start the way that kind
 * starts.
 *
 * The kind is decided by the extension and CONFIRMED by the content: a file
 * named `.pdf` that does not start like a PDF is refused, so a renamed file
 * never reaches a reader built for another format.
 */

/** The four kinds of document, as the report's `exportKind` names them. */
export type DocumentKind = 'pdf' | 'word' | 'markdown' | 'image'

/** Each document extension, lower-case with its dot, and its kind. */
export const DOCUMENT_KIND_BY_EXTENSION: Readonly<Record<string, DocumentKind>> = {
  '.pdf': 'pdf',
  '.docx': 'word',
  '.doc': 'word',
  '.odt': 'word',
  '.md': 'markdown',
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.webp': 'image',
}

/** The kind of a document extension, or `undefined` for any other file. */
export const documentKindOf = (extension: string): DocumentKind | undefined =>
  DOCUMENT_KIND_BY_EXTENSION[extension.toLowerCase()]

/** The media type of each picture extension, as a model is sent it. */
const IMAGE_MEDIA_TYPES: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
}

/** The media type of a picture extension, or `undefined` for any other file. */
export const imageMediaTypeOf = (extension: string): string | undefined =>
  IMAGE_MEDIA_TYPES[extension.toLowerCase()]

const startsWith = (bytes: Uint8Array, prefix: readonly number[], at = 0): boolean =>
  prefix.every((byte, index) => bytes[at + index] === byte)

const ascii = (text: string): readonly number[] => [...text].map((char) => char.charCodeAt(0))

/** `%PDF-`, which a PDF writer may put after up to 1 KiB of junk. */
const PDF_MAGIC = ascii('%PDF-')
const PDF_HEADER_WINDOW = 1024

const isPdf = (bytes: Uint8Array): boolean => {
  const window = bytes.subarray(0, PDF_HEADER_WINDOW + PDF_MAGIC.length)
  return window.some(
    (_, index) => index <= PDF_HEADER_WINDOW && startsWith(window, PDF_MAGIC, index)
  )
}

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04]
const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const JPEG_MAGIC = [0xff, 0xd8, 0xff]

/** Text a person wrote: valid UTF-8 holding no NUL byte. */
const isText = (bytes: Uint8Array): boolean => {
  if (bytes.includes(0)) return false
  try {
    return typeof new TextDecoder('utf-8', { fatal: true }).decode(bytes) === 'string'
  } catch {
    // Not UTF-8: a binary file named `.md`.
    return false
  }
}

/** What each extension's content must start with. */
const SIGNATURES: Readonly<Record<string, (bytes: Uint8Array) => boolean>> = {
  '.pdf': isPdf,
  '.docx': (bytes) => startsWith(bytes, ZIP_MAGIC),
  '.odt': (bytes) => startsWith(bytes, ZIP_MAGIC),
  '.doc': (bytes) => startsWith(bytes, OLE_MAGIC),
  '.md': isText,
  '.png': (bytes) => startsWith(bytes, PNG_MAGIC),
  '.jpg': (bytes) => startsWith(bytes, JPEG_MAGIC),
  '.jpeg': (bytes) => startsWith(bytes, JPEG_MAGIC),
  '.webp': (bytes) => startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8),
}

/** Whether a document's bytes start the way its extension's format starts. */
export const matchesDocumentSignature = (extension: string, bytes: Uint8Array): boolean =>
  SIGNATURES[extension.toLowerCase()]?.(bytes) ?? false

/** The format an extension names, as the refusal of a mismatched file says it. */
const FORMAT_NAMES: Readonly<Record<DocumentKind, string>> = {
  pdf: 'a PDF',
  word: 'a Word or OpenDocument file',
  markdown: 'a text file',
  image: 'a picture',
}

/** The words a refusal uses for what a document of this kind should have been. */
export const documentFormatName = (kind: DocumentKind): string => FORMAT_NAMES[kind]
