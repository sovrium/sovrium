/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The numbers a sheet document is held to, in a module that imports nothing,
 * so the spreadsheet editor in the browser reads them without loading the
 * schema library. The schema files re-export the ones they always exported.
 */

/** Most sheets one document may hold. */
export const SHEET_MAX_SHEETS = 200

/** Rows of a sheet added to a document, and of the first sheet of a new one. */
export const SHEET_DEFAULT_ROWS = 1000

/** Columns of a sheet added to a document, and of the first sheet of a new one. */
export const SHEET_DEFAULT_COLUMNS = 26

/** The last row a sheet may have. */
export const SHEET_MAX_ROWS = 1_048_576

/** The last column a sheet may have (XFD). */
export const SHEET_MAX_COLUMNS = 16_384

/** The most cells one batch may reach, its work counted before any of it is done. */
export const SHEET_MAX_WORK = 500_000

/** Most operations one batch may carry. */
export const SHEET_MAX_OPERATIONS = 5000

/** The batches whose changed cells the stored document remembers. */
export const SHEET_EDIT_LOG_SIZE = 32

/** Cells a document holds when the field does not say: the default of `maxCells`. */
export const SHEET_DEFAULT_MAX_CELLS = 50_000

/** Bytes a stored document may weigh when the field does not say: the default of `maxBytes`. */
export const SHEET_DEFAULT_MAX_BYTES = 5 * 1024 * 1024

/** Most merged ranges one sheet may hold. */
export const SHEET_MAX_MERGES = 5000

/** Most spans of one kind (hidden rows, row groups, row heights, and their column twins) one sheet may hold. */
export const SHEET_MAX_SPANS = 1000

/** How deep groups of rows, or of columns, may nest. */
export const SHEET_MAX_GROUP_DEPTH = 8

/** Most rows a sheet may freeze. */
export const SHEET_MAX_FROZEN_ROWS = 100

/** Most columns a sheet may freeze. */
export const SHEET_MAX_FROZEN_COLUMNS = 26

/** The smallest size, in pixels, a row or a column may be given. */
export const SHEET_MIN_LINE_SIZE = 20

/** The largest height, in pixels, a row may be given. */
export const SHEET_MAX_ROW_HEIGHT = 500

/** The largest width, in pixels, a column may be given. */
export const SHEET_MAX_COLUMN_WIDTH = 1000
