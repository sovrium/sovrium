/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The value rules EVERY record write obeys, whatever road it came through: a
 * `rich-text` value is stored cleaned by the one canonical sanitizer, an
 * `email` / `url` value is refused when it is not one, a whole-number column
 * (`integer`, `rating`, `progress`) refuses a fraction, a `duration` takes
 * whole seconds or clock text (`1:30`, `0:45:30`), stored as seconds, a
 * `date` takes the day its value names (`date-write-values-validation.ts`),
 * a `datetime` the moment its value names, as its UTC instant
 * (`datetime-write-values-validation.ts`), and a `time` the time of day its
 * value names, as `HH:MM:SS` (`time-write-values-validation.ts`). The JSON of
 * one write, every field and every row together, is held to one bound
 * (`left-out-numbers-write-validation.ts`).
 *
 * WHERE THESE RULES RUN, AND WHY THERE. They run in the write orchestrations
 * (`application/use-cases/tables/record-*-orchestration.ts`) — the one program
 * a single create, a single update, a batch create or update, an upsert, a CSV
 * import, a bulk update from the grid, a hosted form, a form edit link, an
 * automation step, the AI chat and the MCP tools all pass through on their way
 * to the database — and NOT door by door. Run door by door, every new door is
 * one more place to remember them, and a door that forgets them stores a
 * script address in a `url` column and raw markup in a `rich-text` one while
 * the single-record route on the same table refuses or cleans it. A rule that
 * lives where the write lives cannot be skipped by a door that forgets it.
 *
 * A door may still check FORMATS earlier, for the ORDER of its own refusals:
 * the records API's single create and update (and the MCP tools and the bulk
 * update from the grid, which run the same compositions) refuse a malformed
 * address before they store an inline attachment and before the
 * select-option, cardinality and attachment rules answer, and a hosted form
 * answers its own friendlier sentence. Such an early check is an ordering
 * device, never the guarantee — this module is.
 *
 * Only columns the write SUPPLIES are inspected, so a row already holding a
 * legacy value stays editable through its other columns.
 */

import { sanitizeRecordRichText } from '@/domain/kernel/sanitize/html-sanitization'
import {
  findColumnFormatViolations,
  type FormatConstrainedFieldType,
} from './column-formats-validation'
import { findDateValueViolations, normaliseDateDayValues } from './date-write-values-validation'
import {
  findDatetimeValueViolations,
  normaliseDatetimeValues,
} from './datetime-write-values-validation'
import { findLeftOutNumbersViolation, keepsWrittenJson } from './left-out-numbers-write-validation'
import { findTimeValueViolations, normaliseTimeValues } from './time-write-values-validation'

/** Minimal structural shape this module needs from a table's field list. */
type FieldDeclaration = {
  readonly name: string
  readonly type: string
  /** Its column is a plain 32-bit integer (PostgreSQL's `integer`, no type declared for it). */
  readonly int32?: boolean
  /** A `user` field naming several people keeps a list. */
  readonly allowMultiple?: unknown
}

/** A write's values: column name → value. */
type WriteValues = Readonly<Record<string, unknown>>

/** The column types stored as a whole number: a fraction is refused, never rounded. */
export const WHOLE_NUMBER_FIELD_TYPES: ReadonlySet<string> = new Set([
  'integer',
  'rating',
  'progress',
])

/** The sentence refusing a value of a whole-number column that is not one. */
export const wholeNumberMessage = (field: string): string =>
  `Field '${field}' must be a whole number`

/** The values a 32-bit integer column holds. */
export const INT32_MIN = -2_147_483_648
export const INT32_MAX = 2_147_483_647

/** The sentence refusing a value its 32-bit column cannot hold. */
export const int32RangeMessage = (field: string): string =>
  `Field '${field}' must be a whole number from ${INT32_MIN.toLocaleString('en-US')} to ${INT32_MAX.toLocaleString('en-US')}`

/** The sentence refusing a duration that is neither whole seconds nor clock text. */
export const durationMessage = (field: string): string =>
  `Field '${field}' must be a whole number of seconds, or a time such as 1:30`

/** `h:mm` or `h:mm:ss`, any number of hours, minutes and seconds from 00 to 59. */
const CLOCK_TEXT = /^(\d+):([0-5]\d)(?::([0-5]\d))?$/

/**
 * The seconds clock text names: `1:30` is 5400, `0:45:30` is 2730. Two-part
 * text is always hours and minutes. `undefined` for any other text.
 */
export const secondsOfClockText = (text: string): number | undefined => {
  const match = CLOCK_TEXT.exec(text.trim())
  if (match === null) return undefined
  const [, hours = '0', minutes = '0', seconds = '0'] = match
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)
}

/**
 * A value read as a whole number: the number, `'refused'` when it is a
 * fraction or text that is not a number, `undefined` when there is nothing to
 * judge (no value, blank text, or a value of another kind the column's own
 * rules answer).
 */
const wholeNumberOf = (value: unknown): number | 'refused' | undefined => {
  if (typeof value === 'number') return Number.isInteger(value) ? value : 'refused'
  if (typeof value !== 'string' || value.trim() === '') return undefined
  const parsed = Number(value.trim())
  return Number.isInteger(parsed) ? parsed : 'refused'
}

/** A duration value read as seconds: whole seconds, the text of them, or clock text. */
const durationSecondsOf = (value: unknown): number | 'refused' | undefined => {
  const clock = typeof value === 'string' ? secondsOfClockText(value) : undefined
  return clock ?? wholeNumberOf(value)
}

/** One supplied value of a whole-number or duration column, judged. */
type JudgedNumber = {
  readonly field: string
  readonly read: number | 'refused' | undefined
  readonly duration: boolean
  readonly int32: boolean
}

const judgedNumbers = (
  tableFields: readonly FieldDeclaration[],
  values: WriteValues
): readonly JudgedNumber[] =>
  tableFields.flatMap((field): readonly JudgedNumber[] => {
    if (!Object.hasOwn(values, field.name)) return []
    const value = values[field.name]
    const int32 = field.int32 === true
    if (field.type === 'duration') {
      return [{ field: field.name, read: durationSecondsOf(value), duration: true, int32 }]
    }
    return WHOLE_NUMBER_FIELD_TYPES.has(field.type)
      ? [{ field: field.name, read: wholeNumberOf(value), duration: false, int32 }]
      : []
  })

/**
 * The values with every `duration` the write supplies as text of seconds or
 * as clock text replaced by its number of seconds. Every other value, and a
 * duration that is refused, is left as written.
 */
export const normaliseDurationValues = (
  tableFields: readonly FieldDeclaration[],
  values: WriteValues
): Readonly<Record<string, unknown>> => {
  const seconds = judgedNumbers(tableFields, values).flatMap((judged) =>
    judged.duration && typeof judged.read === 'number' && values[judged.field] !== judged.read
      ? [[judged.field, judged.read] as const]
      : []
  )
  return seconds.length === 0 ? values : { ...values, ...Object.fromEntries(seconds) }
}

/** Whether a judged number lies outside the 32-bit column it is written in. */
const pastInt32 = (judged: JudgedNumber): boolean =>
  judged.int32 &&
  typeof judged.read === 'number' &&
  (judged.read < INT32_MIN || judged.read > INT32_MAX)

/**
 * Every whole-number or duration value the write supplies that is not one, or
 * that its 32-bit column cannot hold, in the table's field order, each with
 * its sentence naming the field.
 */
export const findWholeNumberViolations = (
  tableFields: readonly FieldDeclaration[],
  values: WriteValues
): readonly FieldFormatViolation[] =>
  judgedNumbers(tableFields, values).flatMap((judged) => {
    if (pastInt32(judged))
      return [{ field: judged.field, message: int32RangeMessage(judged.field) }]
    if (judged.read !== 'refused') return []
    return [
      {
        field: judged.field,
        message: judged.duration ? durationMessage(judged.field) : wholeNumberMessage(judged.field),
      },
    ]
  })

/**
 * The developer-facing sentence for each format violation, naming the column.
 * The `url` wording is the records API's published answer; `email` mirrors it.
 * A hosted form phrases the same violation for a stranger instead, with its
 * own copy (`submit-form-format-validation.ts`).
 */
export const FIELD_FORMAT_MESSAGES: Readonly<
  Record<FormatConstrainedFieldType, (field: string) => string>
> = {
  url: (field) => `Invalid URL format for field '${field}'`,
  email: (field) => `Invalid email format for field '${field}'`,
}

/** One value a write supplied that breaks its column's format. */
export interface FieldFormatViolation {
  readonly field: string
  readonly message: string
  /** Position of the row in a bulk write, counted from 0. */
  readonly index?: number
}

/** A write's values once cleaned, and every format its values break. */
export interface CheckedWriteValues {
  readonly values: Readonly<Record<string, unknown>>
  readonly violations: readonly FieldFormatViolation[]
}

/**
 * The values with every `rich-text` string the write supplies cleaned by
 * {@link sanitizeRecordRichText}, the sanitizer's record profile: scripts, event handlers and script links go,
 * ordinary formatting stays. Selected by declared field TYPE, so a
 * `long-text` or `single-line-text` value holding angle brackets is left
 * byte-identical.
 */
export const cleanRichTextValues = (
  tableFields: readonly FieldDeclaration[],
  values: WriteValues,
  /** The sanitizer's profile: a record's, unless a hosted form's answer is cleaned (no image). */
  clean: (html: string) => string = sanitizeRecordRichText
): Readonly<Record<string, unknown>> => {
  const richText = new Set(tableFields.filter((f) => f.type === 'rich-text').map((f) => f.name))
  if (!Object.keys(values).some((key) => richText.has(key))) return values
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) =>
      richText.has(key) && typeof value === 'string' ? [key, clean(value)] : [key, value]
    )
  )
}

/** Every format the values break, in the table's field order, each with its sentence. */
export const findFieldFormatViolations = (
  tableFields: readonly FieldDeclaration[],
  values: WriteValues
): readonly FieldFormatViolation[] =>
  findColumnFormatViolations(tableFields, values).map((violation) => ({
    field: violation.field,
    message: FIELD_FORMAT_MESSAGES[violation.type](violation.field),
  }))

/** Every format, whole number, day, moment and time of day the values break, formats first. */
const findValueViolations = (
  tableFields: readonly FieldDeclaration[],
  values: WriteValues,
  instanceZone: string
): readonly FieldFormatViolation[] => [
  ...findFieldFormatViolations(tableFields, values),
  ...findWholeNumberViolations(tableFields, values),
  ...findDateValueViolations(tableFields, values, instanceZone),
  ...findDatetimeValueViolations(tableFields, values),
  ...findTimeValueViolations(tableFields, values),
]

/** The one value, if any, with which a write's JSON passes its bound, counted over all its rows. */
const findJsonViolation = (
  tableFields: readonly FieldDeclaration[],
  rows: readonly WriteValues[]
): readonly (FieldFormatViolation & { readonly index: number })[] => {
  const over = findLeftOutNumbersViolation(tableFields, rows)
  return over === undefined ? [] : [over]
}

/**
 * A write's values cleaned, durations read as seconds, dates as their day,
 * moments as their instant, times of day as `HH:MM:SS`.
 */
export const cleanedValues = (
  tableFields: readonly FieldDeclaration[],
  values: WriteValues,
  instanceZone: string
): Readonly<Record<string, unknown>> =>
  cleanRichTextValues(
    tableFields,
    normaliseTimeValues(
      tableFields,
      normaliseDatetimeValues(
        tableFields,
        normaliseDateDayValues(
          tableFields,
          normaliseDurationValues(tableFields, values),
          instanceZone
        )
      )
    )
  )

/**
 * One write's values: cleaned, durations read as seconds, dates as their day in
 * `instanceZone` (the operator timezone, unless a field names its own), and
 * judged against their columns.
 */
export const checkRecordWriteValues = (
  tableFields: readonly FieldDeclaration[],
  values: WriteValues,
  instanceZone = 'UTC'
): CheckedWriteValues => ({
  values: cleanedValues(tableFields, values, instanceZone),
  violations: [
    ...findValueViolations(tableFields, values, instanceZone),
    ...findJsonViolation(tableFields, [values]).map(({ field, message }) => ({ field, message })),
  ],
})

/**
 * The status a refusal answers with: 400 when every violation is a value its
 * column cannot hold (a fraction, a duration that is not one, a date that
 * names no day, a date and time that names no moment, a time that names no
 * time of day, JSON past its bound), the records API's 422 when any is a
 * malformed format.
 */
export const violationStatus = (
  tableFields: readonly FieldDeclaration[],
  violations: readonly FieldFormatViolation[]
): 400 | 422 => {
  const numeric = new Set(
    tableFields
      .filter(
        (field) =>
          field.type === 'duration' ||
          field.type === 'date' ||
          field.type === 'datetime' ||
          field.type === 'time' ||
          WHOLE_NUMBER_FIELD_TYPES.has(field.type) ||
          keepsWrittenJson(field)
      )
      .map((field) => field.name)
  )
  return violations.every((violation) => numeric.has(violation.field)) ? 400 : 422
}

/** Every value any row of a bulk write breaks, with the row's position; no row is cleaned. */
export const findRowValueViolations = (
  tableFields: readonly FieldDeclaration[],
  rows: readonly WriteValues[],
  instanceZone = 'UTC'
): readonly (FieldFormatViolation & { readonly index: number })[] => [
  ...rows.flatMap((row, index) =>
    findValueViolations(tableFields, row, instanceZone).map((violation) => ({
      ...violation,
      index,
    }))
  ),
  ...findJsonViolation(tableFields, rows),
]

/**
 * A bulk write's rows: each cleaned, and every value any row breaks, carrying
 * the row's position — one broken row refuses the whole batch.
 */
export const checkRecordWriteRows = (
  tableFields: readonly FieldDeclaration[],
  rows: readonly WriteValues[],
  instanceZone = 'UTC'
): {
  readonly rows: readonly Readonly<Record<string, unknown>>[]
  readonly violations: readonly FieldFormatViolation[]
} => ({
  rows: rows.map((row) => cleanedValues(tableFields, row, instanceZone)),
  violations: findRowValueViolations(tableFields, rows, instanceZone),
})
