/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The refusals of `sovrium import <document>` and the settings they read:
 * each sentence names the file and the setting, never the document's text.
 */

import { Data, Effect } from 'effect'
import { AiService } from '@/application/ports/services/ai-service'
import { parseOfficeEnv } from '@/domain/models/process-env/office'
import type { PdfDocumentReadError } from '@/application/ports/services/pdf-document-reader'
import type { ImportDocumentCeilings } from '@/domain/models/process-env/import-document'

/** A read refused with a sentence that names the file and the setting, never the content. */
export class DocumentRefused extends Data.TaggedError('DocumentRefused')<{
  readonly message: string
}> {}

export interface DocumentFile {
  /** The path as given, for every sentence. */
  readonly display: string
  readonly fileName: string
  readonly stem: string
  readonly extension: string
  readonly bytes: Uint8Array
}

export const refused = (message: string) => new DocumentRefused({ message })

/** The read ran past `SOVRIUM_IMPORT_DOCUMENT_TIMEOUT_MS`. */
export const timedOut = (file: DocumentFile, ceilings: ImportDocumentCeilings) =>
  refused(
    `Error: Reading "${file.display}" took longer than ${String(ceilings.timeoutMs)} ms (SOVRIUM_IMPORT_DOCUMENT_TIMEOUT_MS), so nothing was written.`
  )

/** Whether the operator declared the model able to read pictures (`AI_VISION=1`). */
export const readsPictures = (): boolean => {
  const raw = process.env['AI_VISION']?.trim().toLowerCase()
  return raw === '1' || raw === 'true'
}

/** Whether an office engine that converts to PDF is configured. */
export const officeConfigured = (): boolean => {
  const office = parseOfficeEnv(process.env)
  if (!office.ok) return false
  return (
    office.config.provider === 'soffice' ||
    (office.config.provider === 'gotenberg' && office.config.url !== undefined)
  )
}

const needsProvider = (file: DocumentFile) =>
  refused(
    `Error: Reading "${file.display}" into a form needs an AI provider (set AI_PROVIDER). A Markdown file and a PDF with fillable fields are read without one.`
  )

/** Refuse before anything is asked when no AI provider is configured. */
export const requireProvider = (file: DocumentFile) =>
  Effect.gen(function* () {
    const ai = yield* AiService
    if (!ai.isConfigured()) return yield* needsProvider(file)
  })

export const pdfRefusal =
  (file: DocumentFile, ceilings: ImportDocumentCeilings) => (error: PdfDocumentReadError) => {
    switch (error.reason) {
      case 'too-many-pages':
        return refused(
          `Error: "${file.display}" has ${String(error.pages ?? 0)} pages; the import reads at most ${String(ceilings.maxPages)} (SOVRIUM_IMPORT_DOCUMENT_MAX_PAGES).`
        )
      case 'encrypted':
        return refused(
          `Error: "${file.display}" is an encrypted PDF, which the import does not open. Save a copy without a password and import that.`
        )
      case 'too-complex':
        return refused(
          `Error: "${file.display}" holds a form whose fields nest too deeply or too many times for the import to read.`
        )
      case 'timed-out':
        return timedOut(file, ceilings)
      case 'unreadable':
        return refused(
          `Error: "${file.display}" is not a PDF the import can read: it is damaged or malformed.`
        )
    }
  }

/** The time left of the read, refused naming the variable once it is spent. */
export const remaining = (file: DocumentFile, deadline: number, ceilings: ImportDocumentCeilings) =>
  Effect.suspend(() => {
    const left = deadline - Date.now()
    return left > 0 ? Effect.succeed(left) : Effect.fail(timedOut(file, ceilings))
  })
