/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The document a `sheet` field holds, as it is stored: its shape, its size
 * and the summary recorded beside it. Reading a column's value as a document
 * is `sheet-document-read-service.ts`, the one module of the two that loads
 * the schema library; this one imports nothing at run time but the ceilings,
 * so the spreadsheet editor in the browser can use it.
 *
 * A new record stores nothing in the column: an empty column reads as the
 * empty document ({@link emptySheetDocument}), one sheet `sheet1` named
 * `Sheet1` of 1000 rows and 26 columns at version 0.
 *
 * The stored document carries one key a reader never sees, `edits`: the cells
 * each of the last {@link SHEET_EDIT_LOG_SIZE} batches changed. A batch made on
 * an older version is applied on top of a newer one only when none of the
 * batches since touched its cells (`sheet-batch-service.ts`), and that answer
 * is read off the very row the write is conditioned on, never off the history
 * written after the commit. A read serves the document without it; a list
 * serves its summary.
 *
 * Pure: no I/O, no Effect.
 */

import { SHEET_DEFAULT_COLUMNS, SHEET_DEFAULT_ROWS, SHEET_EDIT_LOG_SIZE } from './sheet-ceilings'
import type { SheetDocument } from './sheet-field-document'

export { SHEET_EDIT_LOG_SIZE }

/** The cells one batch changed, by sheet id: A1 addresses or ranges. */
export interface SheetEdit {
  /** The version the batch gave the document. */
  readonly version: number
  /** Whether the batch moved cells or sheets: every batch made before it then conflicts. */
  readonly structural: boolean
  readonly ranges: Readonly<Record<string, readonly string[]>>
}

/** A document as the column holds it: the document, and the edits log readers never see. */
export interface StoredSheetDocument extends SheetDocument {
  readonly edits: readonly SheetEdit[]
}

/** The empty document every new record's `sheet` field reads as. */
export const emptySheetDocument = (): SheetDocument => ({
  version: 0,
  sheets: [
    {
      id: 'sheet1',
      name: 'Sheet1',
      rowCount: SHEET_DEFAULT_ROWS,
      columnCount: SHEET_DEFAULT_COLUMNS,
      cells: {},
    },
  ],
})

/** The column's value as a structure: SQLite hands back the JSON text, PostgreSQL the object. */
export const sheetColumnStructureOf = (raw: unknown): unknown => {
  if (typeof raw !== 'string') return raw
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return undefined
  }
}

/** Whether a column's value is empty: a record never written holds the empty document. */
export const isEmptySheetColumn = (raw: unknown): boolean =>
  raw === null || raw === undefined || raw === ''

/** The bytes a stored document weighs: its JSON text in UTF-8. */
export const storedSheetBytes = (stored: StoredSheetDocument): number =>
  new TextEncoder().encode(JSON.stringify(stored)).length

/**
 * What a cell shows as text: its value; a formula only when the cell has no
 * value at all (no `v` key), which is how a formula is stored until the engine
 * computes it. A stored value, an error value or `null` for a blank result is
 * always shown instead of the formula. Text, never markup.
 */
export const sheetCellText = (
  cell: { readonly v?: unknown; readonly f?: string | undefined } | undefined
): string => {
  if (cell === undefined) return ''
  if (!Object.hasOwn(cell, 'v')) return cell.f ?? ''
  const value = cell.v
  return value === undefined || value === null ? '' : String(value)
}

/** Cells holding a value or a formula, across the document's sheets. */
export const sheetCellCount = (document: SheetDocument): number =>
  document.sheets.reduce((total, sheet) => total + Object.keys(sheet.cells).length, 0)

/** How a list of records shows a sheet field: never a cell. */
export type SheetSummaryValue = Readonly<{
  version: number
  cells: number
  bytes: number
  sheets: readonly Readonly<{ id: string; name: string; cells: number }>[]
}>

/** The names of the `sheet` fields among `fields`. */
export const sheetFieldNamesOf = (
  fields: readonly { readonly name: string; readonly type: string }[]
): readonly string[] => fields.filter((field) => field.type === 'sheet').map((field) => field.name)

/**
 * The engine column holding, for each `sheet` field of a row, the summary
 * recorded at its last batch, keyed by the field's name. It is written in the
 * same conditioned update as the document, so a list reads it without reading
 * the document, and never meets the summary of a document that was not stored.
 * It is no field: no write sets it, no export or payload names it, and the
 * read rules of each sheet field decide who sees that field's summary.
 */
export const SHEET_SUMMARIES_COLUMN = '_sheet_summaries'

/** Whether a table keeps the summaries column: it declares a `sheet` field. */
export const keepsSheetSummaries = (
  table: { readonly fields: readonly { readonly type: string }[] } | undefined
): boolean => (table?.fields ?? []).some((field) => field.type === 'sheet')

/** The summary of the empty document: a record never written lists as it. */
export const emptySheetSummary = (): SheetSummaryValue => ({
  version: 0,
  cells: 0,
  bytes: 0,
  sheets: [{ id: 'sheet1', name: 'Sheet1', cells: 0 }],
})

/**
 * The summary of a stored document a batch computed, recorded beside it;
 * `bytes` is the stored text's weight when the batch already measured it.
 */
export const sheetSummaryOfStored = (
  stored: StoredSheetDocument,
  bytes: number = storedSheetBytes(stored)
): SheetSummaryValue => ({
  version: stored.version,
  cells: sheetCellCount(stored),
  bytes,
  sheets: stored.sheets.map((sheet) => ({
    id: sheet.id,
    name: sheet.name,
    cells: Object.keys(sheet.cells).length,
  })),
})

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0

/** Whether a value has the shape of a sheet summary. */
export const isSheetSummaryValue = (value: unknown): value is SheetSummaryValue => {
  if (typeof value !== 'object' || value === null) return false
  const { version, cells, bytes, sheets } = value as Record<string, unknown>
  return (
    isCount(version) &&
    isCount(cells) &&
    isCount(bytes) &&
    Array.isArray(sheets) &&
    sheets.every(
      (sheet: unknown) =>
        typeof sheet === 'object' &&
        sheet !== null &&
        typeof (sheet as Record<string, unknown>)['id'] === 'string' &&
        typeof (sheet as Record<string, unknown>)['name'] === 'string' &&
        isCount((sheet as Record<string, unknown>)['cells'])
    )
  )
}

/** The summaries column as a structure: SQLite hands back the JSON text, PostgreSQL the object. */
const summariesOf = (raw: unknown): Readonly<Record<string, unknown>> | undefined => {
  const structure = sheetColumnStructureOf(raw)
  return typeof structure === 'object' && structure !== null && !Array.isArray(structure)
    ? (structure as Readonly<Record<string, unknown>>)
    : undefined
}

/** A field as the summaries column needs it: its name, its type and its id. */
type DeclaredField = {
  readonly name: string
  readonly type: string
  readonly id?: number | string | undefined
}

/**
 * The `sheet` fields of a table, each name mapped to the key its summary is
 * recorded under: the field's id, as `String(field.id)`, so a renamed field
 * keeps its summary.
 */
export type SheetFieldKeys = ReadonlyMap<string, string>

/** The sheet fields among `fields`, each name mapped to its summary key. */
export const sheetFieldKeysOf = (fields: readonly DeclaredField[]): SheetFieldKeys =>
  new Map(
    fields.filter((field) => field.type === 'sheet').map((field) => [field.name, String(field.id)])
  )

/** The summary key of the sheet field `field`, when `sheetFields` knows it. */
export const sheetSummaryKeyOf = (
  sheetFields: ReadonlySet<string> | SheetFieldKeys,
  field: string
): string | undefined => ('get' in sheetFields ? sheetFields.get(field) : undefined)

/**
 * The summary recorded under `key` (the field's id) in a stored row, read
 * from the summaries column without reading the document: the empty
 * document's when the field was never written. An entry is looked up as the
 * column's own key, never through what every object inherits.
 */
export const recordedSheetSummaryOf = (
  row: Readonly<Record<string, unknown>>,
  key: string | undefined
): SheetSummaryValue => recordedSheetSummaryEntryOf(row, key) ?? emptySheetSummary()

/**
 * The summary recorded under `key` (the field's id) in a stored row, or
 * `undefined` when the row carries none for it (no summaries column, a field
 * never written, an entry that is not a summary). An entry under an id the
 * table no longer declares as a sheet is never asked for, so it is ignored.
 */
export const recordedSheetSummaryEntryOf = (
  row: Readonly<Record<string, unknown>>,
  key: string | undefined
): SheetSummaryValue | undefined => {
  if (key === undefined) return undefined
  const summaries = summariesOf(row[SHEET_SUMMARIES_COLUMN])
  const recorded =
    summaries !== undefined && Object.hasOwn(summaries, key) ? summaries[key] : undefined
  return isSheetSummaryValue(recorded) ? recorded : undefined
}

/** The `sheet` fields of the table `tableName`, each name mapped to its summary key. */
export const sheetFieldSetOf = (
  tables:
    readonly { readonly name: string; readonly fields: readonly DeclaredField[] }[] | undefined,
  tableName: string
): SheetFieldKeys =>
  sheetFieldKeysOf(tables?.find((table) => table.name === tableName)?.fields ?? [])
