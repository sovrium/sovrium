/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Colours set by hand on a record's cells (`tables[].cellColors: true`).
 *
 * They are kept in one engine column, {@link CELL_COLORS_COLUMN}, as a JSON
 * object with one entry per coloured field: TEXT on SQLite, JSONB on
 * PostgreSQL. An entry is the cell's fill as a string (`"#rrggbb"`), or
 * `{ "fill"?: "#rrggbb", "text"?: "#rrggbb" }` once its text is coloured too;
 * a string reads as a fill, so no colour stored before text colours existed is
 * ever rewritten. The column is never a field: no reader reads it as one, and
 * every read hands the colours out as `_cellColors` (fills) and
 * `_cellTextColors` (text), narrowed to the fields the reader may read.
 *
 * A colour is drawn into a style, so it is held to `#rrggbb` on the way in AND
 * on the way out ({@link parseStoredCellPaint}): a stored entry that is not a
 * declared field holding a six-digit hexadecimal colour, or an object holding
 * only such colours under `fill` and `text`, is dropped, whatever wrote it.
 * Nothing else ever leaves this module as a colour.
 */

import { parseJsonObjectCell } from '@/domain/kernel/sql/sqlite-json-cell'

/** The engine column holding a record's hand colours. */
export const CELL_COLORS_COLUMN = '_cell_colors'

/** The longest stored document read back: a colour per field fits many times over. */
export const MAX_STORED_CELL_COLORS_LENGTH = 65_536

/** A six-digit hexadecimal colour, and nothing around it. */
const HEX_COLOR = /^#[0-9a-f]{6}$/i

/** The hand colours of one record, by field name. */
export type CellColors = Readonly<Record<string, string>>

/** A write of hand colours: a colour per field, or `null` to clear it. */
export type CellColorsWrite = Readonly<Record<string, string | null>>

/** Whether a table keeps hand colours. */
export const keepsCellColors = (table: { readonly cellColors?: boolean } | undefined): boolean =>
  table?.cellColors === true

/** The refusal of a colour sent to a table that keeps none. */
export const cellColorsRefusal = (tableName: string): string =>
  `Table "${tableName}" does not keep cell colours`

/** Whether `value` is a colour a cell may be filled with: `#rrggbb`, nothing more. */
export const isCellColor = (value: unknown): value is string =>
  typeof value === 'string' && HEX_COLOR.test(value)

/** The hand colours of one record: the cells' fills and their text colours, by field name. */
export interface CellPaint {
  readonly fills: CellColors
  readonly texts: CellColors
}

/** A write of hand colours: fills and text colours, each a colour per field or `null` to clear. */
export interface CellPaintWrite {
  readonly fills?: CellColorsWrite | undefined
  readonly texts?: CellColorsWrite | undefined
}

/** No hand colour at all. */
const NO_PAINT: CellPaint = { fills: {}, texts: {} }

/** The stored document as an object, or `undefined` when it is none (or too long to read). */
const storedDocument = (stored: unknown): Readonly<Record<string, unknown>> | undefined =>
  typeof stored === 'string'
    ? stored.length <= MAX_STORED_CELL_COLORS_LENGTH
      ? parseJsonObjectCell(stored)
      : undefined
    : typeof stored === 'object' && stored !== null && !Array.isArray(stored)
      ? (stored as Readonly<Record<string, unknown>>)
      : undefined

/**
 * One stored entry as a fill and a text colour: a colour string is a fill; an
 * object holding nothing but `fill` and `text`, each a colour, is both. Any
 * other shape (another key, a value that is not a colour, an array, a nested
 * object) is no colour at all.
 */
const entryPaint = (
  entry: unknown
): { readonly fill?: string; readonly text?: string } | undefined => {
  if (isCellColor(entry)) return { fill: entry.toLowerCase() }
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return undefined
  const parts = Object.entries(entry as Readonly<Record<string, unknown>>)
  const sound = parts.every(
    ([key, value]) => (key === 'fill' || key === 'text') && isCellColor(value)
  )
  if (!sound || parts.length === 0) return undefined
  return Object.fromEntries(parts.map(([key, value]) => [key, String(value).toLowerCase()]))
}

/**
 * The hand colours a stored value holds: TEXT holding JSON (SQLite) or an
 * object (PostgreSQL), each entry kept only when it names a declared field and
 * holds a `#rrggbb` fill, or an object of a `#rrggbb` fill and text colour,
 * lower-cased. Anything else reads as no colour.
 */
export const parseStoredCellPaint = (stored: unknown, declared: ReadonlySet<string>): CellPaint => {
  const document = storedDocument(stored)
  if (document === undefined) return NO_PAINT
  const entries = Object.entries(document).flatMap(([field, entry]) => {
    const paint = declared.has(field) ? entryPaint(entry) : undefined
    return paint === undefined ? [] : [[field, paint] as const]
  })
  const half = (key: 'fill' | 'text'): CellColors =>
    Object.fromEntries(
      entries.flatMap(([field, paint]) => {
        const color = paint[key]
        return color === undefined ? [] : [[field, color]]
      })
    )
  return { fills: half('fill'), texts: half('text') }
}

/** The fills a stored value holds ({@link parseStoredCellPaint}). */
export const parseStoredCellColors = (stored: unknown, declared: ReadonlySet<string>): CellColors =>
  parseStoredCellPaint(stored, declared).fills

/** The fields a write names that the table does not declare. */
export const undeclaredCellColorFields = (
  write: CellColorsWrite,
  declared: ReadonlySet<string>
): readonly string[] => Object.keys(write).filter((field) => !declared.has(field))

/** The stored colours with a write applied: a colour sets its cell, `null` clears it. */
export const applyCellColorsWrite = (stored: CellColors, write: CellColorsWrite): CellColors =>
  Object.fromEntries(
    Object.entries({ ...stored, ...write })
      .filter((entry): entry is [string, string] => isCellColor(entry[1]))
      .map(([field, color]) => [field, color.toLowerCase()])
  )

/** The stored form of a record's fills alone: JSON text, or `undefined` (stored as NULL) when none. */
export const serializeCellColors = (colors: CellColors): string | undefined =>
  serializeCellPaint({ fills: colors, texts: {} })

/** The stored paint with a write applied: each half as {@link applyCellColorsWrite} applies it. */
export const applyCellPaintWrite = (stored: CellPaint, write: CellPaintWrite): CellPaint => ({
  fills: applyCellColorsWrite(stored.fills, write.fills ?? {}),
  texts: applyCellColorsWrite(stored.texts, write.texts ?? {}),
})

/**
 * The stored form of a record's colours: JSON text, or `undefined` (stored as
 * NULL) when none. A field with a fill alone is stored as the fill's string, as
 * it always was; a field whose text is coloured as `{ fill?, text }`.
 */
export const serializeCellPaint = (paint: CellPaint): string | undefined => {
  const fields = [...new Set([...Object.keys(paint.fills), ...Object.keys(paint.texts)])]
  if (fields.length === 0) return undefined
  return JSON.stringify(
    Object.fromEntries(
      fields.map((field) => {
        const fill = paint.fills[field]
        const text = paint.texts[field]
        return [
          field,
          text === undefined ? fill : { ...(fill === undefined ? {} : { fill }), text },
        ]
      })
    )
  )
}

/** The most one record's colours may hold once written, in bytes. */
export const MAX_CELL_COLORS_BYTES = 64 * 1024

/** The refusal of a write that would leave one record's colours past {@link MAX_CELL_COLORS_BYTES}. */
export const CELL_COLORS_SIZE_REFUSAL = 'The colours of one record may hold at most 64 KiB'

/** Whether the stored form of a record's colours is past {@link MAX_CELL_COLORS_BYTES}. */
export const exceedsCellColorsSize = (serialized: string | undefined): boolean =>
  serialized !== undefined && new TextEncoder().encode(serialized).length > MAX_CELL_COLORS_BYTES

/** The colours of the fields `readable` admits, or `undefined` when none is left. */
export const readableCellColors = (
  colors: CellColors,
  readable: (field: string) => boolean
): CellColors | undefined => {
  const kept = Object.entries(colors).filter(([field]) => readable(field))
  return kept.length === 0 ? undefined : Object.fromEntries(kept)
}

/**
 * The table a rebuild of `table` creates: one that stopped keeping hand
 * colours while its relation still holds their column (`columns`) is rebuilt
 * with the column, kept unread, so the colours come back if the key is set
 * again; any other table as it is declared.
 */
export const withKeptCellColorsColumn = <
  T extends { readonly name: string; readonly cellColors?: boolean },
>(
  table: T,
  columns: { readonly has: (name: string) => boolean }
): T =>
  !keepsCellColors(table) && columns.has(CELL_COLORS_COLUMN)
    ? { ...table, cellColors: true }
    : table
