/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The server's check of a repeating group's rows (`kind: repeat`), on every
 * road a form's answers take: the row count against `minRows` / `maxRows`,
 * then each row's answers as any answer is judged — a required question left
 * empty, a column's format, its number bounds and its choices. A refusal
 * names the group and the row (« Attendees, row 2: Email must be a valid email
 * address »), its field named `<group>.<index>.<column>`.
 *
 * The count is refused before any row is read, so a long list costs nothing.
 * Two rows of one group giving the same value to a column the child table
 * takes once are refused naming the later row, before anything is written.
 */

import { Effect } from 'effect'
import { isAbsentValue } from '@/domain/models/app/forms/form-field-helpers'
import {
  maxRowsOf,
  minRowsOf,
  repeatAnswerName,
  repeatGroupsOf,
  rowsOf,
  type RepeatGroupShape,
} from '@/domain/models/app/forms/form-repeat-service'
import { FormFieldFormatError, validateFieldFormats } from './submit-form-format-validation'
import {
  engineMessageForReader,
  engineSentenceForReader,
  fieldLabelForReader,
  translatedForReader,
  type SubmissionReader,
} from './submit-form-messages'
import type { Form } from '@/domain/models/app/forms'

/** The form one row of `group` is judged as: its questions, writing the child table. */
export const rowFormOf = (form: Readonly<Form>, group: Readonly<RepeatGroupShape>): Form =>
  ({
    ...form,
    fields: group.fields,
    submitTo: { table: group.table },
  }) as Form

/** The refusal of one row's answer, wrapping the question's own sentence. */
const rowRefusal = (
  reader: SubmissionReader,
  group: Readonly<RepeatGroupShape>,
  index: number,
  refused: { readonly column: string; readonly message: string }
): Readonly<FormFieldFormatError> =>
  new FormFieldFormatError({
    fieldName: repeatAnswerName(group.name, index, refused.column),
    message: engineSentenceForReader(reader, 'form.repeatRowNamed', {
      group: translatedForReader(reader, group.label),
      row: index + 1,
      message: refused.message,
    }),
  })

/** The first required question of a row left empty, with its sentence. */
const missingInRow = (
  reader: SubmissionReader,
  rowForm: Readonly<Form>,
  columns: ReadonlyArray<{ readonly name: string; readonly required?: boolean }>,
  row: Readonly<Record<string, unknown>>
): { readonly column: string; readonly message: string } | undefined => {
  const missing = rowForm.fields.find((field) => {
    if (field.kind !== 'table-field') return false
    const column = columns.find((candidate) => candidate.name === field.column)
    const required = field.required ?? column?.required === true
    return required && isAbsentValue(row[field.column])
  })
  if (missing?.kind !== 'table-field') return undefined
  const label = fieldLabelForReader(reader, rowForm, missing.column)
  return {
    column: missing.column,
    message: engineMessageForReader(reader, 'form.requiredNamed', label),
  }
}

/** One row checked: its required questions, then its columns' formats and bounds. */
const checkRow = (
  reader: SubmissionReader,
  form: Readonly<Form>,
  group: Readonly<RepeatGroupShape>,
  indexed: { readonly row: Readonly<Record<string, unknown>>; readonly index: number }
): Effect.Effect<void, FormFieldFormatError> => {
  const rowForm = rowFormOf(form, group)
  const columns = reader.app.tables?.find((table) => table.name === group.table)?.fields ?? []
  const missing = missingInRow(reader, rowForm, columns, indexed.row)
  if (missing !== undefined) return Effect.fail(rowRefusal(reader, group, indexed.index, missing))
  return validateFieldFormats(reader.app, rowForm, indexed.row, reader.lang).pipe(
    Effect.mapError((refused) =>
      rowRefusal(reader, group, indexed.index, {
        column: refused.fieldName,
        message: refused.message,
      })
    )
  )
}

/** A row value as the database's unique rule compares it; nothing for an empty answer. */
const uniqueKeyOf = (value: unknown): string | undefined =>
  isAbsentValue(value) ? undefined : JSON.stringify(value)

/**
 * The first row giving a value another row of the same group already gave to
 * a column the child table takes once: refused naming that row and its
 * question, so the database's own refusal (which names neither) is never the
 * answer. Nothing when every unique column's values differ.
 */
const duplicateRowRefusal = (
  reader: SubmissionReader,
  form: Readonly<Form>,
  group: Readonly<RepeatGroupShape>,
  rows: readonly Readonly<Record<string, unknown>>[]
): Readonly<FormFieldFormatError> | undefined => {
  const columns = reader.app.tables?.find((table) => table.name === group.table)?.fields ?? []
  const uniqueColumns = group.fields.flatMap((field) =>
    columns.some((column) => column.name === field.column && column.unique === true)
      ? [field.column]
      : []
  )
  const duplicate = uniqueColumns
    .flatMap((column) =>
      rows.flatMap((row, index) => {
        const key = uniqueKeyOf(row[column])
        const earlier = rows.slice(0, index).some((other) => uniqueKeyOf(other[column]) === key)
        return key !== undefined && earlier ? [{ column, index }] : []
      })
    )
    .toSorted((left, right) => left.index - right.index)[0]
  if (duplicate === undefined) return undefined
  const label = fieldLabelForReader(reader, rowFormOf(form, group), duplicate.column)
  return rowRefusal(reader, group, duplicate.index, {
    column: duplicate.column,
    message: engineMessageForReader(reader, 'form.takenNamed', label),
  })
}

/** The row count refused: under `minRows`, or over `maxRows`; nothing when it is within them. */
const countRefusal = (
  reader: SubmissionReader,
  group: Readonly<RepeatGroupShape>,
  count: number
): Readonly<FormFieldFormatError> | undefined => {
  const label = translatedForReader(reader, group.label)
  const min = minRowsOf(group)
  const max = maxRowsOf(group)
  if (count > max) {
    return new FormFieldFormatError({
      fieldName: group.name,
      message: engineSentenceForReader(reader, 'form.repeatTooManyNamed', { group: label, max }),
    })
  }
  if (count >= min) return undefined
  const key = min === 1 ? 'form.repeatTooFewOneNamed' : 'form.repeatTooFewNamed'
  return new FormFieldFormatError({
    fieldName: group.name,
    message: engineSentenceForReader(reader, key, { group: label, min }),
  })
}

/**
 * Every group of `form` present in `body` (a group a condition hid was taken
 * out before) checked: its count, then each row. Fails with the first refusal.
 */
export const checkRepeatRows = (
  reader: SubmissionReader,
  form: Readonly<Form>,
  body: Readonly<Record<string, unknown>>,
  options: { readonly groups?: ReadonlySet<string> } = {}
): Effect.Effect<void, FormFieldFormatError> =>
  Effect.forEach(
    repeatGroupsOf(form).filter(
      (group) => options.groups === undefined || options.groups.has(group.name)
    ),
    (group) => {
      const rows = rowsOf(body[group.name])
      const refused = countRefusal(reader, group, rows.length)
      if (refused !== undefined) return Effect.fail(refused)
      const duplicate = () => duplicateRowRefusal(reader, form, group, rows)
      return Effect.forEach(rows, (row, index) => checkRow(reader, form, group, { row, index }), {
        discard: true,
      }).pipe(
        Effect.andThen(() => {
          const refusal = duplicate()
          return refusal === undefined ? Effect.void : Effect.fail(refusal)
        })
      )
    },
    { discard: true }
  ).pipe(Effect.withSpan('forms.check-repeat-rows', { attributes: { form: form.name } }))
