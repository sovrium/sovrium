/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import {
  SHEET_MAX_COLUMN_WIDTH,
  SHEET_MAX_FROZEN_COLUMNS,
  SHEET_MAX_FROZEN_ROWS,
  SHEET_MAX_OPERATIONS,
  SHEET_MAX_ROW_HEIGHT,
  SHEET_MIN_LINE_SIZE,
} from './sheet-ceilings'
import {
  everyKeyIsAnAddress,
  SheetCellAddressSchema,
  SheetCellValueSchema,
  SheetColumnSchema,
  SheetFormulaSchema,
  SheetIdSchema,
  SheetRangeSchema,
  SheetSettingsSchema,
} from './sheet-field-document'

export { SHEET_MAX_OPERATIONS }

const RowNumberSchema = Schema.Int.annotate({ description: 'A row number, from 1' }).pipe(
  Schema.check(Schema.isGreaterThanOrEqualTo(1))
)

const CountSchema = Schema.Int.annotate({ description: 'How many rows or columns, from 1' }).pipe(
  Schema.check(Schema.isGreaterThanOrEqualTo(1))
)

const sheetKey = { sheet: SheetIdSchema }

const valueOrFormula = (input: Readonly<{ value?: unknown; formula?: unknown }>): true | string =>
  'value' in input !== 'formula' in input || 'A cell takes a value or a formula, not both'

/**
 * What one cell receives. A `value` is stored as a value even when it is text
 * beginning with `=`; only `formula` makes a formula cell.
 */
export const SheetCellInputSchema = Schema.Struct({
  value: Schema.optional(SheetCellValueSchema),
  formula: Schema.optional(SheetFormulaSchema),
})
  .annotate({ description: 'A value, or a formula beginning with =, never both' })
  .pipe(Schema.check(Schema.makeFilter(valueOrFormula)))

export const SetCellsOperationSchema = Schema.Struct({
  op: Schema.Literal('setCells'),
  ...sheetKey,
  cells: Schema.Record(Schema.String, SheetCellInputSchema)
    .annotate({ description: 'The cells to write, keyed by A1 address' })
    .pipe(Schema.check(Schema.makeFilter(everyKeyIsAnAddress))),
}).annotate({ title: 'Set Cells', description: 'Writes values or formulas into cells' })

export const ClearRangeOperationSchema = Schema.Struct({
  op: Schema.Literal('clearRange'),
  ...sheetKey,
  range: SheetRangeSchema,
}).annotate({ title: 'Clear Range', description: 'Empties every cell of a range' })

export const InsertRowsOperationSchema = Schema.Struct({
  op: Schema.Literal('insertRows'),
  ...sheetKey,
  at: RowNumberSchema.annotate({ description: 'The row the new rows go above' }),
  count: CountSchema,
}).annotate({ title: 'Insert Rows', description: 'Inserts empty rows, moving the rows below down' })

export const DeleteRowsOperationSchema = Schema.Struct({
  op: Schema.Literal('deleteRows'),
  ...sheetKey,
  at: RowNumberSchema.annotate({ description: 'The first row deleted' }),
  count: CountSchema,
}).annotate({ title: 'Delete Rows', description: 'Deletes rows, moving the rows below up' })

export const MoveRowsOperationSchema = Schema.Struct({
  op: Schema.Literal('moveRows'),
  ...sheetKey,
  from: RowNumberSchema.annotate({ description: 'The first row moved' }),
  count: CountSchema,
  to: RowNumberSchema.annotate({
    description: 'The row the moved rows go above, counted before the move',
  }),
}).annotate({ title: 'Move Rows', description: 'Moves rows, with their cells, to another place' })

export const InsertColumnsOperationSchema = Schema.Struct({
  op: Schema.Literal('insertColumns'),
  ...sheetKey,
  at: SheetColumnSchema.annotate({ description: 'The column the new columns go left of' }),
  count: CountSchema,
}).annotate({
  title: 'Insert Columns',
  description: 'Inserts empty columns, moving the columns on the right further right',
})

export const DeleteColumnsOperationSchema = Schema.Struct({
  op: Schema.Literal('deleteColumns'),
  ...sheetKey,
  at: SheetColumnSchema.annotate({ description: 'The first column deleted' }),
  count: CountSchema,
}).annotate({
  title: 'Delete Columns',
  description: 'Deletes columns, moving the columns on the right left',
})

export const MoveColumnsOperationSchema = Schema.Struct({
  op: Schema.Literal('moveColumns'),
  ...sheetKey,
  from: SheetColumnSchema.annotate({ description: 'The first column moved' }),
  count: CountSchema,
  to: SheetColumnSchema.annotate({
    description: 'The column the moved columns go left of, counted before the move',
  }),
}).annotate({
  title: 'Move Columns',
  description: 'Moves columns, with their cells, to another place',
})

export const InsertCellsOperationSchema = Schema.Struct({
  op: Schema.Literal('insertCells'),
  ...sheetKey,
  range: SheetRangeSchema,
  shift: Schema.Literals(['down', 'right']).annotate({
    description: 'Which way the cells in the way move: down or right',
  }),
}).annotate({
  title: 'Insert Cells',
  description: 'Inserts empty cells over a range, moving the cells in the way down or right',
})

export const DeleteCellsOperationSchema = Schema.Struct({
  op: Schema.Literal('deleteCells'),
  ...sheetKey,
  range: SheetRangeSchema,
  shift: Schema.Literals(['up', 'left']).annotate({
    description: 'Which way the cells beyond the range move to fill it: up or left',
  }),
}).annotate({
  title: 'Delete Cells',
  description: 'Deletes the cells of a range, moving the cells beyond it up or left',
})

export const MoveRangeOperationSchema = Schema.Struct({
  op: Schema.Literal('moveRange'),
  ...sheetKey,
  range: SheetRangeSchema,
  to: SheetCellAddressSchema.annotate({
    description: 'The cell the range’s top-left cell moves to',
  }),
}).annotate({
  title: 'Move Range',
  description: 'Moves the cells of a range to another place on the same sheet',
})

/**
 * A sheet name, of 1 to 100 characters. What it may hold is judged when the
 * batch applies (`sheetNameCheck`), so the refusal carries its code.
 */
const SheetNameSchema = Schema.String.annotate({
  description:
    'A sheet name, of 1 to 100 characters: no control, direction or invisible character, and no space at either end',
}).pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(100)))

export const AddSheetOperationSchema = Schema.Struct({
  op: Schema.Literal('addSheet'),
  id: SheetIdSchema,
  name: SheetNameSchema,
}).annotate({
  title: 'Add Sheet',
  description: 'Adds an empty sheet after the last one; later operations of the batch may name it',
})

export const RenameSheetOperationSchema = Schema.Struct({
  op: Schema.Literal('renameSheet'),
  ...sheetKey,
  name: SheetNameSchema,
}).annotate({ title: 'Rename Sheet', description: 'Gives a sheet another name' })

export const DeleteSheetOperationSchema = Schema.Struct({
  op: Schema.Literal('deleteSheet'),
  ...sheetKey,
}).annotate({
  title: 'Delete Sheet',
  description: 'Deletes a sheet and its cells; a document keeps at least one sheet',
})

/** The separators a split may cut at: one detected from the range's text, a named one, or one of the caller's. */
const SPLIT_SEPARATORS = ['detect', 'comma', 'semicolon', 'period', 'space', 'custom'] as const

/** A control character (`Cc`): a custom separator may not hold one. */
const CONTROL_CHARACTER = /\p{Cc}/u

const customSeparatorGiven = (
  input: Readonly<{ separator: string; custom?: string | undefined }>
): true | string =>
  (input.separator === 'custom') === (input.custom !== undefined) ||
  'A custom separator is given with the separator custom, and only then'

/**
 * Splits the text of each cell of a one-column range at a separator, writing
 * the pieces into that cell and the cells to its right.
 */
export const SplitTextOperationSchema = Schema.Struct({
  op: Schema.Literal('splitText'),
  ...sheetKey,
  range: SheetRangeSchema.annotate({ description: 'The cells to split: a range of one column' }),
  separator: Schema.Literals(SPLIT_SEPARATORS).annotate({
    description:
      'Where each text is cut: detect (the most frequent of comma, semicolon, tab and space), comma, semicolon, period, space, or custom',
  }),
  custom: Schema.optional(
    Schema.String.annotate({
      description:
        'The separator, with separator custom: 1 to 10 characters, whole characters, no control character',
    }).pipe(
      Schema.check(Schema.isMinLength(1), Schema.isMaxLength(10)),
      Schema.check(
        Schema.makeFilter(
          (text: string) =>
            !CONTROL_CHARACTER.test(text) || 'A separator may not hold a control character'
        ),
        Schema.makeFilter(
          (text: string) => text.isWellFormed() || 'A separator may not hold half of a character'
        )
      )
    )
  ),
  asText: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'Whether every piece is stored as text (default false: a piece in plain decimals becomes a number, TRUE and FALSE booleans)',
    })
  ),
  columns: Schema.Int.annotate({
    description:
      'How many columns the pieces may fill, the source column included (2 to 1000); a cell giving more pieces refuses the batch',
  }).pipe(Schema.check(Schema.isGreaterThanOrEqualTo(2), Schema.isLessThanOrEqualTo(1000))),
})
  .annotate({
    title: 'Split Text',
    description: 'Splits each text of a column at a separator into the cells to its right',
  })
  .pipe(Schema.check(Schema.makeFilter(customSeparatorGiven)))

const distinctLetters = (letters: readonly string[]): true | string =>
  new Set(letters).size === letters.length || 'A column is compared once'

/**
 * Removes the rows of a range whose compared columns repeat a row above them.
 */
export const RemoveDuplicatesOperationSchema = Schema.Struct({
  op: Schema.Literal('removeDuplicates'),
  ...sheetKey,
  range: SheetRangeSchema,
  header: Schema.optional(
    Schema.Boolean.annotate({
      description: "Whether the range's first row is a header, kept out of the comparison",
    })
  ),
  columns: Schema.optional(
    Schema.Array(SheetColumnSchema)
      .annotate({
        description:
          'The columns compared, each inside the range (default every column of the range)',
      })
      .pipe(
        Schema.check(Schema.isMinLength(1), Schema.isMaxLength(100)),
        Schema.check(Schema.makeFilter(distinctLetters))
      )
  ),
}).annotate({
  title: 'Remove Duplicates',
  description:
    'Removes the rows of a range repeating a row above them in the compared columns, letter case ignored; the rows kept move up',
})

/**
 * Removes the spaces at both ends of every text of a range and turns repeated spaces into one.
 */
export const TrimWhitespaceOperationSchema = Schema.Struct({
  op: Schema.Literal('trimWhitespace'),
  ...sheetKey,
  range: SheetRangeSchema,
}).annotate({
  title: 'Trim Whitespace',
  description:
    'Removes the spaces at both ends of every text of a range, and turns each run of spaces inside it into one',
})

/**
 * Puts the rows of a range in an order decided by a seed.
 */
export const RandomizeRangeOperationSchema = Schema.Struct({
  op: Schema.Literal('randomizeRange'),
  ...sheetKey,
  range: SheetRangeSchema,
  seed: Schema.Int.annotate({
    description:
      'The number deciding the order, from 0 to 4294967295: the same seed always gives the same order',
  }).pipe(
    Schema.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(4_294_967_295))
  ),
}).annotate({
  title: 'Randomize Range',
  description: 'Puts the rows of a range in a random order, each row keeping its cells together',
})

/** The most computations a goal seek makes, and how many it makes when its batch names none. */
export const GOAL_SEEK_MAX_TRIES = 100

/**
 * Changes a cell holding a number, or an empty one, until a formula gives a
 * value: the server searches, the batch stores the value found. Sent alone in
 * its batch.
 */
export const GoalSeekOperationSchema = Schema.Struct({
  op: Schema.Literal('goalSeek'),
  ...sheetKey,
  set: SheetCellAddressSchema.annotate({
    description: 'The cell holding the formula whose value is sought, on the sheet named',
  }),
  to: Schema.Finite.annotate({ description: 'The value the formula of set should give' }),
  changing: SheetCellAddressSchema.annotate({
    description:
      'The cell the search changes, on the sheet named: it holds a number, or is empty and starts from 0',
  }),
  tries: Schema.optional(
    Schema.Int.annotate({
      description:
        'How many times the formula may be computed, from 1 to 100 (default 100); past them the batch is refused',
    }).pipe(
      Schema.check(
        Schema.isGreaterThanOrEqualTo(1),
        Schema.isLessThanOrEqualTo(GOAL_SEEK_MAX_TRIES)
      )
    )
  ),
}).annotate({
  title: 'Goal Seek',
  description:
    'Finds the number for a cell that makes a formula give a value, and writes it into that cell; sent in a batch of its own',
})

/**
 * Sets the document's settings.
 */
export const SetSettingsOperationSchema = Schema.Struct({
  op: Schema.Literal('setSettings'),
  settings: SheetSettingsSchema.pipe(
    Schema.check(
      Schema.makeFilter(
        (settings: Readonly<Record<string, unknown>>) =>
          Object.keys(settings).length > 0 || 'At least one setting is given'
      )
    )
  ),
}).annotate({ title: 'Set Settings', description: "Changes the document's settings" })

/** How a range is merged: into one cell, one per row, or one per column. */
const MERGE_HOW = ['all', 'horizontally', 'vertically'] as const

/**
 * Merges a range of at least two cells: the top-left cell keeps its value and
 * every other cell of each merge is emptied.
 *
 * @public
 */
export const MergeCellsOperationSchema = Schema.Struct({
  op: Schema.Literal('mergeCells'),
  ...sheetKey,
  range: SheetRangeSchema,
  how: Schema.Literals(MERGE_HOW).annotate({
    description:
      'all (one merge, the range), horizontally (one merge per row of the range) or vertically (one per column)',
  }),
}).annotate({
  title: 'Merge Cells',
  description:
    'Merges the cells of a range, keeping only the top-left value of each merge and emptying the other cells',
})

/** @public */
export const UnmergeCellsOperationSchema = Schema.Struct({
  op: Schema.Literal('unmergeCells'),
  ...sheetKey,
  range: SheetRangeSchema,
}).annotate({
  title: 'Unmerge Cells',
  description:
    'Removes every merge a range touches; each top-left cell keeps its value and the other cells stay empty',
})

const someFrozenCount = (input: Readonly<Record<string, unknown>>): true | string =>
  'rows' in input || 'columns' in input || 'Freeze names rows, columns, or both'

/** @public */
export const SetFrozenOperationSchema = Schema.Struct({
  op: Schema.Literal('setFrozen'),
  ...sheetKey,
  rows: Schema.optional(
    Schema.Int.annotate({
      description: `Rows frozen at the top, 0 to ${SHEET_MAX_FROZEN_ROWS} and never more than the sheet has (0 unfreezes them)`,
    }).pipe(
      Schema.check(
        Schema.isGreaterThanOrEqualTo(0),
        Schema.isLessThanOrEqualTo(SHEET_MAX_FROZEN_ROWS)
      )
    )
  ),
  columns: Schema.optional(
    Schema.Int.annotate({
      description: `Columns frozen at the left, 0 to ${SHEET_MAX_FROZEN_COLUMNS} and never more than the sheet has (0 unfreezes them)`,
    }).pipe(
      Schema.check(
        Schema.isGreaterThanOrEqualTo(0),
        Schema.isLessThanOrEqualTo(SHEET_MAX_FROZEN_COLUMNS)
      )
    )
  ),
})
  .annotate({
    title: 'Set Frozen',
    description: 'Sets how many rows and columns stay in place while the grid scrolls',
  })
  .pipe(Schema.check(Schema.makeFilter(someFrozenCount)))

/** The keys of an operation on a run of rows: the first row and how many. */
const rowRun = (first: string) => ({
  ...sheetKey,
  at: RowNumberSchema.annotate({ description: first }),
  count: CountSchema,
})

/** The keys of an operation on a run of columns: the first column and how many. */
const columnRun = (first: string) => ({
  ...sheetKey,
  at: SheetColumnSchema.annotate({ description: first }),
  count: CountSchema,
})

/** @public */
export const HideRowsOperationSchema = Schema.Struct({
  op: Schema.Literal('hideRows'),
  ...rowRun('The first row hidden'),
}).annotate({
  title: 'Hide Rows',
  description: 'Hides rows: they keep their cells and every formula still reads them',
})

/** @public */
export const ShowRowsOperationSchema = Schema.Struct({
  op: Schema.Literal('showRows'),
  ...rowRun('The first row shown again'),
}).annotate({ title: 'Show Rows', description: 'Shows hidden rows again' })

/** @public */
export const HideColumnsOperationSchema = Schema.Struct({
  op: Schema.Literal('hideColumns'),
  ...columnRun('The first column hidden'),
}).annotate({
  title: 'Hide Columns',
  description: 'Hides columns: they keep their cells and every formula still reads them',
})

/** @public */
export const ShowColumnsOperationSchema = Schema.Struct({
  op: Schema.Literal('showColumns'),
  ...columnRun('The first column shown again'),
}).annotate({ title: 'Show Columns', description: 'Shows hidden columns again' })

/** @public */
export const GroupRowsOperationSchema = Schema.Struct({
  op: Schema.Literal('groupRows'),
  ...rowRun('The first row of the group'),
}).annotate({
  title: 'Group Rows',
  description:
    'Groups a run of rows, inside or around the groups already there, at most 8 levels deep',
})

/** @public */
export const UngroupRowsOperationSchema = Schema.Struct({
  op: Schema.Literal('ungroupRows'),
  ...rowRun('The first row of the group removed'),
}).annotate({ title: 'Ungroup Rows', description: 'Removes the group of exactly these rows' })

/** @public */
export const GroupColumnsOperationSchema = Schema.Struct({
  op: Schema.Literal('groupColumns'),
  ...columnRun('The first column of the group'),
}).annotate({
  title: 'Group Columns',
  description:
    'Groups a run of columns, inside or around the groups already there, at most 8 levels deep',
})

/** @public */
export const UngroupColumnsOperationSchema = Schema.Struct({
  op: Schema.Literal('ungroupColumns'),
  ...columnRun('The first column of the group removed'),
}).annotate({ title: 'Ungroup Columns', description: 'Removes the group of exactly these columns' })

const lineMatchesDimension = (
  input: Readonly<{ dimension: string; at: number | string }>
): true | string =>
  (input.dimension === 'rows') === (typeof input.at === 'number') ||
  'A group of rows is named by a row number, a group of columns by its letters'

/** @public */
export const SetGroupCollapsedOperationSchema = Schema.Struct({
  op: Schema.Literal('setGroupCollapsed'),
  ...sheetKey,
  dimension: Schema.Literals(['rows', 'columns']).annotate({
    description: 'Whether the group is of rows or of columns',
  }),
  at: Schema.Union([RowNumberSchema, SheetColumnSchema]).annotate({
    description: "The group's first row (a number) or first column (its letters)",
  }),
  count: CountSchema,
  collapsed: Schema.Boolean.annotate({
    description: 'true collapses the group, false expands it',
  }),
})
  .annotate({
    title: 'Set Group Collapsed',
    description: 'Collapses or expands the group of exactly these rows or columns',
  })
  .pipe(Schema.check(Schema.makeFilter(lineMatchesDimension)))

/** A size in pixels from the smallest a line may have to `max`, or null for the default. */
const lineSize = (what: string, max: number, fallback: number) =>
  Schema.NullOr(
    Schema.Int.annotate({
      description: `The ${what} in pixels, from ${SHEET_MIN_LINE_SIZE} to ${max}`,
    }).pipe(
      Schema.check(
        Schema.isGreaterThanOrEqualTo(SHEET_MIN_LINE_SIZE),
        Schema.isLessThanOrEqualTo(max)
      )
    )
  ).annotate({
    description: `The ${what} in pixels, from ${SHEET_MIN_LINE_SIZE} to ${max}, or null for the default (${fallback})`,
  })

/** @public */
export const ResizeRowsOperationSchema = Schema.Struct({
  op: Schema.Literal('resizeRows'),
  ...rowRun('The first row resized'),
  size: lineSize('height', SHEET_MAX_ROW_HEIGHT, 32),
}).annotate({ title: 'Resize Rows', description: 'Gives rows a height, or the default again' })

/** @public */
export const ResizeColumnsOperationSchema = Schema.Struct({
  op: Schema.Literal('resizeColumns'),
  ...columnRun('The first column resized'),
  size: lineSize('width', SHEET_MAX_COLUMN_WIDTH, 112),
}).annotate({
  title: 'Resize Columns',
  description: 'Gives columns a width, or the default again',
})

const wholeCharacters = (what: string) =>
  Schema.makeFilter(
    (text: string) => text.isWellFormed() || `${what} may not hold half of a character`
  )

type FindScope = Readonly<{ allSheets?: true | undefined; sheet?: string; range?: string }>

const oneScope = (input: FindScope): true | string => {
  if ((input.allSheets === true) === (input.sheet !== undefined)) {
    return 'A find and replace names allSheets, or a sheet, never both'
  }
  return input.range === undefined || input.sheet !== undefined || 'A range is given with its sheet'
}

const optionalSwitch = (description: string) =>
  Schema.optional(Schema.Boolean.annotate({ description }))

/**
 * Finds a text or a pattern in every sheet, one sheet or a range, and
 * replaces each match.
 *
 * @public
 */
export const FindReplaceOperationSchema = Schema.Struct({
  op: Schema.Literal('findReplace'),
  find: Schema.String.annotate({
    description:
      'The text found, or with searchByRegex the pattern: 1 to 256 characters, whole characters',
  }).pipe(
    Schema.check(Schema.isMinLength(1), Schema.isMaxLength(256)),
    Schema.check(wholeCharacters('A find text'))
  ),
  replacement: Schema.String.annotate({
    description:
      'What each match becomes, 0 to 1000 characters; with searchByRegex it may name capture groups ($1, $<name>, $&, $$)',
  }).pipe(Schema.check(Schema.isMaxLength(1000)), Schema.check(wholeCharacters('A replacement'))),
  matchCase: optionalSwitch('Whether letter case must match (default false)'),
  matchEntireCell: optionalSwitch(
    "Whether the find text must match a cell's whole text (default false)"
  ),
  searchByRegex: optionalSwitch(
    'Whether find is a regular expression, held to the shape a formula pattern is held to (default false)'
  ),
  includeFormulas: optionalSwitch(
    'Whether a formula cell is searched by its formula, and replaced there, rather than by its value (default false)'
  ),
  allSheets: Schema.optional(
    Schema.Literal(true).annotate({ description: 'Every sheet of the document is searched' })
  ),
  sheet: Schema.optional(SheetIdSchema.annotate({ description: 'The one sheet searched' })),
  range: Schema.optional(
    SheetRangeSchema.annotate({ description: 'The range of that sheet searched' })
  ),
})
  .annotate({
    title: 'Find Replace',
    description:
      'Replaces every match of a text or a pattern in all sheets, one sheet or one range of it',
  })
  .pipe(Schema.check(Schema.makeFilter(oneScope)))

/**
 * Every operation a batch may carry. `setCells`, `clearRange`, the four
 * clean-up operations, `setSettings`, the layout operations and
 * `findReplace` change content; every other operation is structural: it
 * moves rows, columns or cells, or the sheet names references go through, so
 * a batch holding one is applied only on the version it was made on.
 */
export const SheetOperationSchema = Schema.Union([
  SetCellsOperationSchema,
  ClearRangeOperationSchema,
  InsertRowsOperationSchema,
  DeleteRowsOperationSchema,
  MoveRowsOperationSchema,
  InsertColumnsOperationSchema,
  DeleteColumnsOperationSchema,
  MoveColumnsOperationSchema,
  InsertCellsOperationSchema,
  DeleteCellsOperationSchema,
  MoveRangeOperationSchema,
  AddSheetOperationSchema,
  RenameSheetOperationSchema,
  DeleteSheetOperationSchema,
  SplitTextOperationSchema,
  RemoveDuplicatesOperationSchema,
  TrimWhitespaceOperationSchema,
  RandomizeRangeOperationSchema,
  GoalSeekOperationSchema,
  SetSettingsOperationSchema,
  MergeCellsOperationSchema,
  UnmergeCellsOperationSchema,
  SetFrozenOperationSchema,
  HideRowsOperationSchema,
  ShowRowsOperationSchema,
  HideColumnsOperationSchema,
  ShowColumnsOperationSchema,
  GroupRowsOperationSchema,
  UngroupRowsOperationSchema,
  GroupColumnsOperationSchema,
  UngroupColumnsOperationSchema,
  SetGroupCollapsedOperationSchema,
  ResizeRowsOperationSchema,
  ResizeColumnsOperationSchema,
  FindReplaceOperationSchema,
]).annotate({
  title: 'Sheet Operation',
  description: 'One edit of a sheet document, named by its op',
})

/** @public */
export type SheetOperation = Schema.Schema.Type<typeof SheetOperationSchema>
