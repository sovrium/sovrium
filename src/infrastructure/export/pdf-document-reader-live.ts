/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer } from 'effect'
import {
  PdfDocumentReadError,
  PdfDocumentReader,
  type PdfFormField,
  type PdfFormRead,
  type PdfTextRead,
} from '@/application/ports/services/pdf-document-reader'
import { readPdfTextLayer } from '@/infrastructure/ai/document-parser'
import { pdfLib, type PdfLib } from './pdf-editor-library'
import type { PDFDocument, PDFField, PDFObject, PDFPage, PDFRef } from '@cantoo/pdf-lib'

/**
 * The PDF reader behind `sovrium import`'s documents: the fillable fields
 * through `@cantoo/pdf-lib`, the text layer through `unpdf` (PDF.js).
 *
 * Neither library runs a document's scripts, and nothing a document links to
 * is fetched. An encrypted PDF is refused rather than opened. Before
 * pdf-lib walks the form, the AcroForm's field tree is walked here once,
 * bounded in nodes and depth and guarded against cycles, so a crafted tree
 * cannot make the walk run away.
 */

/** The most nodes an AcroForm field tree may hold. */
const MAX_FORM_NODES = 5000

/** The deepest an AcroForm field tree may nest. */
const MAX_FORM_DEPTH = 32

const fail = (reason: PdfDocumentReadError['reason'], pages?: number) =>
  new PdfDocumentReadError(pages === undefined ? { reason } : { reason, pages })

/** The nodes of the field tree, or `undefined` once past a bound. */
const countFormNodes = (lib: PdfLib, document: PDFDocument): number | undefined => {
  const acroForm = document.catalog.lookupMaybe(lib.PDFName.of('AcroForm'), lib.PDFDict)
  const seen = new Set<PDFObject>()
  const kidsOf = (node: PDFObject): readonly PDFObject[] => {
    if (node instanceof lib.PDFArray) return node.asArray()
    if (!(node instanceof lib.PDFDict)) return []
    return node.lookupMaybe(lib.PDFName.of('Kids'), lib.PDFArray)?.asArray() ?? []
  }
  const visit = (node: PDFObject | undefined, depth: number): number | undefined => {
    if (depth > MAX_FORM_DEPTH) return undefined
    const resolved = node instanceof lib.PDFRef ? document.context.lookup(node) : node
    if (resolved === undefined || seen.has(resolved)) return 0
    seen.add(resolved)
    if (seen.size > MAX_FORM_NODES) return undefined
    const kids = kidsOf(resolved)
    const counts = kids.map((kid) => visit(kid, depth + 1))
    return counts.includes(undefined)
      ? undefined
      : counts.reduce<number>((sum, count) => sum + (count ?? 0), 1)
  }
  return acroForm === undefined ? 0 : visit(acroForm.get(lib.PDFName.of('Fields')), 0)
}

const tooltipOf = (lib: PdfLib, field: PDFField): string | undefined => {
  const value = field.acroField.dict.lookup(lib.PDFName.of('TU'))
  return value instanceof lib.PDFString || value instanceof lib.PDFHexString
    ? value.decodeText()
    : undefined
}

/** Refuse the read once the deadline has passed: checked between pages and between fields. */
const checkDeadline = (deadline: number): void => {
  if (Date.now() > deadline) throw fail('timed-out')
}

/** The key of an indirect object, the same for every `PDFRef` naming it. */
const refKey = (ref: PDFRef): string =>
  `${String(ref.objectNumber)} ${String(ref.generationNumber)}`

/**
 * The page each annotation sits on, by its reference, read once for the whole
 * document: placing every field then costs one lookup per widget, where
 * asking pdf-lib for each widget's page walks every page's annotations again
 * (fields × pages × annotations).
 */
const annotationPages = (
  lib: PdfLib,
  pages: readonly PDFPage[],
  deadline: number
): ReadonlyMap<string, number> =>
  new Map(
    pages.flatMap((page, index) => {
      checkDeadline(deadline)
      return (page.node.Annots()?.asArray() ?? []).flatMap((annotation) =>
        annotation instanceof lib.PDFRef ? [[refKey(annotation), index] as const] : []
      )
    })
  )

/** Where the fields of one document sit: its pages, and the page of each annotation. */
interface PageIndex {
  readonly pageCount: number
  readonly pageOf: ReadonlyMap<string, number>
}

/** The page and place of a field's first widget, the topmost one. */
const placeOf = (
  document: PDFDocument,
  index: PageIndex,
  field: PDFField
): { readonly page: number; readonly top: number; readonly left: number } => {
  const placed = field.acroField.getWidgets().map((widget) => {
    const ref = document.context.getObjectRef(widget.dict)
    const page = ref === undefined ? undefined : index.pageOf.get(refKey(ref))
    const rect = widget.getRectangle()
    return {
      page: page ?? index.pageCount,
      top: rect.y + rect.height,
      left: rect.x,
    }
  })
  const [first] = placed.toSorted((a, b) => a.page - b.page || b.top - a.top || a.left - b.left)
  return first ?? { page: index.pageCount, top: 0, left: 0 }
}

/** What kind of field it is, and the settings that kind carries. */
const kindOf = (
  lib: PdfLib,
  field: PDFField
): Pick<PdfFormField, 'kind' | 'multiline' | 'multiselect' | 'maxLength' | 'options'> => {
  if (field instanceof lib.PDFTextField) {
    const maxLength = field.getMaxLength()
    return {
      kind: 'text',
      multiline: field.isMultiline(),
      ...(maxLength === undefined ? {} : { maxLength }),
    }
  }
  if (field instanceof lib.PDFCheckBox) return { kind: 'checkbox' }
  if (field instanceof lib.PDFRadioGroup) return { kind: 'radio', options: field.getOptions() }
  if (field instanceof lib.PDFDropdown) return { kind: 'dropdown', options: field.getOptions() }
  if (field instanceof lib.PDFOptionList) {
    return { kind: 'list', options: field.getOptions(), multiselect: field.isMultiselect() }
  }
  return { kind: field instanceof lib.PDFSignature ? 'signature' : 'button' }
}

const fieldOf = (
  lib: PdfLib,
  document: PDFDocument,
  index: PageIndex,
  field: PDFField
): PdfFormField => {
  const tooltip = tooltipOf(lib, field)
  return {
    name: field.getName(),
    ...(tooltip === undefined ? {} : { tooltip }),
    ...kindOf(lib, field),
    ...placeOf(document, index, field),
    required: field.isRequired(),
    readOnly: field.isReadOnly(),
  }
}

/**
 * The form of a PDF, read by `deadline`. Parsing the file is one call that
 * cannot be stopped midway, so the deadline is checked after it, between the
 * pages while their annotations are indexed, and between the fields; each step
 * between two checks is linear in what it reads.
 */
const loadForm = async (
  bytes: Uint8Array,
  maxPages: number,
  deadline: number
): Promise<PdfFormRead> => {
  const lib = await pdfLib()
  const document = await lib.PDFDocument.load(bytes, {
    ignoreEncryption: true,
    updateMetadata: false,
  })
  checkDeadline(deadline)
  if (document.isEncrypted) throw fail('encrypted')
  const pages = document.getPageCount()
  if (pages > maxPages) throw fail('too-many-pages', pages)
  if (countFormNodes(lib, document) === undefined) throw fail('too-complex')
  checkDeadline(deadline)
  const title = document.getTitle()
  const fields = document.getForm().getFields()
  const index: PageIndex = {
    pageCount: pages,
    pageOf: fields.length === 0 ? new Map() : annotationPages(lib, document.getPages(), deadline),
  }
  return {
    pages,
    ...(title === undefined || title.trim() === '' ? {} : { title }),
    fields: fields.map((field) => {
      checkDeadline(deadline)
      return fieldOf(lib, document, index, field)
    }),
  }
}

const loadText = async (
  bytes: Uint8Array,
  maxPages: number,
  deadline: number
): Promise<PdfTextRead> => {
  const read = await readPdfTextLayer(bytes, maxPages, deadline)
  if (read.timedOut === true) throw fail('timed-out')
  if (read.text === undefined) throw fail('too-many-pages', read.pages)
  return { pages: read.pages, text: read.text }
}

/** A failure already named, else an unreadable PDF: a parser error never reaches the operator. */
const asReadError = (cause: unknown): PdfDocumentReadError =>
  cause instanceof PdfDocumentReadError ? cause : fail('unreadable')

export const PdfDocumentReaderLive = Layer.succeed(PdfDocumentReader, {
  readForm: (bytes, maxPages, deadline) =>
    Effect.tryPromise({ try: () => loadForm(bytes, maxPages, deadline), catch: asReadError }).pipe(
      Effect.withSpan('import.pdf-read-form')
    ),
  readText: (bytes, maxPages, deadline) =>
    Effect.tryPromise({ try: () => loadText(bytes, maxPages, deadline), catch: asReadError }).pipe(
      Effect.withSpan('import.pdf-read-text')
    ),
})
