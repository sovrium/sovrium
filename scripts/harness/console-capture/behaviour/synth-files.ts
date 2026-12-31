/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The bytes an `upload` step sends, synthesised at run time so the corpus
 * commits no fixture: the smallest valid file of each kind a console upload
 * control accepts. Pure.
 */

/** A 1×1 opaque PNG. */
const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

/** A one-page PDF with no content stream: valid, and the smallest a viewer opens. */
const PDF_ONE_PAGE = [
  '%PDF-1.4',
  '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj',
  '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj',
  '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj',
  'trailer<</Root 1 0 R>>',
  '%%EOF',
  '',
].join('\n')

const CSV = 'name,quantity\nWidget,3\nGadget,5\n'

export type SynthKind = 'png' | 'pdf' | 'csv'

export interface SynthFile {
  readonly name: string
  readonly mimeType: string
  readonly buffer: Buffer
}

export const synthFile = (name: string, kind: SynthKind): SynthFile => {
  switch (kind) {
    case 'png':
      return { name, mimeType: 'image/png', buffer: Buffer.from(PNG_1X1, 'base64') }
    case 'pdf':
      return { name, mimeType: 'application/pdf', buffer: Buffer.from(PDF_ONE_PAGE, 'latin1') }
    case 'csv':
      return { name, mimeType: 'text/csv', buffer: Buffer.from(CSV, 'utf8') }
  }
}
