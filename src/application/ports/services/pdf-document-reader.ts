/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'
import type { PdfFormRead } from '@/domain/models/import/vendors/document-acroform-service'

export type {
  PdfFormField,
  PdfFormRead,
} from '@/domain/models/import/vendors/document-acroform-service'

/**
 * Reading a PDF a person handed to `sovrium import`: its fillable fields, or
 * its text layer. Neither read runs anything the document holds (no
 * JavaScript action is evaluated) nor fetches anything it links to, and both
 * stop at a page ceiling before reading further.
 */

/** Why a PDF was not read. */
export type PdfDocumentReadReason =
  | 'unreadable'
  | 'encrypted'
  | 'too-many-pages'
  | 'too-complex'
  /** The read was still going at the deadline it was given. */
  | 'timed-out'

export class PdfDocumentReadError extends Data.TaggedError('PdfDocumentReadError')<{
  readonly reason: PdfDocumentReadReason
  /** The page count, for `too-many-pages`. */
  readonly pages?: number
}> {}

/** A PDF's text layer and its page count. */
export interface PdfTextRead {
  readonly pages: number
  readonly text: string
}

export class PdfDocumentReader extends Context.Service<
  PdfDocumentReader,
  {
    /**
     * The PDF's page count, its title and its fillable fields (none for a
     * printable form), read by `deadline` (epoch milliseconds) or refused
     * `timed-out`: the deadline is checked between pages and between fields.
     */
    readonly readForm: (
      bytes: Uint8Array,
      maxPages: number,
      deadline: number
    ) => Effect.Effect<PdfFormRead, PdfDocumentReadError>
    /** The PDF's text, page after page, read by `deadline` or refused `timed-out`. */
    readonly readText: (
      bytes: Uint8Array,
      maxPages: number,
      deadline: number
    ) => Effect.Effect<PdfTextRead, PdfDocumentReadError>
  }
>()('PdfDocumentReader') {}
