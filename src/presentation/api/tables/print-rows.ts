/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One reader's export, read as the print document draws it: each column
 * headed by its field's label, each value as a page reads it
 * (`formatRecordValue`: currency, dates in the operator's zone, select
 * labels, a checkbox as Yes or No), a link to records as their display names,
 * an attachment as its file names, a rich text as the markup the record
 * sanitizer keeps, images removed. The columns are the export's own
 * (`exportColumnsOf`), so a field the reader may not read has no column, and a
 * masked value prints its mask.
 */

import { withAuthorshipStamps } from '@/application/use-cases/tables/relationship-display-fields'
import { formatZonedDate, MONTH_DAY, YEAR } from '@/domain/kernel/format/day-relative-time'
import { escapeHtmlText } from '@/domain/kernel/sanitize/html-escaping'
import { stripHtmlToText } from '@/domain/kernel/sanitize/html-sanitization'
import { PRINT_MAX_BYTES, PRINT_MAX_CELL_BYTES } from '@/domain/models/api/tables/print'
import { matchDeclaredLanguage } from '@/domain/models/app/languages/declared-language-match-service'
import { resolveTranslationPattern } from '@/domain/models/app/languages/translation-resolver'
import { parseSovriumTimezone } from '@/domain/models/process-env/timezone'
import {
  printableRichText,
  type PrintCell,
  type PrintRows,
} from '@/presentation/render/page/print-document'
import { renderNow } from '@/presentation/render/page/render-clock'
import { formatRecordValue, storedValueText } from '@/presentation/render/props/record-value-format'
import { csvCellValue, relationshipFieldNames, type ExportRecord } from './export-cells'
import { languageCellValue, type CsvColumn } from './export-language-columns'
import { exportColumnsOf } from './export-render'
import type { ExportRows } from './export-read'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'
import type { App } from '@/domain/models/app'

/** The page language a print is drawn in, and the locale its values are written in. */
export interface PrintLanguage {
  readonly lang: string
  readonly locale: string
}

const ATTACHMENT_TYPES: ReadonlySet<string> = new Set([
  'attachment',
  'single-attachment',
  'multiple-attachments',
])

/** The field types whose value is an id the export names in `_display`: links and people. */
const NAMED_TYPES: ReadonlySet<string> = new Set([
  'relationship',
  'user',
  'created-by',
  'updated-by',
])

/**
 * The display value the export carries for a field, as a list (`_display[field]`:
 * one name, or several), or `undefined` when it carries none.
 */
const displayNamesOf = (record: ExportRecord, field: string): readonly string[] | undefined => {
  const display = record._display
  if (typeof display !== 'object' || display === null) return undefined
  const names = (display as Readonly<Record<string, unknown>>)[field]
  if (typeof names === 'string') return [names]
  return Array.isArray(names) && names.length > 0 && names.every((name) => typeof name === 'string')
    ? (names as readonly string[])
    : undefined
}

/** A tag `Intl` accepts, else `undefined`. */
const canonicalLocale = (tag: string): string | undefined => {
  try {
    return Intl.getCanonicalLocales(tag)[0]
  } catch {
    return undefined
  }
}

/**
 * The language a print asks for, among the app's: a declared code, then a
 * declared locale (in any case), then the primary subtag of either
 * (`matchDeclaredLanguage`), else the app's default. An app that declares no languages
 * prints in the language asked for when `Intl` knows it, else English.
 */
export const printLanguageOf = (app: App, asked: string | undefined): PrintLanguage => {
  const { languages } = app
  if (languages === undefined) {
    const lang = (asked === undefined ? undefined : canonicalLocale(asked)) ?? 'en'
    return { lang, locale: lang }
  }
  const declared =
    matchDeclaredLanguage(asked, languages) ??
    languages.supported.find((language) => language.code === languages.default)
  const lang = declared?.code ?? languages.default
  return { lang, locale: canonicalLocale(declared?.locale ?? lang) ?? 'en' }
}

/** The date of printing, in the page's language and the operator's zone. */
export const printedOnText = (locale: string, env: ProcessEnvShape): string =>
  new Intl.DateTimeFormat(locale, {
    dateStyle: 'long',
    timeZone: parseSovriumTimezone(env).zoneId,
  }).format(renderNow())

/** The file name an attachment item prints as: its name, else its storage key's last segment. */
const fileNameOf = (item: unknown): string => {
  if (typeof item === 'string') return item.split('/').at(-1) ?? item
  if (typeof item !== 'object' || item === null) return ''
  const { filename, name, key } = item as Readonly<Record<string, unknown>>
  const named = [filename, name].find((value) => typeof value === 'string' && value !== '')
  return typeof named === 'string' ? named : fileNameOf(key)
}

/** The raw value a record holds for a column, its display envelope unwrapped. */
const rawValueOf = (record: ExportRecord, field: string): unknown => {
  const held = record.fields[field]
  return held !== null && typeof held === 'object' && 'value' in held
    ? (held as { readonly value: unknown }).value
    : held
}

/** The keys a date field reads by beyond its type: one of them leaves the date as the page prints it. */
const DATE_READING_KEYS = ['format', 'dateFormat', 'weekday', 'includeTime'] as const

/**
 * Whether a field is a plain date, which a page prints as its short date. A
 * page leaves the year out of a date in the current year; paper outlives the
 * year, so the print document always writes it.
 */
const isPlainDate = (field: Readonly<Record<string, unknown>> | undefined): boolean =>
  field?.['type'] === 'date' && DATE_READING_KEYS.every((key) => field[key] === undefined)

/** How one cell of one table reads: a function of the record and the column. */
const cellReader = (app: App, rows: ExportRows, language: PrintLanguage) => {
  const { table } = rows
  const links = relationshipFieldNames(table)
  const noAttachments = { attachments: new Set<string>(), links }
  const typeOf = new Map(table.fields.map((field) => [field.name, field.type]))
  const plainDates = new Set(
    table.fields
      .filter((field) => isPlainDate(field as Readonly<Record<string, unknown>>))
      .map((field) => field.name)
  )
  const binding = (fieldName: string) => ({
    table,
    fieldName,
    locale: language.locale,
    languages: app.languages,
    tables: app.tables,
  })
  const listed = (value: unknown): PrintCell => ({ text: storedValueText(value, language.locale) })
  /** A value whose type prints it otherwise than as a page formats it, or `undefined`. */
  const special = (
    record: ExportRecord,
    column: CsvColumn,
    raw: unknown
  ): PrintCell | undefined => {
    const type = typeOf.get(column.field)
    if (column.language !== undefined) return { text: languageCellValue(raw, column.language) }
    // A link or a person prints the names the export carries, its ids only when it carries none.
    if (type !== undefined && NAMED_TYPES.has(type)) {
      const names = displayNamesOf(record, column.field)
      return names === undefined ? undefined : listed(names)
    }
    if (type !== undefined && ATTACHMENT_TYPES.has(type)) {
      return listed((Array.isArray(raw) ? raw : [raw]).map(fileNameOf))
    }
    // A day is stored without a zone, so it is read at UTC, as a page reads it.
    if (plainDates.has(column.field))
      return { text: formatZonedDate(raw, language.locale, { ...MONTH_DAY, ...YEAR }, 'UTC') }
    return type === 'rich-text' ? { html: printableRichText(String(raw)) } : undefined
  }
  return (record: ExportRecord, column: CsvColumn): PrintCell => {
    // A system column (`id`, `createdAt`) is read off the record's envelope.
    if (!(column.field in record.fields))
      return listed(csvCellValue(record, column.field, noAttachments))
    const raw = rawValueOf(record, column.field)
    if (raw === null || raw === undefined || raw === '') return { text: '' }
    return (
      special(record, column, raw) ?? {
        text:
          formatRecordValue(raw, binding(column.field)) ?? storedValueText(raw, language.locale),
      }
    )
  }
}

/** A column's heading: its field's label (a `$t:` key resolved), else its name. */
const headingOf = (app: App, rows: ExportRows, column: CsvColumn, lang: string): string => {
  const field = rows.table.fields.find((candidate) => candidate.name === column.field)
  const label = resolveTranslationPattern(field?.label ?? column.field, lang, app.languages)
  return column.language === undefined ? label : `${label} (${column.language})`
}

/**
 * The export with each record's authorship stamps back under their fields: the
 * records program lifts `created_by` and `updated_by` out of `fields`, and puts
 * them at the record's root only when the reader may read their field, so a
 * `created-by` or `updated-by` field the table declares prints as a column, its
 * person named from `_display`.
 */
const withStampedFields = (rows: ExportRows): ExportRows => {
  const declared = new Set(rows.table.fields.map((field) => field.name))
  return {
    ...rows,
    records: rows.records.map((record) => ({
      ...record,
      fields: Object.fromEntries(
        Object.entries(
          withAuthorshipStamps(record as Parameters<typeof withAuthorshipStamps>[0])
        ).filter(([name]) => name in record.fields || declared.has(name))
      ),
    })),
  }
}

/** The UTF-8 bytes a cell draws: its text once escaped for HTML, or its kept markup. */
export const cellBytes = (cell: PrintCell): number =>
  Buffer.byteLength('html' in cell ? cell.html : escapeHtmlText(cell.text))

/** The bytes one row's cells draw. */
const rowBytes = (cells: readonly PrintCell[]): number =>
  cells.reduce((sum, cell) => sum + cellBytes(cell), 0)

/**
 * The longest start of `text` whose escaped UTF-8 stays within `maxBytes`,
 * cut between two characters: never inside a UTF-8 sequence, and never inside
 * an entity, since the text is escaped only once it is cut.
 */
const textWithinBytes = (text: string, maxBytes: number): string => {
  let size = 0
  let end = 0
  for (const char of text) {
    size += Buffer.byteLength(escapeHtmlText(char))
    if (size > maxBytes) break
    end += char.length
  }
  return text.slice(0, end)
}

/**
 * One cell as the document draws it: kept whole while its drawn content stays
 * within `maxBytes`; past it, a text is cut and ends with `cutWords`, and a
 * rich text prints as its plain text, cut the same way. A cell of exactly
 * `maxBytes` is not cut.
 */
export const boundedCell = (cell: PrintCell, maxBytes: number, cutWords: string): PrintCell => {
  if (cellBytes(cell) <= maxBytes) return cell
  const text = 'html' in cell ? stripHtmlToText(cell.html) : cell.text
  if (Buffer.byteLength(escapeHtmlText(text)) <= maxBytes) return { text }
  const room = maxBytes - Buffer.byteLength(escapeHtmlText(cutWords))
  return { text: `${textWithinBytes(text, Math.max(room, 0))}${cutWords}` }
}

/**
 * The records formatted in order, until the next one would take the drawn
 * cells past `maxBytes`: that row and every later one are left out, and none
 * of them is formatted. The first row is always kept, whatever its size, so a
 * document holding rows never prints none. Deterministic: the same records
 * always stop at the same row.
 */
export const formatWithinBytes = <R>(
  records: readonly R[],
  format: (record: R) => readonly PrintCell[],
  maxBytes: number
): readonly (readonly PrintCell[])[] => {
  const from = (index: number, total: number): readonly (readonly PrintCell[])[] => {
    const record = records[index]
    if (record === undefined) return []
    const cells = format(record)
    const next = total + rowBytes(cells)
    return next > maxBytes && index > 0 ? [] : [cells, ...from(index + 1, next)]
  }
  return from(0, 0)
}

/**
 * One reader's export as the print document draws it, under `title`, a cut
 * cell ending with `cutWords`, dated in the zone `env` names.
 */
export const printRowsOf = (
  app: App,
  read: ExportRows,
  language: PrintLanguage,
  setup: { readonly title: string; readonly cutWords: string; readonly env: ProcessEnvShape }
): PrintRows => {
  const { title, cutWords, env } = setup
  const rows = withStampedFields(read)
  const columns = exportColumnsOf(rows)
  const cell = cellReader(app, rows, language)
  const printed = formatWithinBytes(
    rows.records,
    (record) =>
      columns.map((column) => boundedCell(cell(record, column), PRINT_MAX_CELL_BYTES, cutWords)),
    PRINT_MAX_BYTES
  )
  return {
    lang: language.lang,
    locale: language.locale,
    title,
    printedOn: printedOnText(language.locale, env),
    columns: columns.map((column) => headingOf(app, rows, column, language.lang)),
    rows: printed,
    matched: rows.matched ?? rows.records.length,
    // Cut by the row bound of the read, or by the byte bound here.
    truncated: rows.truncated || printed.length < rows.records.length,
  }
}
