/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium import <document>` — a PDF, a Word or OpenDocument file, a
 * Markdown file or a picture, read into one form.
 *
 * - A Markdown file and a PDF with fillable fields are read without AI.
 * - Any other PDF is read through its text layer by the AI provider the
 *   local-first resolver picks; a Word or OpenDocument file is first cleaned
 *   of its external links and converted to PDF by the office engine; a
 *   picture is sent as a picture, only with `AI_VISION=1`.
 *
 * Every refusal comes before anything is written and before a provider is
 * asked. A refusal names the file and the setting, never the document's text:
 * nothing read from the document is ever printed. The text sent to a
 * provider is at most {@link IMPORT_DOCUMENT_MAX_TEXT_CHARS} characters; a
 * longer one is refused, never cut. The whole read runs under
 * `SOVRIUM_IMPORT_DOCUMENT_TIMEOUT_MS`.
 */

import { extname } from 'node:path'
import { Cause, Effect, Exit } from 'effect'
import { AiService, type ChatMessage } from '@/application/ports/services/ai-service'
import { OfficeConverter } from '@/application/ports/services/office-converter'
import { PdfDocumentReader } from '@/application/ports/services/pdf-document-reader'
import { sanitizeOfficePackage } from '@/application/use-cases/automations/ooxml/office-package-sanitize'
import { sanitizeOpenDocumentPackage } from '@/application/use-cases/automations/ooxml/opendocument-sanitize'
import { refuse } from '@/cli/commands/app-prelude'
import { stopCommand } from '@/cli/runtime/run-command'
import { acroFormOf } from '@/domain/models/import/vendors/document-acroform-service'
import {
  DOCUMENT_AI_INSTRUCTIONS,
  DOCUMENT_IMAGE_PROMPT,
  aiDocumentFormOf,
  documentTextPrompt,
  readDocumentAiAnswer,
} from '@/domain/models/import/vendors/document-ai-answer-service'
import {
  documentFormatName,
  documentKindOf,
  imageMediaTypeOf,
  matchesDocumentSignature,
  type DocumentKind,
} from '@/domain/models/import/vendors/document-file-service'
import { parseMarkdownForm } from '@/domain/models/import/vendors/document-markdown-service'
import {
  IMPORT_DOCUMENT_MAX_TEXT_CHARS,
  type ImportDocumentCeilings,
} from '@/domain/models/process-env/import-document'
import {
  officeConfigured,
  pdfRefusal,
  readsPictures,
  refused,
  remaining,
  requireProvider,
  timedOut,
  type DocumentFile,
  type DocumentRefused,
} from './document-refusals'
import { firstRaw, type ImportInput } from './input'
import { SIGNAL_EXIT, withInterruptSignals } from './interrupt-signals'
import type { SourceRead } from './sources'
import type { CanonicalForm } from '@/domain/models/import/canonical-form'

/** What an interrupted document import says, once its read has stopped. */
export const IMPORT_INTERRUPTED = 'Import interrupted: nothing was written.'

/** Ask the provider, and read its answer into the form it describes. */
const askProvider = (
  file: DocumentFile,
  user: ChatMessage['content'],
  limits: { readonly deadline: number; readonly ceilings: ImportDocumentCeilings }
) =>
  Effect.gen(function* () {
    const timeoutMs = yield* remaining(file, limits.deadline, limits.ceilings)
    const ai = yield* AiService
    const reply = yield* ai
      .chat({
        messages: [
          { role: 'system', content: DOCUMENT_AI_INSTRUCTIONS },
          { role: 'user', content: user },
        ],
        temperature: 0,
        timeoutMs,
        retry: false,
      })
      .pipe(
        Effect.mapError((error) =>
          error._tag === 'AiTimeoutError'
            ? timedOut(file, limits.ceilings)
            : error._tag === 'AiConfigError'
              ? refused(
                  `Error: The AI provider could not be asked to read "${file.display}": ${error.message}`
                )
              : refused(
                  `Error: The AI provider could not read "${file.display}" (it answered with status ${String(error.statusCode)}), so nothing was written.`
                )
        )
      )
    const answer = readDocumentAiAnswer(reply.content)
    if (answer === undefined) {
      return yield* refused(
        `Error: The AI provider's answer for "${file.display}" is not a form the import reads, so nothing was written.`
      )
    }
    return aiDocumentFormOf(file, answer)
  })

/** A text layer read by the provider, refused when it is empty or longer than the fixed limit. */
const readTextByProvider = (
  file: DocumentFile,
  text: string,
  limits: { readonly deadline: number; readonly ceilings: ImportDocumentCeilings }
) => {
  if (text.length > IMPORT_DOCUMENT_MAX_TEXT_CHARS) {
    return Effect.fail(
      refused(
        `Error: "${file.display}" holds ${String(text.length)} characters of text; the import sends at most ${String(IMPORT_DOCUMENT_MAX_TEXT_CHARS)} to the AI provider, and never cuts a document.`
      )
    )
  }
  if (text.trim() === '') {
    return Effect.fail(
      refused(
        `Error: "${file.display}" holds no text to read: it may be a scan. Import a picture of each page instead, with AI_VISION=1.`
      )
    )
  }
  return askProvider(file, documentTextPrompt(text), limits)
}

const readPdf = (
  file: DocumentFile,
  limits: { readonly deadline: number; readonly ceilings: ImportDocumentCeilings }
) =>
  Effect.gen(function* () {
    const reader = yield* PdfDocumentReader
    const toRefusal = pdfRefusal(file, limits.ceilings)
    const form = yield* reader
      .readForm(file.bytes, limits.ceilings.maxPages, limits.deadline)
      .pipe(Effect.mapError(toRefusal))
    if (form.fields.length > 0) return acroFormOf(file, form)
    yield* requireProvider(file)
    const read = yield* reader
      .readText(file.bytes, limits.ceilings.maxPages, limits.deadline)
      .pipe(Effect.mapError(toRefusal))
    return yield* readTextByProvider(file, read.text, limits)
  })

/** A Word or OpenDocument package, cleaned of its external links, or a refusal. */
const cleanedPackage = (file: DocumentFile) => {
  if (file.extension === '.doc') {
    return Effect.fail(
      refused(
        `Error: "${file.display}" is a Word 97 file, whose links to other files cannot be removed before the office engine opens it. Save it as .docx and import that.`
      )
    )
  }
  const cleaned =
    file.extension === '.docx'
      ? sanitizeOfficePackage(file.bytes)
      : sanitizeOpenDocumentPackage(file.bytes)
  return cleaned === undefined
    ? Effect.fail(
        refused(`Error: "${file.display}" is not a Word or OpenDocument file the import can read.`)
      )
    : Effect.succeed(cleaned)
}

const OFFICE_FAILURES: Readonly<Record<string, string>> = {
  office_unavailable: 'the office engine could not be reached',
  render_timeout: 'the conversion took longer than OFFICE_TIMEOUT_MS',
  office_conversion_failed: 'the office engine could not convert it',
}

const readWord = (
  file: DocumentFile,
  limits: { readonly deadline: number; readonly ceilings: ImportDocumentCeilings }
) =>
  Effect.gen(function* () {
    yield* requireProvider(file)
    if (!officeConfigured()) {
      return yield* refused(
        `Error: Reading "${file.display}" into a form needs the office engine (set OFFICE_PROVIDER and OFFICE_URL).`
      )
    }
    const cleaned = yield* cleanedPackage(file)
    yield* remaining(file, limits.deadline, limits.ceilings)
    // The engine is sent the file under a fixed name of its own (`input.docx`), never this one.
    const pdf = yield* (yield* OfficeConverter)
      .convertToPdf({ name: file.fileName, bytes: cleaned })
      .pipe(
        Effect.mapError((error) =>
          refused(
            `Error: "${file.display}" could not be read: ${OFFICE_FAILURES[error.reason] ?? 'the conversion failed'}.`
          )
        )
      )
    if (!matchesDocumentSignature('.pdf', pdf)) {
      return yield* refused(`Error: The office engine did not answer "${file.display}" with a PDF.`)
    }
    const read = yield* (yield* PdfDocumentReader)
      .readText(pdf, limits.ceilings.maxPages, limits.deadline)
      .pipe(Effect.mapError(pdfRefusal(file, limits.ceilings)))
    return yield* readTextByProvider(file, read.text, limits)
  })

const readPicture = (
  file: DocumentFile,
  limits: { readonly deadline: number; readonly ceilings: ImportDocumentCeilings }
) =>
  Effect.gen(function* () {
    yield* requireProvider(file)
    if (!readsPictures()) {
      return yield* refused(
        `Error: Reading the image "${file.display}" into a form needs a provider that reads pictures (set AI_VISION=1).`
      )
    }
    return yield* askProvider(
      file,
      [
        { type: 'text', text: DOCUMENT_IMAGE_PROMPT },
        {
          type: 'image',
          mediaType: imageMediaTypeOf(file.extension) ?? 'image/png',
          data: Buffer.from(file.bytes).toString('base64'),
        },
      ],
      limits
    )
  })

const readMarkdown = (file: DocumentFile) =>
  Effect.sync(() => parseMarkdownForm(file, new TextDecoder().decode(file.bytes)))

/** The document's file, its kind confirmed by its content, or a refusal. */
const documentFileOf = (
  input: ImportInput
): { readonly file: DocumentFile; readonly kind: DocumentKind } => {
  const raw = firstRaw(input)
  const extension = extname(raw?.name ?? '').toLowerCase()
  const kind = documentKindOf(extension)
  if (input.kind !== 'file' || raw === undefined || kind === undefined) {
    return refuse(
      `Error: "${input.display}" is not a document the import reads into a form. Pass a .pdf, .docx, .odt, .md, .png, .jpg or .webp file.`
    )
  }
  if (!matchesDocumentSignature(extension, raw.bytes)) {
    return refuse(
      `Error: "${input.display}" is named like ${documentFormatName(kind)} but its content is not one, so it is not read.`
    )
  }
  return {
    kind,
    file: {
      display: input.display,
      fileName: raw.name,
      stem: input.stem,
      extension,
      bytes: raw.bytes,
    },
  }
}

const READERS: Readonly<
  Record<
    DocumentKind,
    (
      file: DocumentFile,
      limits: { readonly deadline: number; readonly ceilings: ImportDocumentCeilings }
    ) => Effect.Effect<
      CanonicalForm,
      DocumentRefused,
      AiService | OfficeConverter | PdfDocumentReader
    >
  >
> = {
  markdown: readMarkdown,
  pdf: readPdf,
  word: readWord,
  image: readPicture,
}

/** What reading a document came to. */
export type DocumentReadOutcome =
  | { readonly kind: 'read'; readonly form: CanonicalForm }
  | { readonly kind: 'refused'; readonly message: string }
  | { readonly kind: 'interrupted' }

/**
 * Read a document into the form it makes, stopping when `signal` aborts.
 *
 * An abort interrupts the read wherever it is: a conversion under way is
 * stopped and waited for (its converter process gone, the temporary copy of
 * the document deleted) before this answers `interrupted`. Nothing is written
 * here in any case: the form is written by the import afterwards.
 */
export const readDocumentForm = async (
  input: ImportInput,
  ceilings: ImportDocumentCeilings,
  signal: AbortSignal
): Promise<DocumentReadOutcome> => {
  const { file, kind } = documentFileOf(input)
  const { ImportDocumentLive } = await import('@/infrastructure/process/import-document-live')
  const limits = { deadline: Date.now() + ceilings.timeoutMs, ceilings }
  const exit = await Effect.runPromiseExit(
    READERS[kind](file, limits).pipe(
      Effect.withSpan('import.read-document'),
      Effect.provide(ImportDocumentLive),
      Effect.result
    ),
    { signal }
  )
  // Whatever the read came to once the command was interrupted, the import stops there.
  if (signal.aborted) return { kind: 'interrupted' }
  if (Exit.isFailure(exit)) throw Cause.squash(exit.cause)
  return exit.value._tag === 'Success'
    ? { kind: 'read', form: exit.value.success }
    : { kind: 'refused', message: exit.value.failure.message }
}

/**
 * Read a document into the form it makes; `undefined` for any other tool.
 * Ctrl+C or a termination signal during the read stops it, and the command
 * exits 130 having written nothing.
 *
 * @param input - the export file given on the command line.
 * @param tool - the tool it is read as.
 * @param ceilings - the ceilings checked when the command started.
 */
export const readDocumentSource = async (
  input: ImportInput,
  tool: string,
  ceilings: ImportDocumentCeilings
): Promise<SourceRead | undefined> => {
  if (tool !== 'document') return undefined
  const { value } = await withInterruptSignals((signal) =>
    readDocumentForm(input, ceilings, signal)
  )
  // Ctrl+C and a termination signal end the import alike: 130, nothing written.
  if (value.kind === 'interrupted') return stopCommand(SIGNAL_EXIT.SIGINT, IMPORT_INTERRUPTED)
  return value.kind === 'read' ? { forms: [value.form] } : refuse(value.message)
}
