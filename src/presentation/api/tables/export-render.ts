/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One export's rows written as a file: CSV, JSON or an Excel workbook. Every
 * format writes the same columns, in the same order, from the same rows
 * (`readExportRows`), so a CSV and a workbook of one read differ only in how
 * a cell is typed.
 *
 * A CSV cell whose text a spreadsheet would run as a formula (`=`, `+`, `-`,
 * `@`, a tab or a carriage return first) is neutralised by the one escaper
 * every CSV the engine writes goes through (`escapeCsvCell`). A workbook
 * stores text as shared strings, which a spreadsheet never evaluates.
 */

import { buildXlsx } from '@/application/use-cases/automations/action-handlers/file/xlsx-write'
import { escapeCsvCell } from '@/domain/kernel/format/csv-format'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { sheetNamesText } from '@/domain/models/app/tables/record-text-service'
import {
  DATE_FIELD_TYPES,
  DATETIME_FIELD_TYPES,
  NUMBER_FIELD_TYPES,
} from '@/domain/models/app/tables/stored-value-service'
import {
  csvCellValue,
  jsonExportRow,
  orderExportColumns,
  relationshipFieldNames,
  type ExportRecord,
} from './export-cells'
import { csvColumnsOf, languageCellValue, type CsvColumn } from './export-language-columns'
import type { ExportRows } from './export-read'
import type { Table } from '@/domain/models/app'

/**
 * Attachment columns whose read-path value is enriched: the records program
 * promotes a bare storage key into `{ key, signedUrl, ... }` and a key list
 * into an array of those.
 */
const ATTACHMENT_FIELD_TYPES: ReadonlySet<string> = new Set([
  'attachment',
  'single-attachment',
  'multiple-attachments',
])

/** The sheet fields, written as their sheets' names. */
const SHEET_FIELD_TYPES: ReadonlySet<string> = new Set(['sheet'])

/** Names of the table's fields whose type is in `types`. */
const fieldNamesOfType = (table: Table, types: ReadonlySet<string>): ReadonlySet<string> =>
  new Set(table.fields.filter((f) => types.has(f.type)).map((f) => f.name))

/** The file name an export is offered under: the table's database name and today's date. */
export const exportFileName = (table: Table, extension: string): string =>
  `${sanitizeTableName(table.name)}-${new Date().toISOString().slice(0, 10)}.${extension}`

/**
 * The export's columns, in order. Columns come from EVERY record, never one:
 * a lookup left out of the first row (its linked record hidden from this
 * reader) must not drop the column for the rows that carry it. A readable
 * field the request named keeps its column even when no row carries a value.
 * A column the reader may not read has no place, even named.
 */
export const exportColumnsOf = (rows: ExportRows): readonly CsvColumn[] => {
  const { records, tableFieldNames, withheld, visibleFields, languages } = rows
  // A row rule admitting no row answers the reader's whole header, so a tool
  // that reads a file's shape from its first line still finds every column.
  if (rows.admitsNoRow) return csvColumnsOf(tableFieldNames, languages)
  const present = [...new Set(records.flatMap((record) => Object.keys(record.fields)))].filter(
    (f) => !withheld.has(f)
  )
  const named = new Set((visibleFields ?? []).filter((f) => !withheld.has(f)))
  const all =
    tableFieldNames.length > 0
      ? [
          ...tableFieldNames.filter((f) => present.includes(f) || named.has(f)),
          ...present.filter((f) => !tableFieldNames.includes(f)),
        ]
      : present
  return csvColumnsOf(orderExportColumns(all, tableFieldNames, visibleFields), languages)
}

/** How one cell is read: a link to many records as their names, any other value raw. */
const cellReader = (table: Table) => {
  const opts = {
    attachments: fieldNamesOfType(table, ATTACHMENT_FIELD_TYPES),
    links: relationshipFieldNames(table),
  }
  const sheets = fieldNamesOfType(table, SHEET_FIELD_TYPES)
  return (record: ExportRecord, column: CsvColumn): unknown => {
    // A sheet is written as its sheets' names, never its cells.
    if (sheets.has(column.field)) return sheetNamesText(record.fields[column.field])
    const value = csvCellValue(record, column.field, opts)
    return column.language === undefined ? value : languageCellValue(value, column.language)
  }
}

/**
 * The CSV file's lines, header first, each ending with a line feed, produced
 * one at a time: a caller that stops early (a file past its bound) never
 * writes the rest.
 */
export function* csvLineStream(rows: ExportRows): Generator<string, void, undefined> {
  const columns = exportColumnsOf(rows)
  const numbers = fieldNamesOfType(rows.table, NUMBER_FIELD_TYPES)
  const cell = cellReader(rows.table)
  yield `${columns.map((column) => escapeCsvCell(column.header)).join(',')}\n`
  for (const record of rows.records) {
    yield columns
      .map((column) => escapeCsvCell(cell(record, column), { numeric: numbers.has(column.field) }))
      .join(',') + '\n'
  }
}

/** The CSV file's lines, header first, each ending with a line feed. */
export const csvLines = (rows: ExportRows): readonly string[] => [...csvLineStream(rows)]

/**
 * The bytes of `lines` as one UTF-8 file, or `undefined` as soon as they pass
 * `maxBytes`. Linear in the file: each line is encoded once into its own
 * chunk, the chunks are joined once into a buffer of their total size, and
 * nothing is copied per line, so at its peak it holds the chunks and the file,
 * about twice the bound.
 */
export const boundedUtf8 = (lines: Iterable<string>, maxBytes: number): Uint8Array | undefined => {
  const encoder = new TextEncoder()
  const written = { size: 0, over: false }
  function* withinBound(): Generator<Uint8Array, void, undefined> {
    for (const line of lines) {
      const chunk = encoder.encode(line)
      written.size += chunk.length
      if (written.size > maxBytes) {
        written.over = true
        return
      }
      yield chunk
    }
  }
  const chunks = Array.from(withinBound())
  if (written.over) return undefined
  const file = new Uint8Array(written.size)
  let offset = 0
  for (const chunk of chunks) {
    file.set(chunk, offset)
    offset += chunk.length
  }
  return file
}

/** The whole CSV file. */
export const csvText = (rows: ExportRows): string => csvLines(rows).join('')

/** The JSON export: each record named by its id, then its readable fields. */
export const jsonText = (rows: ExportRows): string =>
  JSON.stringify(
    rows.records.map((record) =>
      jsonExportRow(record, {
        attachments: fieldNamesOfType(rows.table, ATTACHMENT_FIELD_TYPES),
        visibleFields: rows.visibleFields,
        withheld: rows.withheld,
      })
    ),
    undefined,
    2
  )

/** A day `YYYY-MM-DD` (or an instant) as a Date, else `undefined`. */
const asDate = (value: unknown): Date | undefined => {
  if (value instanceof Date) return value
  if (typeof value !== 'string' || value === '') return undefined
  const parsed = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00Z` : value)
  return Number.isFinite(parsed.getTime()) ? parsed : undefined
}

/** A value no column type claims, as a workbook cell: scalars as they are, lists joined. */
const plainCell = (value: unknown): unknown => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value)
  if (typeof value === 'string' || typeof value === 'boolean') return value
  return Array.isArray(value) ? value.map((item) => String(item)).join(', ') : JSON.stringify(value)
}

/** One workbook cell: numbers as numbers, days and instants as dates, the rest as text. */
const workbookValue = (value: unknown, kind: 'number' | 'date' | 'other'): unknown => {
  if (value === null || value === undefined) return undefined
  if (kind === 'number' && value !== '' && Number.isFinite(Number(value))) return Number(value)
  if (kind === 'date') return asDate(value) ?? String(value)
  return plainCell(value)
}

/** The workbook's header and rows, one sheet, typed as {@link workbookValue} says. */
export const workbookGrid = (
  rows: ExportRows
): { readonly header: readonly string[]; readonly cells: readonly (readonly unknown[])[] } => {
  const columns = exportColumnsOf(rows)
  const numbers = fieldNamesOfType(rows.table, NUMBER_FIELD_TYPES)
  const dates = new Set([
    ...fieldNamesOfType(rows.table, DATE_FIELD_TYPES),
    ...fieldNamesOfType(rows.table, DATETIME_FIELD_TYPES),
  ])
  const cell = cellReader(rows.table)
  const kindOf = (column: CsvColumn): 'number' | 'date' | 'other' => {
    if (column.language !== undefined) return 'other'
    if (numbers.has(column.field)) return 'number'
    return dates.has(column.field) ? 'date' : 'other'
  }
  return {
    header: columns.map((column) => column.header),
    cells: rows.records.map((record) =>
      columns.map((column) => workbookValue(cell(record, column), kindOf(column)))
    ),
  }
}

/** The workbook of one export: one sheet named after the table. */
export const workbookBytes = (rows: ExportRows): Uint8Array => {
  const { header, cells } = workbookGrid(rows)
  const built = buildXlsx([
    { name: sanitizeTableName(rows.table.name).slice(0, 31), header, rows: cells },
  ])
  // Every value is typed above into the writer's subset, so a refusal cannot happen;
  // an empty workbook is answered rather than a crash should one ever.
  return built.ok ? built.bytes : new Uint8Array()
}

export const CSV_CONTENT_TYPE = 'text/csv; charset=utf-8'
export const XLSX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
