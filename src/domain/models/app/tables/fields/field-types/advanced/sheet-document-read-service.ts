/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A column's value read as a sheet document, and everything that reads one.
 *
 * An empty column reads as the empty document. Any other value that does not
 * read as a document is unreadable, and every road that meets it fails
 * closed: a read serves `null`, a batch is refused. This is the one module of
 * the document's that decodes with the schema library; the server reads
 * through it, and the spreadsheet editor in the browser never loads it.
 *
 * Pure: no I/O, no Effect.
 */

import { Schema } from 'effect'
import {
  emptySheetDocument,
  isEmptySheetColumn,
  isSheetSummaryValue,
  recordedSheetSummaryEntryOf,
  SHEET_SUMMARIES_COLUMN,
  sheetSummaryKeyOf,
  sheetCellCount,
  sheetColumnStructureOf,
  storedSheetBytes,
  type SheetEdit,
  type SheetFieldKeys,
  type SheetSummaryValue,
  type StoredSheetDocument,
} from './sheet-document-service'
import { SheetDocumentSchema, type SheetDocument } from './sheet-field-document'

const decodeDocument = Schema.decodeUnknownOption(SheetDocumentSchema)

const isEdit = (value: unknown): value is SheetEdit => {
  if (typeof value !== 'object' || value === null) return false
  const { version, structural, ranges } = value as Record<string, unknown>
  return (
    typeof version === 'number' &&
    typeof structural === 'boolean' &&
    typeof ranges === 'object' &&
    ranges !== null &&
    Object.values(ranges).every(
      (list) => Array.isArray(list) && list.every((entry) => typeof entry === 'string')
    )
  )
}

/**
 * The stored document of a column's value, with its edits log. An empty
 * column reads as the empty document; a value that does not read as a
 * document is unreadable (`undefined`), never the empty document: served as
 * one, it would answer every batch with a conflict, or let a batch made on
 * version 0 overwrite what is stored.
 */
export const readStoredSheetDocument = (raw: unknown): StoredSheetDocument | undefined => {
  if (isEmptySheetColumn(raw)) return { ...emptySheetDocument(), edits: [] }
  const structure = sheetColumnStructureOf(raw)
  const decoded = decodeDocument(structure)
  if (decoded._tag === 'None') return undefined
  const logged = (structure as { readonly edits?: unknown }).edits
  const edits = Array.isArray(logged) ? logged.filter(isEdit) : []
  const { version, sheets, settings } = decoded.value
  return { version, sheets, ...(settings === undefined ? {} : { settings }), edits }
}

/** Whether a column's value does not read as a document (an empty column does). */
export const isUnreadableSheetValue = (raw: unknown): boolean =>
  readStoredSheetDocument(raw) === undefined

/**
 * The document a reader is served: the stored one without its edits log, or
 * `null` when the stored value does not read as a document.
 */
export const servedSheetDocument = (raw: unknown): SheetDocument | null => {
  const stored = readStoredSheetDocument(raw)
  // eslint-disable-next-line unicorn/no-null -- an unreadable document is served as JSON null
  if (stored === undefined) return null
  const { version, sheets, settings } = stored
  return { version, sheets, ...(settings === undefined ? {} : { settings }) }
}

/** The summary of a column's value: the version, the counts, the stored size and the sheets; `null` when unreadable. */
export const sheetSummaryOf = (raw: unknown): SheetSummaryValue | null => {
  const stored = readStoredSheetDocument(raw)
  // eslint-disable-next-line unicorn/no-null -- an unreadable document has no summary
  if (stored === undefined) return null
  const bytes =
    typeof raw === 'string' ? new TextEncoder().encode(raw).length : storedSheetBytes(stored)
  return {
    version: stored.version,
    cells: sheetCellCount(stored),
    bytes: isEmptySheetColumn(raw) ? 0 : bytes,
    sheets: stored.sheets.map((sheet) => ({
      id: sheet.id,
      name: sheet.name,
      cells: Object.keys(sheet.cells).length,
    })),
  }
}

/**
 * A sheet field's value as a list shows it: a summary already read from the
 * summaries column stays as it is; a document read whole is summarised.
 */
export const listedSheetSummaryOf = (value: unknown): SheetSummaryValue | null =>
  isSheetSummaryValue(value) ? value : sheetSummaryOf(value)

/** Whether a history value is a batch's own record of itself: its operations and versions. */
const isBatchRecord = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && Object.hasOwn(value, 'operations')

/**
 * The version a stored row's sheet field is at: the one recorded beside the
 * document when there is one, else the document's own, 0 for an empty column
 * or a value that is not a document.
 */
const sheetVersionOf = (
  row: Readonly<Record<string, unknown>>,
  field: string,
  key: string | undefined
): number => {
  const recorded = recordedSheetSummaryEntryOf(row, key)
  if (recorded !== undefined) return recorded.version
  return readStoredSheetDocument(row[field])?.version ?? 0
}

/** The sheet fields a payload names: their names, or each name mapped to its summary key. */
type SheetFields = ReadonlySet<string> | SheetFieldKeys

/**
 * A row as a history entry that is not a batch's own holds it (a create, an
 * update through the records API, a deletion, a restoration, a permanent
 * deletion): each sheet field it holds as `{ version }`, never a cell, the
 * document or the edits log. A batch's own record of itself is kept as it is.
 */
export const withSheetsAsVersions = (
  row: Readonly<Record<string, unknown>>,
  sheetFields: SheetFields
): Readonly<Record<string, unknown>> => {
  const held = Object.keys(row).filter(
    (field) => sheetFields.has(field) && !isBatchRecord(row[field])
  )
  if (held.length === 0) return row
  return {
    ...row,
    ...Object.fromEntries(
      held.map((field) => [
        field,
        { version: sheetVersionOf(row, field, sheetSummaryKeyOf(sheetFields, field)) },
      ])
    ),
  }
}

/**
 * The summary of each sheet field a row holds, as a payload carries it (an
 * automation's trigger, a webhook, a realtime update): the one recorded beside
 * the document when the row carries the summaries column, else the document's
 * own; `null` for a value that is not a document. Never a cell, never the
 * server's log of recent edits.
 */
export const sheetSummariesOfRow = (
  row: Readonly<Record<string, unknown>>,
  sheetFields: SheetFields
): Readonly<Record<string, SheetSummaryValue | null>> =>
  Object.fromEntries(
    Object.keys(row)
      .filter((field) => sheetFields.has(field))
      .map((field) => [
        field,
        recordedSheetSummaryEntryOf(row, sheetSummaryKeyOf(sheetFields, field)) ??
          listedSheetSummaryOf(row[field]),
      ])
  )

/** A row with each sheet field it holds as its summary, and no summaries column. */
export const withSheetsAsSummaries = (
  row: Readonly<Record<string, unknown>>,
  sheetFields: SheetFields
): Readonly<Record<string, unknown>> => {
  const { [SHEET_SUMMARIES_COLUMN]: _recorded, ...fields } = row
  return { ...fields, ...sheetSummariesOfRow(row, sheetFields) }
}

/**
 * A row with each sheet field it holds as the document a reader is served:
 * without the server's log of recent edits, `null` when it is not a document.
 */
export const withSheetsServed = (
  row: Readonly<Record<string, unknown>>,
  sheetFields: SheetFields
): Readonly<Record<string, unknown>> => {
  const held = Object.keys(row).filter((field) => sheetFields.has(field))
  if (held.length === 0) return row
  return {
    ...row,
    ...Object.fromEntries(held.map((field) => [field, servedSheetDocument(row[field])])),
  }
}
