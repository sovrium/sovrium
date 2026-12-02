/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The working copy a batch is applied on: one per batch, never one per
 * operation.
 *
 * A sheet's cells are copied the first time an operation of the batch reaches
 * that sheet, into a `Map` keyed by the cell's position as one number (row and
 * column), and every later operation of the batch changes that same `Map` in
 * place. The cells the batch reached are kept as one `Set` per sheet. When the
 * batch is over, each copied sheet is written back as a cell map keyed by A1
 * address, once. So a batch costs in proportion to the cells its operations
 * move and to the document, never to the document times its operations.
 *
 * Everything mutable here is local to one call of `applySheetBatch`: the
 * function stays pure for its callers.
 */

import {
  addressOf,
  isInside,
  positionOf,
  rectangleOf,
  type SheetRectangle,
} from './sheet-address-service'
import { SHEET_MAX_COLUMNS, SHEET_MAX_ROWS, SHEET_MAX_WORK } from './sheet-ceilings'
import {
  closedLayoutOf,
  storedLayoutOf,
  type StoredLayout,
  type WorkingLayout,
} from './sheet-layout-copy-service'
import { sheetNameKey, type SheetNameRefusalCode } from './sheet-name-validation'
import type { SheetCell, SheetDocument } from './sheet-field-document'
import type { SheetOperation } from './sheet-field-operations'
import type {
  checkedLayout,
  deleteLinesLayout,
  insertLinesLayout,
  movedLinesRefusal,
  moveLinesLayout,
  shiftedCellsLayout,
} from './sheet-layout-carry-service'
import type { applyLayout, coveredCellRefusal } from './sheet-layout-service'

/** A document's settings, as a batch carries them through. */
export type SheetSettings = NonNullable<SheetDocument['settings']>

/**
 * Why a batch was refused, as a code: the server's envelope entry carries it,
 * and the editor in the browser shows the word its page language gives it.
 */
export type SheetRefusalCode =
  | 'sheet-max-operations'
  | 'sheet-max-work'
  | 'sheet-max-cells'
  | 'sheet-max-bytes'
  | 'sheet-max-sheets'
  | 'sheet-off-grid'
  | 'sheet-outside'
  | 'sheet-not-a-range'
  | 'sheet-keeps-one-line'
  | 'sheet-keeps-one-sheet'
  | 'sheet-id-taken'
  | 'sheet-name-taken'
  | 'sheet-not-found'
  | 'sheet-formula-references'
  | 'sheet-formula-length'
  | 'sheet-formula-depth'
  | 'sheet-formula-range'
  | 'sheet-max-steps'
  | 'sheet-split-one-column'
  | 'sheet-split-columns'
  | 'sheet-range-holds-formula'
  | 'sheet-split-over-formula'
  | 'sheet-definition-name'
  | 'sheet-definition-taken'
  | 'sheet-function-parse'
  | 'sheet-function-reference'
  | 'sheet-freeze-cuts-merge'
  | 'sheet-hide-all'
  | 'sheet-group-overlap'
  | 'sheet-group-depth'
  | 'sheet-range-holds-merge'
  | 'sheet-max-merges'
  | 'sheet-max-spans'
  | 'sheet-find-pattern'
  | 'sheet-merge-single'
  | 'sheet-merge-overlap'
  | 'sheet-merged-cell'
  | 'sheet-group-not-found'
  | 'sheet-move-cuts-merge'
  | 'sheet-move-cuts-group'
  | 'sheet-goal-alone'
  | 'sheet-goal-set'
  | 'sheet-goal-changing'
  | 'sheet-goal-not-found'
  /** Never on the wire: the editor queues a batch that needs the layout engine until it loads. */
  | 'sheet-layout-not-loaded'
  | SheetNameRefusalCode

/** The refusal codes the server answers with: every one but the editor's own wait for its layout engine. */
export type SheetWireRefusalCode = Exclude<SheetRefusalCode, 'sheet-layout-not-loaded'>

/** Every refusal code the server answers with, in the order the manual lists them. */
export const SHEET_REFUSAL_CODES: readonly SheetWireRefusalCode[] = [
  'sheet-max-operations',
  'sheet-max-work',
  'sheet-max-cells',
  'sheet-max-bytes',
  'sheet-max-sheets',
  'sheet-off-grid',
  'sheet-outside',
  'sheet-not-a-range',
  'sheet-keeps-one-line',
  'sheet-keeps-one-sheet',
  'sheet-id-taken',
  'sheet-name-taken',
  'sheet-not-found',
  'sheet-name-characters',
  'sheet-name-spaces',
  'sheet-formula-references',
  'sheet-formula-length',
  'sheet-formula-depth',
  'sheet-formula-range',
  'sheet-max-steps',
  'sheet-split-one-column',
  'sheet-split-columns',
  'sheet-range-holds-formula',
  'sheet-split-over-formula',
  'sheet-definition-name',
  'sheet-definition-taken',
  'sheet-function-parse',
  'sheet-function-reference',
  'sheet-freeze-cuts-merge',
  'sheet-hide-all',
  'sheet-group-overlap',
  'sheet-group-depth',
  'sheet-range-holds-merge',
  'sheet-max-merges',
  'sheet-max-spans',
  'sheet-find-pattern',
  'sheet-merge-single',
  'sheet-merge-overlap',
  'sheet-merged-cell',
  'sheet-group-not-found',
  'sheet-move-cuts-merge',
  'sheet-move-cuts-group',
  'sheet-goal-alone',
  'sheet-goal-set',
  'sheet-goal-changing',
  'sheet-goal-not-found',
]

/** A batch refused whole: why, as a sentence and as a code. */
export interface SheetBatchRefusal {
  readonly kind: 'refused'
  readonly message: string
  readonly code: SheetRefusalCode
}

/** The refusal of a batch, naming why. */
export const refuse = (message: string, code: SheetRefusalCode): SheetBatchRefusal => ({
  kind: 'refused',
  message,
  code,
})

/** The last row a sheet may have. */
export const SHEET_LAST_ROW = SHEET_MAX_ROWS
/** The last column a sheet may have (XFD). */
export const SHEET_LAST_COLUMN = SHEET_MAX_COLUMNS

type Sheet = SheetDocument['sheets'][number]

/* eslint-disable functional/immutable-data, functional/no-expression-statements, functional/no-loop-statements, functional/prefer-immutable-types, no-restricted-syntax -- the working copy of one batch, local to one call: copying the cell map per operation is the cost this module exists to remove */

/** A sheet as the batch goes through it: its cells copied into a `Map` once it is reached. */
export interface WorkingSheet {
  readonly id: string
  name: string
  /** The key the name is compared by, computed when the copy opens and on a rename. */
  nameKey: string
  rowCount: number
  columnCount: number
  /** The cells as stored, read until the batch first reaches the sheet. */
  readonly stored: Sheet['cells']
  /** The batch's own copy of the cells, keyed by {@link keyOf}; absent until first reached. */
  copy: Map<number, SheetCell> | undefined
  /** The layout as stored, kept as it is unless an operation of the batch opens it. */
  readonly storedLayout: StoredLayout
  /** The batch's own copy of the layout (`sheet-layout-copy-service.ts`); absent until first needed. */
  layout: WorkingLayout | undefined
}

/** The document as a batch goes through it, and the cells it reached so far, by sheet id. */
export interface WorkingCopy {
  sheets: WorkingSheet[]
  readonly reached: Map<string, Set<number>>
  /**
   * The cells holding a formula, across the document: counted once when the
   * copy opens, then kept by the operations that write and clear cells (no
   * operation that moves a formula applies while it is above 0, see
   * `sheet-operation-service.ts` and `sheet-clean-up-service.ts`).
   */
  formulas: number
  /** The document's settings, changed by a `setSettings` operation; absent when never given. */
  settings: SheetSettings | undefined
  /**
   * What is left of the batch's work once its precheck is counted: what the
   * texts a replace builds may still spend, one unit for every 32 characters.
   */
  replaceUnits: number
  /** G: the characters the batch's replaces grew texts and formulas by, never going down. */
  grown: number
  /** N: the texts the batch's splits added beyond their source cells, never going down. */
  added: number
  /** How a `findReplace` runs, passed in by the caller; none where find and replace cannot run. */
  readonly find?: SheetFindEngine | undefined
  /** How a sheet's layout is changed, carried and checked, passed in; none where it cannot be. */
  readonly layoutEngine?: SheetLayoutEngine | undefined
}

type FindReplaceOperation = Extract<SheetOperation, { readonly op: 'findReplace' }>

/**
 * What runs a `findReplace`: its pattern's refusal, its compiled size, and the
 * operation itself. Passed in, never imported by the batch's algebra, so the
 * spreadsheet editor in the browser loads the matcher only with its find
 * chunk; the server always passes it.
 */
export interface SheetFindEngine {
  readonly refusalOf: (op: FindReplaceOperation) => SheetBatchRefusal | undefined
  readonly programSize: (op: FindReplaceOperation) => number
  readonly replace: (copy: WorkingCopy, op: FindReplaceOperation) => SheetBatchRefusal | undefined
}

/**
 * What changes, carries and checks a sheet's layout: the fourteen layout
 * operations, the write into a covered cell, and the carry and check of the
 * structural operations. Passed in like {@link SheetFindEngine}: the server
 * always passes it, the spreadsheet editor once its engine chunk has loaded.
 * A sheet with no layout never consults it.
 */
export interface SheetLayoutEngine {
  readonly applyLayout: typeof applyLayout
  readonly coveredCellRefusal: typeof coveredCellRefusal
  readonly insertLinesLayout: typeof insertLinesLayout
  readonly deleteLinesLayout: typeof deleteLinesLayout
  readonly movedLinesRefusal: typeof movedLinesRefusal
  readonly moveLinesLayout: typeof moveLinesLayout
  readonly shiftedCellsLayout: typeof shiftedCellsLayout
  readonly checkedLayout: typeof checkedLayout
}

/** The engines a batch is given: find and replace, and the layout. */
export interface SheetEngines {
  readonly find?: SheetFindEngine | undefined
  readonly layout?: SheetLayoutEngine | undefined
}

/** A cell's position as one number: the row, then the column, each from 1. */
export const keyOf = (row: number, column: number): number =>
  (row - 1) * SHEET_LAST_COLUMN + (column - 1)

/** The row of a cell key. */
export const rowOfKey = (key: number): number => Math.floor(key / SHEET_LAST_COLUMN) + 1

/** The column of a cell key. */
export const columnOfKey = (key: number): number => (key % SHEET_LAST_COLUMN) + 1

/** The A1 address of a cell key. */
export const addressOfKey = (key: number): string =>
  addressOf({ row: rowOfKey(key), column: columnOfKey(key) })

/** Whether a cell holds a value or a formula, rather than nothing. */
export const holdsSomething = (cell: SheetCell): boolean =>
  cell.f !== undefined || (cell.v !== undefined && cell.v !== null && cell.v !== '')

/** Whether a cell holds a formula. */
export const holdsFormula = (cell: SheetCell | undefined): boolean => cell?.f !== undefined

const formulasOf = (sheets: readonly Sheet[]): number =>
  sheets.reduce(
    (total, sheet) =>
      total + Object.values(sheet.cells).filter((cell) => holdsFormula(cell)).length,
    0
  )

/** The working copy of a stored document's sheets, nothing copied yet. */
export const openWorkingCopy = (
  sheets: readonly Sheet[],
  settings?: SheetSettings,
  replaceUnits: number = SHEET_MAX_WORK,
  engines: SheetEngines = {}
): WorkingCopy => ({
  find: engines.find,
  layoutEngine: engines.layout,
  formulas: formulasOf(sheets),
  settings,
  replaceUnits,
  grown: 0,
  added: 0,
  sheets: sheets.map((sheet) => ({
    id: sheet.id,
    name: sheet.name,
    nameKey: sheetNameKey(sheet.name),
    rowCount: sheet.rowCount,
    columnCount: sheet.columnCount,
    stored: sheet.cells,
    copy: undefined,
    storedLayout: storedLayoutOf(sheet),
    layout: undefined,
  })),
  reached: new Map(),
})

/** The sheet of the working copy with the id `id`, compared as a value, never as a key. */
export const workingSheetOf = (copy: WorkingCopy, id: string): WorkingSheet | undefined =>
  copy.sheets.find((sheet) => sheet.id === id)

/** A cell of a sheet as the batch sees it: from the batch's copy once made, as stored before. */
export const cellOfKey = (sheet: Readonly<WorkingSheet>, key: number): SheetCell | undefined =>
  sheet.copy === undefined ? sheet.stored[addressOfKey(key)] : sheet.copy.get(key)

/** The batch's copy of a sheet's cells, made the first time it is asked for. */
export const cellsOf = (sheet: WorkingSheet): Map<number, SheetCell> => {
  if (sheet.copy !== undefined) return sheet.copy
  const cells = new Map<number, SheetCell>()
  for (const address of Object.keys(sheet.stored)) {
    const position = positionOf(address)
    const cell = sheet.stored[address]
    if (position !== undefined && cell !== undefined) {
      cells.set(keyOf(position.row, position.column), cell)
    }
  }
  sheet.copy = cells
  return cells
}

/** The set of cells the batch reached on the sheet `id`. */
const reachedOn = (copy: WorkingCopy, id: string): Set<number> => {
  const known = copy.reached.get(id)
  if (known !== undefined) return known
  const created = new Set<number>()
  copy.reached.set(id, created)
  return created
}

/** Records the cells at `keys` as reached on the sheet `id`. */
export const reach = (copy: WorkingCopy, id: string, keys: Iterable<number>): void => {
  const reached = reachedOn(copy, id)
  for (const key of keys) reached.add(key)
}

/** Records the sheet `id` as reached, with no cell of it. */
export const touch = (copy: WorkingCopy, id: string): void => {
  reachedOn(copy, id)
}

/**
 * Moves every cell of `cells` where `target` says, in place: to another key,
 * nowhere (`undefined`, the cell is dropped), or where it is (its own key).
 */
export const relocate = (
  cells: Map<number, SheetCell>,
  target: (key: number) => number | undefined
): void => {
  const leaving: number[] = []
  const arriving: [number, SheetCell][] = []
  for (const [key, cell] of cells) {
    const next = target(key)
    if (next === key) continue
    leaving.push(key)
    if (next !== undefined) arriving.push([next, cell])
  }
  for (const key of leaving) cells.delete(key)
  for (const [key, cell] of arriving) cells.set(key, cell)
}

/** A sheet written back from its working copy: its cells keyed by A1 address again. */
const closedSheet = (sheet: WorkingSheet): Sheet => {
  const cells =
    sheet.copy === undefined
      ? sheet.stored
      : Object.fromEntries([...sheet.copy].map(([key, cell]) => [addressOfKey(key), cell]))
  const layout =
    sheet.layout === undefined
      ? Object.fromEntries(
          Object.entries(sheet.storedLayout).filter(([, value]) => value !== undefined)
        )
      : closedLayoutOf(sheet.layout)
  return {
    id: sheet.id,
    name: sheet.name,
    rowCount: sheet.rowCount,
    columnCount: sheet.columnCount,
    cells,
    ...layout,
  }
}

/** Every cell the batch reached, by sheet id, as it stands after the batch; `null` when empty. */
const closedReached = (
  copy: WorkingCopy
): Readonly<Record<string, Readonly<Record<string, SheetCell | null>>>> => {
  const entries: [string, Record<string, SheetCell | null>][] = []
  for (const sheet of copy.sheets) {
    const reached = copy.reached.get(sheet.id)
    if (reached === undefined || reached.size === 0) continue
    const cells = cellsOf(sheet)
    entries.push([
      sheet.id,
      // eslint-disable-next-line unicorn/no-null -- an emptied cell is answered as JSON null
      Object.fromEntries([...reached].map((key) => [addressOfKey(key), cells.get(key) ?? null])),
    ])
  }
  return Object.fromEntries(entries)
}

/** The working copy written back: the document's sheets and settings, and the cells the batch reached. */
export const closeWorkingCopy = (
  copy: WorkingCopy
): {
  readonly sheets: readonly Sheet[]
  readonly settings: SheetSettings | undefined
  readonly reached: Readonly<Record<string, Readonly<Record<string, SheetCell | null>>>>
} => ({
  sheets: copy.sheets.map(closedSheet),
  settings: copy.settings,
  reached: closedReached(copy),
})

/** The refusal of a place outside a sheet's rows and columns. */
export const outside = (sheet: WorkingSheet, what: string): SheetBatchRefusal =>
  refuse(
    `${what} is outside sheet "${sheet.name}" (${sheet.rowCount} rows, ${sheet.columnCount} columns)`,
    'sheet-outside'
  )

/** Whether a rectangle lies inside a sheet's rows and columns. */
export const fits = (sheet: WorkingSheet, rectangle: SheetRectangle): boolean =>
  rectangle.bottom <= sheet.rowCount && rectangle.right <= sheet.columnCount

/** Whether an operation's answer is the batch's refusal. */
export const isRefusal = (value: unknown): value is SheetBatchRefusal =>
  typeof value === 'object' && value !== null && 'kind' in value

/** The rectangle of `range` on `sheet`, or the refusal naming why it is not one. */
export const rectangleOn = (
  sheet: WorkingSheet,
  range: string
): SheetRectangle | SheetBatchRefusal => {
  const rectangle = rectangleOf(range)
  if (rectangle === undefined)
    return refuse(`"${range}" is not a cell range in A1 notation`, 'sheet-not-a-range')
  return fits(sheet, rectangle) ? rectangle : outside(sheet, range)
}

/**
 * The keys of the cells holding something inside `rectangle`, walking
 * whichever is smaller: the rectangle's cells, or the sheet's.
 */
export const keysInside = (cells: Map<number, SheetCell>, rectangle: SheetRectangle): number[] => {
  const height = rectangle.bottom - rectangle.top + 1
  const width = rectangle.right - rectangle.left + 1
  if (height * width > cells.size) {
    return [...cells.keys()].filter((key) =>
      isInside({ row: rowOfKey(key), column: columnOfKey(key) }, rectangle)
    )
  }
  return Array.from({ length: height }, (_row, r) =>
    Array.from({ length: width }, (_column, c) => keyOf(rectangle.top + r, rectangle.left + c))
  )
    .flat()
    .filter((key) => cells.has(key))
}
