/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Server-side format validation for table-bound columns at form-submission time.
 *
 * Browsers validate `<input type="email">` client-side, but the API is posted to
 * directly, so the values are checked here too. The rule is the one the
 * table-record CRUD path runs, `email` and `url` alike:
 * {@link findColumnFormatViolations} in
 * `domain/models/app/tables/column-formats-validation.ts`.
 */

import { Data, Effect } from 'effect'
import {
  findColumnBoundRefusal,
  type BoundedColumn,
} from '@/domain/models/app/tables/column-bounds-validation'
import { findColumnFormatViolations } from '@/domain/models/app/tables/column-formats-validation'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import {
  columnSentenceForReader,
  engineMessageForReader,
  fieldLabelForReader,
} from './submit-form-messages'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { FormatConstrainedFieldType } from '@/domain/models/app/tables/column-formats-validation'

/**
 * Form field failed server-side format validation (e.g. an email-typed column
 * received a non-email string). Surfaces as 400 in the route layer with the
 * same `fieldErrors` envelope used for required-field rejections.
 */
export class FormFieldFormatError extends Data.TaggedError('FormFieldFormatError')<{
  readonly fieldName: string
  readonly message: string
  /** The other fields refused with it, in the form's order, each with its own reason. */
  readonly alsoRefused?: ReadonlyArray<{ readonly name: string; readonly message: string }>
}> {}

/**
 * The catalog sentence for each format violation, keyed by column type.
 *
 * Deliberately NOT the records path's `Invalid email format for field 'email'`.
 * A public form is filled in by a stranger, so the message reads as UX copy in
 * the language the form was served in, naming the field by its label, rather
 * than as an API diagnostic naming a column.
 */
const FORMAT_MESSAGE_KEYS: Readonly<Record<FormatConstrainedFieldType, string>> = {
  email: 'form.invalidEmailNamed',
  url: 'form.invalidUrlNamed',
}

/**
 * Resolve the table-column declarations this form binds, in FORM-DECLARATION
 * order.
 *
 * Order is load-bearing: only the FIRST violation is reported, in the order of
 * `form.fields[]`. Feeding the shared rule in table order would change which
 * offender a multi-error submission names.
 *
 * Restricting to bound columns is also deliberate — an `email` column the form
 * never exposes is not the submitter's to fix.
 */
const boundColumnDeclarations = (
  form: Readonly<Form>,
  table: Readonly<{ readonly fields: readonly { readonly name: string; readonly type: string }[] }>
): readonly { readonly name: string; readonly type: string }[] =>
  form.fields.flatMap((field) =>
    field.kind === 'table-field'
      ? (table.fields.filter((column) => column.name === field.column) ?? [])
      : []
  )

/**
 * Server-side format validation for table-bound columns (`email`, `url`).
 *
 * Runs AFTER hidden-field stripping so a hidden column never blocks submission.
 * Runs BEFORE `applyMapping` so the field name in the error matches the bound
 * column the submitter sees in the form UI.
 */
export const validateFieldFormats = (
  app: Readonly<App>,
  form: Readonly<Form>,
  body: Readonly<Record<string, unknown>>,
  lang?: string
): Effect.Effect<void, FormFieldFormatError, never> => {
  if (form.submitTo.table === undefined) return Effect.void
  const table = findTableByName(app.tables, form.submitTo.table)
  if (!table) return Effect.void

  const reader = { app, lang }
  const columns = boundColumnDeclarations(form, table)
  const violations = findColumnFormatViolations(columns, body)
  const first = violations[0]
  if (!first) {
    // A number out of its column's range, or a choice it does not offer, named by the rule it broke.
    const bound = findColumnBoundRefusal(columns as readonly BoundedColumn[], body)
    if (bound === undefined) return Effect.void
    return Effect.fail(
      new FormFieldFormatError({
        fieldName: bound.field,
        message: columnSentenceForReader(reader, form, {
          key: bound.key,
          column: bound.field,
          values: bound.values,
        }),
      })
    )
  }

  return Effect.fail(
    new FormFieldFormatError({
      fieldName: first.field,
      message: engineMessageForReader(
        reader,
        FORMAT_MESSAGE_KEYS[first.type],
        fieldLabelForReader(reader, form, first.field)
      ),
    })
  ).pipe(Effect.withSpan('forms.validate-field-formats'))
}
