/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The size of an imported sheet (XML or OpenDocument), counted BEFORE it
 * grows: its rows times its widest row, the header included, read from the
 * rows as they are written, before any repeat is expanded or any row padded
 * to the width of the widest. Every row ends up that wide, so that product is
 * what the import would hold; counting the cells each row writes would let a
 * small file expand far past the bound.
 */

/** The most cells one imported sheet may hold, once every row is as wide as the widest. */
export const MAX_SHEET_CELLS = 10_000_000

/** The most columns one imported sheet may hold: no table that wide is one to import. */
export const MAX_SHEET_COLUMNS = 1000

/** A sheet's size: its rows, its widest row and their product. */
export interface SheetSize {
  readonly rows: number
  readonly widest: number
  readonly cells: number
}

/** One row as written: its width (up to its last filled cell) and how many times it repeats. */
export interface RowRun {
  readonly width: number
  readonly repeat: number
}

/** The size of a sheet of `rows` rows whose widest row holds `widest` cells. */
export const sheetSize = (rows: number, widest: number): SheetSize => ({
  rows,
  widest,
  cells: rows * widest,
})

/** The size of a sheet written as row runs, nothing expanded. */
export const sheetSizeOfRuns = (runs: readonly RowRun[]): SheetSize =>
  sheetSize(
    runs.reduce((sum, run) => sum + run.repeat, 0),
    runs.reduce((widest, run) => Math.max(widest, run.width), 0)
  )

/** `10000000` as `10,000,000`. */
const grouped = (count: number): string => String(count).replace(/\B(?=(\d{3})+$)/g, ',')

/** Why a sheet of this size is refused, or `undefined` when it fits: its width first, then its cells. */
export const sheetSizeRefusal = (size: SheetSize): string | undefined => {
  if (size.widest > MAX_SHEET_COLUMNS) {
    return `a row holds more than ${grouped(MAX_SHEET_COLUMNS)} columns`
  }
  return size.cells > MAX_SHEET_CELLS
    ? `its rows times its widest row pass ${grouped(MAX_SHEET_CELLS)} cells`
    : undefined
}
