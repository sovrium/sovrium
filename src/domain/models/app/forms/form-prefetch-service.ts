/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The values a fetched record fills a form with (`prefetch.record.fields`):
 * each question its column's value, as text or a list of texts, and a value a
 * choice question does not offer left out rather than refused. A date range
 * asked by a table field is filled by naming its `column` and its `rangeEnd`
 * each to a column of the fetched row, and starts from `{ start, end }`. The
 * shapes are structural, like the rest of the forms helpers.
 */

import { dateTimeQuestionsOf, joinRangeStartingValues } from './form-date-time-answer-service'

/** A form field as this reading needs it. */
interface PrefetchField {
  readonly kind: string
  readonly name?: string
  readonly column?: string
  readonly rangeEnd?: string
  readonly inputType?: string
  readonly options?: ReadonlyArray<{ readonly value: string }>
}

/** The parts of the app this reading needs: the columns of the form's table. */
interface PrefetchApp {
  readonly tables?: ReadonlyArray<{
    readonly name: string
    readonly fields: ReadonlyArray<{
      readonly name: string
      readonly type: string
      readonly options?: unknown
    }>
  }>
}

/** The column types whose value must be one of the column's options. */
const CHOICE_COLUMNS: ReadonlySet<string> = new Set(['single-select', 'multi-select'])

/** A column option's stored value, whichever shape it is written in. */
const optionValueOf = (option: unknown): string =>
  typeof option === 'string' ? option : String((option as { readonly value?: unknown }).value)

/** A fetched value as a control takes it: text, or a list of texts; nothing for anything else. */
const asAnswer = (value: unknown): string | readonly string[] | undefined => {
  if (typeof value === 'string') return value === '' ? undefined : value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value) && value.every((entry) => typeof entry === 'string')) {
    return value as readonly string[]
  }
  return undefined
}

/** The values a field offers, when it offers a fixed set; nothing when any value is taken. */
const offeredOf = (
  field: PrefetchField,
  column: { readonly type: string; readonly options?: unknown } | undefined
): ReadonlySet<string> | undefined => {
  if (field.options !== undefined) return new Set(field.options.map((option) => option.value))
  if (column !== undefined && CHOICE_COLUMNS.has(column.type) && Array.isArray(column.options)) {
    return new Set(column.options.map(optionValueOf))
  }
  return undefined
}

/** The field a `prefetch.record.fields` entry fills: by its answer name, or a range's `rangeEnd`. */
const fieldFilling = (
  fields: ReadonlyArray<PrefetchField>,
  question: string
): PrefetchField | undefined =>
  fields.find(
    (candidate) =>
      (candidate.kind === 'table-field' ? candidate.column : candidate.name) === question ||
      (candidate.kind === 'table-field' && candidate.rangeEnd === question)
  )

/** A range's starting value: its start and its end. */
type RangeStart = { readonly start: string; readonly end: string }

/**
 * Each question of `fields` (question → column of the fetched row) with the
 * row's value, left out when the row holds none or the question does not
 * offer it; a table range's two dates joined into its one answer.
 */
export const offeredPrefetchValues = (
  app: PrefetchApp,
  form: {
    readonly fields: ReadonlyArray<PrefetchField>
    readonly submitTo: { readonly table?: string }
  },
  fields: Readonly<Record<string, string>>,
  row: Readonly<Record<string, unknown>>
): Readonly<Record<string, string | readonly string[] | RangeStart>> => {
  const columns = app.tables?.find((table) => table.name === form.submitTo.table)?.fields ?? []
  const filled = Object.fromEntries(
    Object.entries(fields).flatMap(([question, source]) => {
      const answer = asAnswer(row[source])
      const field = fieldFilling(form.fields, question)
      if (answer === undefined || field === undefined) return []
      const offered = offeredOf(
        field,
        columns.find((column) => column.name === field.column)
      )
      const values = typeof answer === 'string' ? [answer] : answer
      return offered === undefined || values.every((value) => offered.has(value))
        ? [[question, answer] as const]
        : []
    })
  )
  return joinRangeStartingValues(dateTimeQuestionsOf(form.fields, columns), filled)
}
