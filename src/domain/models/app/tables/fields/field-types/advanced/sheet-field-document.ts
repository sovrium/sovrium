/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import {
  SHEET_DEFAULT_COLUMNS,
  SHEET_DEFAULT_ROWS,
  SHEET_MAX_COLUMN_WIDTH,
  SHEET_MAX_COLUMNS,
  SHEET_MAX_FROZEN_COLUMNS,
  SHEET_MAX_FROZEN_ROWS,
  SHEET_MAX_MERGES,
  SHEET_MAX_ROW_HEIGHT,
  SHEET_MAX_ROWS,
  SHEET_MAX_SHEETS,
  SHEET_MAX_SPANS,
  SHEET_MIN_LINE_SIZE,
} from './sheet-ceilings'
import { sheetNameCharactersCheck, sheetNameKey } from './sheet-name-validation'

export { SHEET_DEFAULT_COLUMNS, SHEET_DEFAULT_ROWS, SHEET_MAX_SHEETS }

/** One cell's address in A1 notation: column letters, then a row number from 1. */
const A1_ADDRESS = /^[A-Z]{1,3}[1-9][0-9]{0,6}$/

/** A rectangle of cells: one address, or two joined by a colon (`B2:D9`). */
const A1_RANGE = /^[A-Z]{1,3}[1-9][0-9]{0,6}(:[A-Z]{1,3}[1-9][0-9]{0,6})?$/

/** A column's letters (`C`). */
const COLUMN_LETTERS = /^[A-Z]{1,3}$/

/** A sheet's identifier: stable across renames, chosen by whoever adds the sheet. */
const SHEET_ID = /^[A-Za-z0-9_-]{1,64}$/

export const SheetCellAddressSchema = Schema.String.annotate({
  description: 'A cell address in A1 notation: column letters then a row number (B2, AA10)',
  examples: ['A1', 'B2', 'AA10'],
}).pipe(Schema.check(Schema.isPattern(A1_ADDRESS)))

export const SheetRangeSchema = Schema.String.annotate({
  description: 'A cell, or a rectangle of cells written as two addresses joined by a colon',
  examples: ['B2', 'B2:D9'],
}).pipe(Schema.check(Schema.isPattern(A1_RANGE)))

export const SheetColumnSchema = Schema.String.annotate({
  description: "A column's letters",
  examples: ['A', 'C', 'AB'],
}).pipe(Schema.check(Schema.isPattern(COLUMN_LETTERS)))

export const SheetIdSchema = Schema.String.annotate({
  description:
    'Identifier of a sheet inside its document, kept when the sheet is renamed: letters, digits, underscore and hyphen, at most 64',
  examples: ['costs', 'sheet-2'],
}).pipe(Schema.check(Schema.isPattern(SHEET_ID)))

/**
 * A cell's value: text, a number, true or false, or nothing. A value is data:
 * it is drawn as text and never read as markup, and text that begins with `=`
 * is text unless the cell's formula says otherwise.
 */
export const SheetCellValueSchema = Schema.Union([
  Schema.String,
  Schema.Finite,
  Schema.Boolean,
  Schema.Null,
]).annotate({
  description: 'A cell value: text, a number, true or false, or null',
})

/** A formula's source, as typed, beginning with `=`. */
export const SheetFormulaSchema = Schema.String.annotate({
  description: 'A formula as typed, beginning with =',
  examples: ['=SUM(B2:B4)', '=B2*1.2'],
}).pipe(Schema.check(Schema.isPattern(/^=/)))

/**
 * Why a formula cell holds an error value: its `v` is the error value as
 * text (`#DIV/0!`), so every reader that prints `v` prints it unchanged, and
 * this code tells it apart from text that merely looks like one.
 */
export const SheetCellErrorSchema = Schema.Literals([
  'div0',
  'value',
  'num',
  'na',
  'ref',
  'cycle',
  'name',
  'parse',
]).annotate({
  description:
    'Why a formula gives an error value: div0 (a division by zero), value (a value of the wrong type), num (a number too large), na (ERROR()), ref (a cell or sheet that does not exist), cycle (a formula reading its own result), name (a function or name a sheet does not know), parse (a formula that cannot be read)',
})

/**
 * One stored cell. A formula cell keeps its formula and the value last
 * computed for it, and the code of its error when that value is an error; a
 * value cell has no formula and no error.
 */
export const SheetCellSchema = Schema.Struct({
  v: Schema.optional(SheetCellValueSchema),
  f: Schema.optional(SheetFormulaSchema),
  e: Schema.optional(SheetCellErrorSchema),
}).annotate({
  title: 'Sheet Cell',
  description:
    'A cell: its value (v) and, for a formula cell, its formula (f) and, when the formula gives an error value, why (e)',
})

/** Refuses, by name, a key of a cell map that is not an A1 address. */
export const everyKeyIsAnAddress = (cells: Readonly<Record<string, unknown>>): true | string => {
  const stray = Object.keys(cells).find((key) => !A1_ADDRESS.test(key))
  return stray === undefined || `"${stray}" is not a cell address in A1 notation`
}

/**
 * A sheet's cells keyed by address. `Schema.Record` with a patterned key drops
 * a stray key silently, so the key stays a plain string and the check below
 * refuses it by name instead.
 */
export const SheetCellsSchema = Schema.Record(Schema.String, SheetCellSchema)
  .annotate({ description: 'The sheet’s cells that hold something, keyed by A1 address' })
  .pipe(Schema.check(Schema.makeFilter(everyKeyIsAnAddress)))

/** A whole number from `low` to `high`, described before it is checked. */
const intFrom = (description: string, low: number, high: number) =>
  Schema.Int.annotate({ description }).pipe(
    Schema.check(Schema.isGreaterThanOrEqualTo(low), Schema.isLessThanOrEqualTo(high))
  )

const rowSpanKeys = {
  from: intFrom('The first row of the span, from 1', 1, SHEET_MAX_ROWS),
  count: intFrom('How many rows the span holds, from 1', 1, SHEET_MAX_ROWS),
}

const columnSpanKeys = {
  from: SheetColumnSchema.annotate({ description: 'The first column of the span' }),
  count: intFrom('How many columns the span holds, from 1', 1, SHEET_MAX_COLUMNS),
}

/**
 * Rows a writer hid, as a span. The spans of a sheet are disjoint and never
 * touch: the operations keep them so.
 *
 * @public
 */
export const SheetRowSpanSchema = Schema.Struct(rowSpanKeys).annotate({
  title: 'Sheet Row Span',
  description: 'A run of rows: the first one and how many',
})

/**
 * Columns a writer hid, as a span.
 *
 * @public
 */
export const SheetColumnSpanSchema = Schema.Struct(columnSpanKeys).annotate({
  title: 'Sheet Column Span',
  description: 'A run of columns: the first one and how many',
})

const collapsedKey = {
  collapsed: Schema.optional(
    Schema.Boolean.annotate({
      description: 'Whether the group is collapsed, its lines drawn as hidden (absent: expanded)',
    })
  ),
}

/**
 * A group of rows. Two groups are disjoint or one holds the other, at most
 * 8 levels deep: the operations keep them so.
 *
 * @public
 */
export const SheetRowGroupSchema = Schema.Struct({ ...rowSpanKeys, ...collapsedKey }).annotate({
  title: 'Sheet Row Group',
  description: 'A collapsible group of rows, collapsed or expanded',
})

/** @public */
export const SheetColumnGroupSchema = Schema.Struct({
  ...columnSpanKeys,
  ...collapsedKey,
}).annotate({
  title: 'Sheet Column Group',
  description: 'A collapsible group of columns, collapsed or expanded',
})

/** @public */
export const SheetRowHeightSchema = Schema.Struct({
  ...rowSpanKeys,
  size: intFrom(
    `The rows' height in pixels, from ${SHEET_MIN_LINE_SIZE} to ${SHEET_MAX_ROW_HEIGHT}`,
    SHEET_MIN_LINE_SIZE,
    SHEET_MAX_ROW_HEIGHT
  ),
}).annotate({
  title: 'Sheet Row Height',
  description: 'A run of rows drawn at a height other than the default (32 pixels)',
})

/** @public */
export const SheetColumnWidthSchema = Schema.Struct({
  ...columnSpanKeys,
  size: intFrom(
    `The columns' width in pixels, from ${SHEET_MIN_LINE_SIZE} to ${SHEET_MAX_COLUMN_WIDTH}`,
    SHEET_MIN_LINE_SIZE,
    SHEET_MAX_COLUMN_WIDTH
  ),
}).annotate({
  title: 'Sheet Column Width',
  description: 'A run of columns drawn at a width other than the default (112 pixels)',
})

/**
 * The rows and columns that stay in place while the grid scrolls.
 *
 * @public
 */
export const SheetFrozenSchema = Schema.Struct({
  rows: Schema.optional(
    intFrom(
      `Rows frozen at the top, 0 to ${SHEET_MAX_FROZEN_ROWS} (absent: none)`,
      0,
      SHEET_MAX_FROZEN_ROWS
    )
  ),
  columns: Schema.optional(
    intFrom(
      `Columns frozen at the left, 0 to ${SHEET_MAX_FROZEN_COLUMNS} (absent: none)`,
      0,
      SHEET_MAX_FROZEN_COLUMNS
    )
  ),
}).annotate({
  title: 'Sheet Frozen Panes',
  description: 'The rows at the top and the columns at the left that stay in place',
})

/** Refuses, by name, a merged range of a single cell. */
export const everyMergeHoldsTwoCells = (ranges: readonly string[]): true | string => {
  const single = ranges.find((range) => {
    const [first, last] = range.split(':')
    return last === undefined || first === last
  })
  return single === undefined || `A merged range covers at least two cells; ${single} covers one`
}

/** A list of at most `max` items, described before it is checked. */
const listOf = <S extends Schema.Top>(item: S, description: string, max: number) =>
  Schema.Array(item)
    .annotate({ description })
    .pipe(Schema.check(Schema.isMaxLength(max)))

/**
 * A sheet's layout, every key absent when the sheet has none of it. What the
 * schema judges is the shape, the bounds and the counts; disjoint ranges and
 * spans, nested groups and empty covered cells are kept by the operations,
 * the document's only writer.
 */
const sheetLayoutKeys = {
  merges: Schema.optional(
    listOf(
      SheetRangeSchema,
      `Merged ranges, each of at least two cells and disjoint, at most ${SHEET_MAX_MERGES}; the top-left cell holds the value and every other cell of a merge is empty`,
      SHEET_MAX_MERGES
    ).pipe(Schema.check(Schema.makeFilter(everyMergeHoldsTwoCells)))
  ),
  frozen: Schema.optional(SheetFrozenSchema),
  hiddenRows: Schema.optional(
    listOf(
      SheetRowSpanSchema,
      `Rows hidden by a writer, at most ${SHEET_MAX_SPANS} spans`,
      SHEET_MAX_SPANS
    )
  ),
  hiddenColumns: Schema.optional(
    listOf(
      SheetColumnSpanSchema,
      `Columns hidden by a writer, at most ${SHEET_MAX_SPANS} spans`,
      SHEET_MAX_SPANS
    )
  ),
  rowGroups: Schema.optional(
    listOf(
      SheetRowGroupSchema,
      `Groups of rows, nested at most 8 levels, at most ${SHEET_MAX_SPANS}`,
      SHEET_MAX_SPANS
    )
  ),
  columnGroups: Schema.optional(
    listOf(
      SheetColumnGroupSchema,
      `Groups of columns, nested at most 8 levels, at most ${SHEET_MAX_SPANS}`,
      SHEET_MAX_SPANS
    )
  ),
  rowHeights: Schema.optional(
    listOf(
      SheetRowHeightSchema,
      `Rows drawn at a height of their own, at most ${SHEET_MAX_SPANS} spans`,
      SHEET_MAX_SPANS
    )
  ),
  columnWidths: Schema.optional(
    listOf(
      SheetColumnWidthSchema,
      `Columns drawn at a width of their own, at most ${SHEET_MAX_SPANS} spans`,
      SHEET_MAX_SPANS
    )
  ),
}

export const SheetSchema = Schema.Struct({
  id: SheetIdSchema,
  name: Schema.String.annotate({ description: 'The sheet’s name, shown on its tab' }).pipe(
    Schema.check(Schema.isMinLength(1), Schema.isMaxLength(100)),
    Schema.check(Schema.makeFilter(sheetNameCharactersCheck))
  ),
  rowCount: Schema.Int.annotate({
    description: 'Rows the sheet has, from 1 (1000 for a new sheet)',
  }).pipe(
    Schema.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(SHEET_MAX_ROWS))
  ),
  columnCount: Schema.Int.annotate({
    description: 'Columns the sheet has, from 1 (26 for a new sheet)',
  }).pipe(
    Schema.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(SHEET_MAX_COLUMNS))
  ),
  cells: SheetCellsSchema,
  ...sheetLayoutKeys,
}).annotate({
  title: 'Sheet',
  description:
    'One sheet of a document: its name, its size, the cells that hold something, and its layout (merged cells, frozen panes, hidden rows and columns, groups, sizes)',
})

/** A name or a function's name: ASCII letters, digits and underscores, not starting with a digit. */
const DEFINITION_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,249}$/

/** A named function's placeholder: the same characters, at most 64. */
const PLACEHOLDER_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/

/** The most named ranges one document holds. */
const SHEET_MAX_NAMES = 1000

/** The most named functions one document holds. */
const SHEET_MAX_FUNCTIONS = 100

/** The most placeholders one named function takes. */
const SHEET_MAX_FUNCTION_PARAMS = 30

/**
 * A named range: a label for one cell or a rectangle of one sheet, which a
 * formula reads where it would read the range.
 */
const SheetNamedRangeSchema = Schema.Struct({
  name: Schema.String.annotate({
    description:
      'The name a formula reads: letters, digits and underscores, 1 to 250 characters, not starting with a digit; found in any letter case',
    examples: ['amounts', 'vat_rate'],
  }).pipe(Schema.check(Schema.isPattern(DEFINITION_NAME))),
  sheet: SheetIdSchema,
  range: SheetRangeSchema,
}).annotate({
  title: 'Sheet Named Range',
  description: 'A name a formula reads instead of a range of one sheet',
})

/**
 * A named function: a formula of the document's own, called by its name with
 * one argument per placeholder.
 */
const SheetNamedFunctionSchema = Schema.Struct({
  name: Schema.String.annotate({
    description:
      'The name a formula calls: letters, digits and underscores, 1 to 250 characters, not starting with a digit; found in any letter case',
    examples: ['WITH_VAT'],
  }).pipe(Schema.check(Schema.isPattern(DEFINITION_NAME))),
  params: Schema.Array(
    Schema.String.annotate({
      description:
        'A placeholder the formula reads as a value: letters, digits and underscores, 1 to 64 characters, not starting with a digit',
    }).pipe(Schema.check(Schema.isPattern(PLACEHOLDER_NAME)))
  )
    .annotate({ description: 'The placeholders, in the order a call gives its arguments' })
    .pipe(Schema.check(Schema.isMaxLength(SHEET_MAX_FUNCTION_PARAMS))),
  formula: SheetFormulaSchema,
  description: Schema.optional(
    Schema.String.annotate({
      description: 'What the function does, for whoever writes formulas; at most 500 characters',
    }).pipe(Schema.check(Schema.isMaxLength(500)))
  ),
}).annotate({
  title: 'Sheet Named Function',
  description: 'A function of the document, written as a formula over its placeholders',
})

/**
 * A document's settings, kept across batches and changed by a `setSettings`
 * operation. Absent on a document never given one. The named ranges and
 * named functions are the document's own and are written whole.
 */
export const SheetSettingsSchema = Schema.Struct({
  spellcheck: Schema.optional(
    Schema.Boolean.annotate({
      description:
        "Whether the browser's spell checker marks text typed into a cell or the formula bar (default true; never for a formula)",
    })
  ),
  names: Schema.optional(
    Schema.Array(SheetNamedRangeSchema)
      .annotate({
        description:
          'The named ranges of the document, at most 1000; a batch writes the list whole',
      })
      .pipe(Schema.check(Schema.isMaxLength(SHEET_MAX_NAMES)))
  ),
  functions: Schema.optional(
    Schema.Array(SheetNamedFunctionSchema)
      .annotate({
        description:
          'The named functions of the document, at most 100; a batch writes the list whole',
      })
      .pipe(Schema.check(Schema.isMaxLength(SHEET_MAX_FUNCTIONS)))
  ),
}).annotate({ title: 'Sheet Settings', description: 'The settings of a sheet document' })

const sheetsAreDistinct = (sheets: ReadonlyArray<{ id: string; name: string }>): true | string => {
  const ids = new Set(sheets.map((sheet) => sheet.id))
  if (ids.size !== sheets.length) return 'Two sheets of a document share an id'
  const names = new Set(sheets.map((sheet) => sheetNameKey(sheet.name)))
  return names.size === sheets.length || 'Two sheets of a document share a name'
}

/**
 * The document a `sheet` field holds. `version` counts the batches applied to
 * it, from 0 for a new document; a batch is sent with the version it was made
 * on, and a stored document never goes back to an earlier version.
 */
export const SheetDocumentSchema = Schema.Struct({
  version: Schema.Int.annotate({
    description: 'Batches applied to the document so far, from 0',
  }).pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
  sheets: Schema.Array(SheetSchema)
    .annotate({ description: 'The document’s sheets, in tab order: at least one, at most 200' })
    .pipe(
      Schema.check(Schema.isMinLength(1), Schema.isMaxLength(SHEET_MAX_SHEETS)),
      Schema.check(Schema.makeFilter(sheetsAreDistinct))
    ),
  settings: Schema.optional(SheetSettingsSchema),
}).annotate({
  title: 'Sheet Document',
  description:
    'A spreadsheet document: its version and its sheets, each a grid of cells keyed by A1 address',
})

/** @public */
export type SheetDocument = Schema.Schema.Type<typeof SheetDocumentSchema>
/** @public */
export type SheetCell = Schema.Schema.Type<typeof SheetCellSchema>
