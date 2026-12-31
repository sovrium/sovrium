/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a record value READS in a sentence — the one formatter behind every
 * `$record.<field>` a reader sees, wherever it is filled.
 *
 * The server fills a page's text; the browser fills a record drawer's children,
 * its confirm prompt and a board's cards, from a record it fetched after the
 * page loaded. Both call THIS module, so one value can never read `Mar 14, 2025`
 * on a page and as its raw stored date in the drawer opened from it. Two copies would be
 * two rounding rules.
 *
 * The caller resolves each field ONCE into a {@link RecordTextField} — its
 * format, and whatever the format needs that only the server knows: the zone a
 * date-time is read in, the currency, an option's translated label. That plan is
 * plain data, so the server can hand it to an island as a prop and the island
 * formats with no schema, no translation catalogue and no zone lookup.
 *
 * Effect-free and DOM-free by construction: islands import it.
 */

import { formatDateRecipe, type DateRecipe } from '../../../kernel/format/date-recipe'
import {
  formatDurationValue,
  type DurationDisplayFormat,
  type DurationInputUnit,
} from '../../../kernel/format/duration-format'
import { usableLocale } from '../../../kernel/format/usable-locale'
import { RECORD_TEXT_KEY } from '../pages/substitute-record-vars'
import { formatCellValue, formatDateTimeJoined } from './cell-value-format'
import { checkboxLiteralOf } from './checkbox-literal-service'
import type { CurrencyDisplayOptions } from '../../../kernel/format/currency-format'
import type { ColumnFormat } from '@/domain/models/app/pages/components/component-types/data/table/schema'

/** A field read through one of the grid's column formats (a date, an amount, yes or no). */
interface CellTextField {
  readonly format: ColumnFormat
  readonly currency?: CurrencyDisplayOptions
  /** The IANA zone a date or a date-time is read in. */
  readonly timeZone?: string
  /** A `datetime`'s words between its date and its time, as the server writes them. */
  readonly glue?: string
  /** The unit a `duration` column format reads a number in (seconds on a duration field). */
  readonly durationUnit?: DurationInputUnit
  /**
   * How a date-time reads when its field says so: a `datetime` field's own
   * `format`, `dateFormat` and `timeFormat`, or the clock a `time` reading takes
   * from its `timeFormat` — a recipe the browser can follow as the server does.
   */
  readonly recipe?: DateRecipe
}

/** A `percentage` field: the stored 0–100 value with `%`, at the field's precision. */
interface PercentTextField {
  readonly format: 'percent'
  readonly precision?: number
}

/** An option field: one value (`option`) or a list of them (`options`), each by its label. */
interface OptionTextField {
  readonly format: 'option' | 'options'
  /** Stored value → the label a reader sees, already translated. */
  readonly labels: Readonly<Record<string, string>>
}

/**
 * A `duration` field read by its type, with no column format named: its stored
 * seconds (or interval text) in the field's own clock preset (`1:30`). Named
 * `duration-clock`, not `duration`, because `duration` is also a column format
 * — the compact elapsed readout (`2 min 18 s`) — and the two must not share a
 * discriminant.
 */
interface DurationTextField {
  readonly format: 'duration-clock'
  readonly displayFormat?: DurationDisplayFormat
}

/**
 * A sheet field as text: its sheets' names in tab order, joined by `, `,
 * from its summary or its document; empty for anything else. Never a cell.
 * How a page prints a sheet field it names, and how a CSV or XLSX export
 * writes one.
 */
export const sheetNamesText = (value: unknown): string => {
  // Kept this small on purpose: every list island ships it.
  const sheets = (value as { readonly sheets?: unknown } | null)?.sheets
  return Array.isArray(sheets)
    ? sheets
        .filter((sheet) => typeof sheet?.name === 'string')
        .map((sheet) => sheet.name)
        .join(', ')
    : ''
}

/** A number read in a language whose decimal mark is not a point: its digits as stored. */
interface DecimalTextField {
  readonly format: 'decimal'
  /** The mark written in place of the point (`,` in French). */
  readonly mark: string
}

/** A `sheet` field: its sheets' names, never a cell. */
interface SheetTextField {
  readonly format: 'sheet'
}

/** How one field reads in a sentence. */
export type RecordTextField =
  | CellTextField
  | PercentTextField
  | OptionTextField
  | DurationTextField
  | DecimalTextField
  | SheetTextField

/** The fields of one table that read differently from what is stored, by name. */
export type RecordTextFields = Readonly<Record<string, RecordTextField>>

/**
 * The values a multi-select holds, whatever shape the driver handed back: a list
 * (PostgreSQL), its JSON text (SQLite), or a comma-joined string.
 */
export const listValuesOf = (value: unknown): readonly string[] => {
  if (Array.isArray(value)) return value.map(String)
  const text = String(value).trim()
  if (text.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(text)
      if (Array.isArray(parsed)) return parsed.map(String)
    } catch {
      // Not JSON after all: read it as a comma-joined list below.
    }
  }
  const bare = text.startsWith('{') && text.endsWith('}') ? text.slice(1, -1) : text
  return bare
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
}

/** A stored checkbox as a boolean, through the one checkbox reading. */
const isChecked = (value: unknown): boolean => checkboxLiteralOf(value) === true

const formatPercent = (value: unknown, precision: number | undefined, locale: string): string => {
  const num = Number(value)
  if (typeof value === 'boolean' || Number.isNaN(num)) return String(value)
  const digits = precision ?? 0
  return new Intl.NumberFormat(locale, {
    style: 'percent',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(num / 100)
}

const formatOptions = (
  value: unknown,
  labels: Readonly<Record<string, string>>,
  locale: string
): string =>
  new Intl.ListFormat(locale, { type: 'conjunction', style: 'long' }).format(
    listValuesOf(value).map((entry) => labels[entry] ?? entry)
  )

/**
 * A number printed as stored, its point replaced by `mark`: every digit kept,
 * nothing rounded, no thousands grouped (`1200.50` reads `1200,50`).
 */
export const withDecimalMark = (value: unknown, mark: string): string =>
  String(value).replace('.', mark)

/** An option field's value or values, each by its label. */
const formatLabelled = (value: unknown, field: OptionTextField, tag: string): string =>
  field.format === 'options'
    ? formatOptions(value, field.labels, tag)
    : (field.labels[String(value)] ?? String(value))

/** A value through a grid column format; a checkbox is read as a boolean first. */
const formatCell = (
  value: unknown,
  field: CellTextField,
  tag: string,
  now: Readonly<Date>
): string => {
  if (field.recipe !== undefined) return formatDateRecipe(value, field.recipe, tag, field.timeZone)
  return field.format === 'datetime' && field.glue !== undefined
    ? formatDateTimeJoined(value, tag, field.glue, field.timeZone)
    : formatCellValue(field.format === 'yes-no' ? isChecked(value) : value, field.format, tag, {
        ...(field.currency === undefined ? {} : { currency: field.currency }),
        ...(field.timeZone === undefined ? {} : { timeZone: field.timeZone }),
        now,
        ...(field.durationUnit === undefined ? {} : { durationUnit: field.durationUnit }),
      })
}

/**
 * One value as it reads in a sentence, in `locale`. `now` is the instant a short
 * date reads "this year" at — the server passes its own clock, a browser its own.
 */
export const formatRecordText = (
  value: unknown,
  field: RecordTextField,
  locale: string,
  now: Readonly<Date>
): string => {
  if (value === undefined || value === null) return ''
  if (field.format === 'sheet') return sheetNamesText(value)
  if (field.format === 'decimal') return withDecimalMark(value, field.mark)
  const tag = usableLocale(locale)
  if (field.format === 'percent') return formatPercent(value, field.precision, tag)
  if (field.format === 'duration-clock') {
    return formatDurationValue(value, field.displayFormat) ?? String(value)
  }
  return 'labels' in field ? formatLabelled(value, field, tag) : formatCell(value, field, tag, now)
}

/**
 * Every value of `record` that reads differently from what is stored, as text,
 * by field name. A `null` or absent value carries no text: it prints nothing
 * either way.
 */
export const recordTextOf = (
  record: Readonly<Record<string, unknown>>,
  fields: RecordTextFields,
  locale: string,
  now: Readonly<Date>
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(fields).flatMap(([name, field]) => {
      const value = record[name]
      return value === undefined || value === null
        ? []
        : [[name, formatRecordText(value, field, locale, now)] as const]
    })
  )

/**
 * `record` carrying its formatted text under {@link RECORD_TEXT_KEY}, the map a
 * TEXT site prints (`withRecordText`) and an address site never reads. Text the
 * record already carries is kept; the record is returned unchanged when no field
 * of it reads differently from what is stored.
 */
export const withRecordTextFields = (
  record: Readonly<Record<string, unknown>>,
  fields: RecordTextFields | undefined,
  locale: string,
  now: Readonly<Date>
): Readonly<Record<string, unknown>> => {
  const text = fields === undefined ? {} : recordTextOf(record, fields, locale, now)
  if (Object.keys(text).length === 0) return record
  const carried = record[RECORD_TEXT_KEY]
  const kept = typeof carried === 'object' && carried !== null ? carried : {}
  return { ...record, [RECORD_TEXT_KEY]: { ...kept, ...text } }
}

/** An ISO 8601 instant, as an endpoint publishes one: `YYYY-MM-DDThh:mm:ss.sssZ`. */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})$/

/** An ISO 8601 calendar date with no time: `YYYY-MM-DD`. */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/**
 * How the dates of a record WITHOUT a table read in a sentence: every top-level
 * value spelled as an ISO instant reads as a date and time in `timeZone`, and
 * every ISO calendar date as a date.
 *
 * A system endpoint publishes facts, and a date is published as ISO so a caller
 * can sort and parse it. A page printing that string verbatim put
 * a raw ISO stamp in front of an operator; a table-backed record has
 * its field types to read, a system record has only the shape of its values,
 * and an ISO stamp is unambiguous about what it is. A calendar date is read in
 * UTC, which is where its midnight was written, so no zone moves its day.
 */
export const isoDateTextFieldsOf = (
  record: Readonly<Record<string, unknown>>,
  timeZone: string
): RecordTextFields =>
  Object.fromEntries(
    Object.entries(record).flatMap(
      ([name, value]): readonly (readonly [string, RecordTextField])[] => {
        if (typeof value !== 'string') return []
        if (ISO_INSTANT.test(value)) return [[name, { format: 'datetime', timeZone }]]
        if (ISO_DATE.test(value)) return [[name, { format: 'long-date', timeZone: 'UTC' }]]
        return []
      }
    )
  )
