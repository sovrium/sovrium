/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A PDF's fillable fields (its AcroForm), read without AI into a form.
 *
 * The fields arrive as the PDF reader found them, each with the page it sits
 * on and its place there; this service orders them page by page, top to
 * bottom then left to right, labels each by its tooltip (else its name made
 * readable), and types it:
 *
 * - a text field → a short text (a long text when multiline);
 * - a check box → a checkbox;
 * - a radio group and a combo box → a single choice of its options;
 * - a list box → a single choice, or a multiple choice when it allows several;
 * - a signature field → the signature column every form import uses.
 *
 * A read-only field and a push button are left out and reported. Each page
 * holding fields is a step.
 */

import { documentFormOf, plainLabel, type DocumentQuestion } from './document-form-service'
import type { CanonicalForm } from '../canonical-form'

/** What one fillable field of a PDF is, as its reader saw it. */
export interface PdfFormField {
  readonly name: string
  /** Its tooltip (`TU`), the label a reader of the PDF sees. */
  readonly tooltip?: string
  readonly kind: 'text' | 'checkbox' | 'radio' | 'dropdown' | 'list' | 'signature' | 'button'
  /** The page it sits on, from 0. */
  readonly page: number
  /** Its top edge and left edge on the page, in points from the bottom left. */
  readonly top: number
  readonly left: number
  readonly required: boolean
  readonly readOnly: boolean
  readonly multiline?: boolean
  readonly multiselect?: boolean
  readonly maxLength?: number
  readonly options?: readonly string[]
}

/** What a PDF's reader found: its page count, its title, its fillable fields. */
export interface PdfFormRead {
  readonly pages: number
  readonly title?: string
  readonly fields: readonly PdfFormField[]
}

/** A field name made readable: `email_address` → `Email address`, `tShirt` → `T shirt`. */
export const readableFieldName = (name: string): string => {
  const words = name
    .replaceAll(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replaceAll(/[_\-.\s]+/g, ' ')
    .trim()
    .toLowerCase()
  return words === '' ? name : `${words.charAt(0).toUpperCase()}${words.slice(1)}`
}

const labelOf = (field: PdfFormField): string => {
  const tooltip = plainLabel(field.tooltip ?? '')
  return tooltip === '' ? plainLabel(readableFieldName(field.name)) : tooltip
}

/** Page by page, top to bottom, then left to right. */
const byReadingOrder = (a: PdfFormField, b: PdfFormField): number =>
  a.page - b.page || b.top - a.top || a.left - b.left

const sourceTypeOf = (field: PdfFormField): string => {
  switch (field.kind) {
    case 'text':
      return field.multiline === true ? 'long-text' : 'short-text'
    case 'checkbox':
      return 'checkbox'
    case 'radio':
    case 'dropdown':
      return 'single-choice'
    case 'list':
      return field.multiselect === true ? 'multiple-choice' : 'single-choice'
    case 'signature':
      return 'signature'
    case 'button':
      return 'button'
  }
}

const questionOf = (field: PdfFormField): DocumentQuestion => ({
  label: labelOf(field),
  sourceType: sourceTypeOf(field),
  required: field.required,
  ...(field.options === undefined ? {} : { options: field.options }),
  ...(field.maxLength === undefined ? {} : { properties: { maxLength: field.maxLength } }),
})

/** Why a field is left out of the form, or `undefined` when it is a question. */
const leftOutBecause = (field: PdfFormField): string | undefined => {
  if (field.kind === 'button') return 'A push button is not a question: it is left out of the form.'
  return field.readOnly
    ? 'The field is read-only in the PDF, so no one fills it in: it is left out of the form.'
    : undefined
}

/** The note for a character limit a column cannot hold. */
const limitNote = (field: PdfFormField) => ({
  source: labelOf(field),
  kind: 'other' as const,
  reason: `The PDF limits this answer to ${String(field.maxLength)} characters; a text column holds no such limit, so check the length where the answer is used.`,
})

/**
 * Turn a PDF's fillable fields into the form they make.
 *
 * @param file - the file's name, and its name without the extension.
 * @param read - what the PDF reader found.
 */
export const acroFormOf = (
  file: { readonly fileName: string; readonly stem: string },
  read: PdfFormRead
): CanonicalForm => {
  const ordered = read.fields.toSorted(byReadingOrder)
  const kept = ordered.filter((field) => leftOutBecause(field) === undefined)
  const pages = [...new Set(kept.map((field) => field.page))]
  return documentFormOf({
    fileName: file.fileName,
    stem: file.stem,
    ...(read.title === undefined ? {} : { title: read.title }),
    steps: pages.map((page) => ({
      questions: kept.filter((field) => field.page === page).map(questionOf),
    })),
    definitionInferred: false,
    skipped: [
      ...ordered.flatMap((field) => {
        const reason = leftOutBecause(field)
        return reason === undefined
          ? []
          : [{ source: labelOf(field), kind: 'question' as const, reason }]
      }),
      ...kept.filter((field) => field.maxLength !== undefined).map(limitNote),
    ],
  })
}
