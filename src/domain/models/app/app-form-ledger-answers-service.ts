/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sanitizeFormRichText } from '@/domain/kernel/sanitize/html-sanitization'
import {
  passwordMarksOf,
  withPasswordsMasked,
  type PasswordForm,
} from '@/domain/models/app/forms/form-password-answer-service'
import { holdsHtmlTag } from '@/domain/models/app/forms/form-plain-answer-service'
import { cleanRichTextValues } from '@/domain/models/app/tables/record-write-values-validation'
import { withoutWriteOnlyValues } from '@/domain/models/app/tables/write-only-field-service'

/**
 * The answers of one submission as the submission ledger keeps them, the copy
 * people read answers from (the console's submissions, the export, a recalled
 * answer):
 *
 * - a `rich-text` answer cleaned by the one canonical sanitizer, exactly as
 *   the form's record keeps it: no script, no event attribute, no
 *   `javascript:` link, the ordinary formatting kept;
 * - no answer bound for a write-only column of the form's table;
 * - `***` in the place of an answered password question, whose answer is
 *   kept nowhere but as a hash in the form's own row.
 *
 * Keyed as the ledger keys answers: by the column a question writes, after
 * `submitTo.mapping`.
 */

/** A table as this reading needs it. */
interface LedgerTable {
  readonly name: string
  readonly fields: readonly {
    readonly name: string
    readonly type: string
    readonly writeOnly?: boolean | undefined
  }[]
}

/** A form as this reading needs it. */
export interface LedgerForm extends PasswordForm {
  readonly submitTo: PasswordForm['submitTo'] & { readonly table?: string | undefined }
}

/**
 * The columns, and the question names, a form's rich-text answers are posted
 * or kept under: a table field's own column, the `rich-text` column
 * `submitTo.mapping` sends a question to, or a standalone `inputType:
 * rich-text` question's own name.
 */
const richTextKeysOf = (
  app: { readonly tables?: readonly LedgerTable[] | undefined },
  form: LedgerForm
): readonly { readonly name: string; readonly type: string }[] => {
  const columns = app.tables?.find((table) => table.name === form.submitTo.table)?.fields ?? []
  const richText = new Set(
    columns.filter((column) => column.type === 'rich-text').map((c) => c.name)
  )
  const mappedIntoRichText = Object.entries(form.submitTo.mapping ?? {})
    .filter(([, column]) => richText.has(column))
    .map(([name]) => ({ name, type: 'rich-text' }))
  // A standalone rich-text question is cleaned whatever table the form writes, or none.
  const standalone = form.fields.flatMap((field) =>
    field.kind === 'standalone' && field.inputType === 'rich-text' && field.name !== undefined
      ? [{ name: field.name, type: 'rich-text' }]
      : []
  )
  return [...columns, ...mappedIntoRichText, ...standalone]
}

/**
 * The answers with every rich-text answer cleaned by the one canonical
 * sanitizer's form profile (no image: an answer whoever opens the form sent
 * loads nothing from a host he chose). Keyed by column or by question name
 * alike, so a row held as spam is cleaned as the stored answers are.
 */
export const withRichTextAnswersCleaned = (
  app: { readonly tables?: readonly LedgerTable[] | undefined },
  form: LedgerForm,
  answers: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> =>
  cleanRichTextValues(richTextKeysOf(app, form), answers, sanitizeFormRichText)

/**
 * The posted answers as a refused post draws them back into the form: a
 * rich-text answer holding a tag cleaned by the form profile, a plain one
 * kept as she typed it (the page escapes it once, into a text area that
 * reads it as text).
 */
export const withRichTextAnswersDrawnBack = (
  app: { readonly tables?: readonly LedgerTable[] | undefined },
  form: LedgerForm,
  answers: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> =>
  cleanRichTextValues(richTextKeysOf(app, form), answers, (answer) =>
    holdsHtmlTag(answer) ? sanitizeFormRichText(answer) : answer
  )

/** The answers the ledger keeps for one submission of `form`. */
export const ledgerAnswersOf = (
  app: { readonly tables?: readonly LedgerTable[] | undefined },
  form: LedgerForm,
  answers: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const masked = withPasswordsMasked(form, answers)
  return {
    ...withoutWriteOnlyValues(
      app,
      form.submitTo.table,
      withRichTextAnswersCleaned(app, form, masked)
    ),
    ...passwordMarksOf(form, masked),
  }
}
