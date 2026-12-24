/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { MAX_COMPUTER_PRINT_COPIES, MIN_COMPUTER_PRINT_COPIES } from './print'

/**
 * What `computer/print` sends to the system's print queue ([internal ref] D3, D6).
 *
 * An allowlist, never a denylist: a PDF, an image or plain text, told by the
 * document's extension, each with the type the queue is given. Anything else,
 * a word-processor file or a script alike, is refused before the queue is
 * asked, so a type nobody listed fails closed.
 */

/** The document types the queue takes, by extension, with their content type. */
const PRINT_TYPES: Readonly<Record<string, string>> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  bmp: 'image/bmp',
  webp: 'image/webp',
  heic: 'image/heic',
  txt: 'text/plain',
}

/** The content type of a document the queue takes, by its name, or `undefined` when it is refused. */
export const computerPrintContentType = (fileName: string): string | undefined => {
  const leaf = fileName.split('/').at(-1) ?? fileName
  const dot = leaf.lastIndexOf('.')
  return dot > 0 ? PRINT_TYPES[leaf.slice(dot + 1).toLowerCase()] : undefined
}

/** The copies a step asks for, as written or rendered: one when absent, never outside the bounds. */
export const computerPrintCopies = (copies: unknown): number => {
  const value = typeof copies === 'string' ? Number(copies) : copies
  return typeof value === 'number' && Number.isInteger(value)
    ? Math.min(MAX_COMPUTER_PRINT_COPIES, Math.max(MIN_COMPUTER_PRINT_COPIES, value))
    : MIN_COMPUTER_PRINT_COPIES
}
