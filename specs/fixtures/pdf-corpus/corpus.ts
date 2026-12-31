/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The PDF intake corpus: committed sample documents for the signing flow's
 * intake checks (size, encryption, active content, prior signatures, shadow
 * layers, damage). Each entry says what intake must do with it and why;
 * `README.md` beside this file says how each was made.
 *
 * Specs reach a file through {@link pdfCorpus}, never by its directory:
 *
 *   const bytes = readFileSync(pdfCorpus('already-signed'))
 */

import { resolve } from 'node:path'

export const PDF_CORPUS = {
  'clean-chrome': {
    intake: 'accept',
    why: 'a real browser print (Skia/PDF writer, embedded TrueType subset fonts), no active content',
  },
  'clean-pdf-lib': {
    intake: 'accept',
    why: 'a plain pdf-lib document with standard fonts and no active content',
  },
  'already-signed': {
    intake: 'refuse',
    why: 'it already carries a signature (/Type /Sig with a /ByteRange): rewriting it would break that signature',
  },
  'empty-sig-field': {
    intake: 'accept',
    why: 'an unsigned signature field (employee_sig, no /V) is a placement target, not a signature',
  },
  encrypted: {
    intake: 'refuse',
    why: 'encrypted (user password "u"): the server cannot read, hash or rewrite what the signer sees',
  },
  'openaction-js': {
    intake: 'refuse',
    why: 'the catalog runs JavaScript on open (/OpenAction /S /JavaScript)',
  },
  'objstm-js': {
    intake: 'refuse',
    why: 'a JavaScript link action stored inside a compressed object stream: invisible to a byte scan, found only after parsing',
  },
  'shadow-attack': {
    intake: 'refuse',
    why: 'two overlapping optional-content layers (/OCProperties): what a viewer shows depends on layer state, so the signer may not see what is signed',
  },
  truncated: {
    intake: 'refuse',
    why: 'damaged: cut short, with no cross-reference table, trailer or %%EOF',
  },
} as const satisfies Record<string, { readonly intake: 'accept' | 'refuse'; readonly why: string }>

export type PdfCorpusName = keyof typeof PDF_CORPUS

export const PDF_CORPUS_NAMES = Object.keys(PDF_CORPUS) as readonly PdfCorpusName[]

/** The directory holding the corpus files. */
export const PDF_CORPUS_DIR = resolve(import.meta.dir)

/** Absolute path of one corpus file. */
export const pdfCorpus = (name: PdfCorpusName): string => resolve(PDF_CORPUS_DIR, `${name}.pdf`)
