/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One operation of a batch, applied to the batch's working copy
 * (`sheet-working-copy-service.ts`) in place.
 *
 * An operation that cannot apply (an unknown sheet, a cell outside its sheet,
 * the last sheet deleted, a name taken) answers the refusal of the whole
 * batch, and leaves the working copy as it found it: every check is made
 * before the first cell moves.
 */

import { isInside, positionOf, rangeOf } from './sheet-address-service'
import { SHEET_DEFAULT_COLUMNS, SHEET_DEFAULT_ROWS, SHEET_MAX_SHEETS } from './sheet-ceilings'
import {
  applyCleanUp,
  applySettings,
  isCleanUpOperation,
  type SheetCleanUpOperation,
} from './sheet-clean-up-service'
import { lineOf } from './sheet-layout-copy-service'
import {
  hasLayout,
  isLayoutOperation,
  writesBesideMerges,
  type SheetLayoutOperation,
} from './sheet-layout-reading-service'
import { sheetNameCheck, sheetNameKey } from './sheet-name-validation'
import {
  addressOfKey,
  cellOfKey,
  cellsOf,
  columnOfKey,
  fits,
  holdsFormula,
  holdsSomething,
  isRefusal,
  keyOf,
  keysInside,
  outside,
  reach,
  rectangleOn,
  refuse,
  relocate,
  rowOfKey,
  SHEET_LAST_COLUMN,
  SHEET_LAST_ROW,
  touch,
  workingSheetOf,
  type SheetBatchRefusal,
  type WorkingCopy,
  type WorkingSheet,
} from './sheet-working-copy-service'
import type { SheetCell } from './sheet-field-document'
import type { SheetOperation } from './sheet-field-operations'

/* eslint-disable functional/immutable-data, functional/no-expression-statements, functional/prefer-immutable-types -- each operation changes the batch's one working copy in place (see sheet-working-copy-service.ts): copying the cell map per operation is the cost this module removes */

type Op<T extends SheetOperation['op']> = Extract<SheetOperation, { readonly op: T }>

/** What one operation answers: nothing when it applied, the batch's refusal otherwise. */
type Applied = SheetBatchRefusal | undefined

/** The cell a `setCells` entry writes: a value, or a formula, never both. */
const cellOf = (input: { readonly value?: unknown; readonly formula?: string }): SheetCell =>
  input.formula === undefined
    ? // eslint-disable-next-line unicorn/no-null -- a cell written empty holds JSON null, as sent
      { v: (input.value ?? null) as SheetCell['v'] }
    : { f: input.formula }

/** Rows or columns, the two axes a line operation runs along. */
type Axis = 'rows' | 'columns'

const lineCount = (sheet: WorkingSheet, axis: Axis) =>
  axis === 'rows' ? sheet.rowCount : sheet.columnCount

const lineOfKey = (key: number, axis: Axis) => (axis === 'rows' ? rowOfKey(key) : columnOfKey(key))

const withLine = (key: number, axis: Axis, line: number): number =>
  axis === 'rows' ? keyOf(line, columnOfKey(key)) : keyOf(rowOfKey(key), line)

const lineLabel = (axis: Axis) => (axis === 'rows' ? 'Row' : 'Column')

const lastLine = (axis: Axis) => (axis === 'rows' ? SHEET_LAST_ROW : SHEET_LAST_COLUMN)

/** A run of lines moved above line `to`, counted before the move. */
interface LineMove {
  readonly from: number
  readonly count: number
  readonly to: number
}

/** Where a line outside the moved run goes: it makes room, or closes the gap. */
const shiftedLine = (line: number, { from, count, to }: LineMove): number => {
  if (to < from && line >= to && line < from) return line + count
  if (to > from + count && line >= from + count && line < to) return line - count
  return line
}

/**
 * Where line `line` goes when `count` lines from `from` move above line `to`
 * (counted before the move). A move into itself leaves every line in place.
 */
const movedLine = (line: number, move: LineMove): number => {
  const { from, count, to } = move
  if (to >= from && to <= from + count) return line
  if (line < from || line >= from + count) return shiftedLine(line, move)
  return to < from ? to + (line - from) : to - count + (line - from)
}

/** A structural change of one sheet: every cell that held something before or after, reached. */
const restructure = (
  copy: WorkingCopy,
  sheet: WorkingSheet,
  target: (key: number) => number | undefined
): Applied => {
  const cells = cellsOf(sheet)
  reach(copy, sheet.id, cells.keys())
  relocate(cells, target)
  reach(copy, sheet.id, cells.keys())
  return undefined
}

const setCells = (copy: WorkingCopy, sheet: WorkingSheet, op: Op<'setCells'>): Applied => {
  const entries = Object.entries(op.cells)
  const positions = entries.map(([address]) => positionOf(address))
  const stray = entries.findIndex((_entry, index) => {
    const position = positions[index]
    return (
      position === undefined || position.row > sheet.rowCount || position.column > sheet.columnCount
    )
  })
  if (stray !== -1) return outside(sheet, `Cell ${entries[stray]?.[0] ?? ''}`)
  const covered = copy.layoutEngine?.coveredCellRefusal(
    sheet,
    positions.map((position) => keyOf(position!.row, position!.column)),
    addressOfKey
  )
  if (covered !== undefined) return covered
  const cells = cellsOf(sheet)
  const keys = entries.map(([, input], index) => {
    const position = positions[index]!
    const key = keyOf(position.row, position.column)
    const written = cellOf(input)
    copy.formulas += Number(holdsFormula(written)) - Number(holdsFormula(cells.get(key)))
    cells.set(key, written)
    return key
  })
  reach(copy, sheet.id, keys)
  return undefined
}

const clearRange = (copy: WorkingCopy, sheet: WorkingSheet, op: Op<'clearRange'>): Applied => {
  const rectangle = rectangleOn(sheet, op.range)
  if (isRefusal(rectangle)) return rectangle
  const cells = cellsOf(sheet)
  const cleared = keysInside(cells, rectangle)
  cleared.forEach((key) => {
    if (holdsFormula(cells.get(key))) copy.formulas -= 1
    cells.delete(key)
  })
  reach(copy, sheet.id, cleared)
  return undefined
}

/** The cell at an address the schema already read as one, as the batch sees it. */
const cellAt = (sheet: WorkingSheet, address: string): SheetCell | undefined => {
  const position = positionOf(address)
  return position === undefined ? undefined : cellOfKey(sheet, keyOf(position.row, position.column))
}

/** Whether a cell is empty or holds a number: the only cells a goal seek may change. */
const holdsNumberOrNothing = (cell: SheetCell | undefined): boolean =>
  cell === undefined ||
  (cell.f === undefined &&
    cell.e === undefined &&
    (cell.v === undefined || cell.v === null || cell.v === '' || typeof cell.v === 'number'))

/**
 * A goal seek judged before any computation, writing nothing: both cells
 * inside the sheet, `set` holding a formula, `changing` a number or nothing.
 * The search itself runs in the server's recalculation.
 */
const judgeGoalSeek = (sheet: WorkingSheet, op: Op<'goalSeek'>): Applied => {
  const stray = [op.set, op.changing].find((address) => {
    const position = positionOf(address)
    return (
      position === undefined || position.row > sheet.rowCount || position.column > sheet.columnCount
    )
  })
  if (stray !== undefined) return outside(sheet, `Cell ${stray}`)
  if (!holdsFormula(cellAt(sheet, op.set)))
    return refuse(
      `Cell ${op.set} holds no formula: goal seek needs the formula whose value it sets`,
      'sheet-goal-set'
    )
  return holdsNumberOrNothing(cellAt(sheet, op.changing))
    ? undefined
    : refuse(
        `Cell ${op.changing} holds a formula or a text: goal seek changes a cell holding a number, or an empty one`,
        'sheet-goal-changing'
      )
}

/** Lines inserted or deleted: along which axis, from which line, how many. */
interface LineSpan {
  readonly axis: Axis
  readonly at: number
  readonly count: number
}

const resize = (sheet: WorkingSheet, axis: Axis, count: number): void => {
  if (axis === 'rows') sheet.rowCount = count
  else sheet.columnCount = count
}

/**
 * The refusal of an insertion that would push a cell holding something past
 * the last row or column a sheet may have: `pushed` says where a cell goes,
 * along `axis`. An empty cell pushed past the edge is simply dropped.
 */
const pushedOffTheGrid = (
  sheet: WorkingSheet,
  axis: Axis,
  pushed: (key: number) => number
): Applied => {
  const limit = lastLine(axis)
  const first = [...cellsOf(sheet)].find(
    ([key, cell]) => pushed(key) > limit && holdsSomething(cell)
  )
  if (first === undefined) return undefined
  const edge =
    axis === 'rows' ? `last row a sheet may have (${limit})` : 'last column a sheet may have (XFD)'
  return refuse(`Cell ${addressOfKey(first[0])} would be pushed past the ${edge}`, 'sheet-off-grid')
}

const insertLines = (
  copy: WorkingCopy,
  sheet: WorkingSheet,
  { axis, at, count }: LineSpan
): Applied => {
  const size = lineCount(sheet, axis)
  if (at > size + 1) return outside(sheet, `${lineLabel(axis)} ${at}`)
  const limit = lastLine(axis)
  const lineAfter = (key: number) => {
    const line = lineOfKey(key, axis)
    return line >= at ? line + count : line
  }
  const offGrid = pushedOffTheGrid(sheet, axis, lineAfter)
  if (offGrid !== undefined) return offGrid
  restructure(copy, sheet, (key) => {
    const next = lineAfter(key)
    return next > limit ? undefined : withLine(key, axis, next)
  })
  const cut = copy.layoutEngine?.insertLinesLayout(sheet, { axis, at, count }, limit)
  if (cut !== undefined) return cut
  resize(sheet, axis, Math.min(size + count, limit))
  return undefined
}

const deleteLines = (
  copy: WorkingCopy,
  sheet: WorkingSheet,
  { axis, at, count }: LineSpan
): Applied => {
  const size = lineCount(sheet, axis)
  if (at > size) return outside(sheet, `${lineLabel(axis)} ${at}`)
  const removed = Math.min(count, size - at + 1)
  if (removed >= size) {
    return refuse(
      `A sheet keeps at least one ${axis === 'rows' ? 'row' : 'column'}`,
      'sheet-keeps-one-line'
    )
  }
  restructure(copy, sheet, (key) => {
    const line = lineOfKey(key, axis)
    if (line < at) return key
    return line < at + removed ? undefined : withLine(key, axis, line - removed)
  })
  copy.layoutEngine?.deleteLinesLayout(sheet, { axis, at, removed })
  resize(sheet, axis, size - removed)
  return undefined
}

const moveLines = (copy: WorkingCopy, sheet: WorkingSheet, axis: Axis, move: LineMove): Applied => {
  const size = lineCount(sheet, axis)
  if (move.from + move.count - 1 > size) return outside(sheet, `${lineLabel(axis)} ${move.from}`)
  if (move.to > size + 1) return outside(sheet, `${lineLabel(axis)} ${move.to}`)
  const inPlace = move.to >= move.from && move.to <= move.from + move.count
  const carried = { axis, ...move, target: (line: number) => movedLine(line, move) }
  const cut = inPlace ? undefined : copy.layoutEngine?.movedLinesRefusal(sheet, carried)
  if (cut !== undefined) return cut
  if (!inPlace) copy.layoutEngine?.moveLinesLayout(sheet, carried)
  return restructure(copy, sheet, (key) =>
    withLine(key, axis, movedLine(lineOfKey(key, axis), move))
  )
}

/** The sheet grown, if needed, to hold every cell it now has. */
const growToFit = (sheet: WorkingSheet): void => {
  const keys = [...cellsOf(sheet).keys()]
  const bottom = keys.reduce((most, key) => Math.max(most, rowOfKey(key)), 0)
  const right = keys.reduce((most, key) => Math.max(most, columnOfKey(key)), 0)
  sheet.rowCount = Math.min(Math.max(sheet.rowCount, bottom), SHEET_LAST_ROW)
  sheet.columnCount = Math.min(Math.max(sheet.columnCount, right), SHEET_LAST_COLUMN)
}

const insertCells = (copy: WorkingCopy, sheet: WorkingSheet, op: Op<'insertCells'>): Applied => {
  const box = rectangleOn(sheet, op.range)
  if (isRefusal(box)) return box
  const down = op.shift === 'down'
  const by = down ? box.bottom - box.top + 1 : box.right - box.left + 1
  const shifted = (key: number): boolean => {
    const row = rowOfKey(key)
    const column = columnOfKey(key)
    return down
      ? column >= box.left && column <= box.right && row >= box.top
      : row >= box.top && row <= box.bottom && column >= box.left
  }
  const axis = down ? 'rows' : 'columns'
  const lineAfter = (key: number) => lineOfKey(key, axis) + (shifted(key) ? by : 0)
  const offGrid = pushedOffTheGrid(sheet, axis, lineAfter)
  if (offGrid !== undefined) return offGrid
  const limit = lastLine(axis)
  const region = down ? { ...box, bottom: SHEET_LAST_ROW } : { ...box, right: SHEET_LAST_COLUMN }
  const cut = copy.layoutEngine?.shiftedCellsLayout(sheet, {
    shifted: region,
    by: down ? { rows: by, columns: 0 } : { rows: 0, columns: by },
  })
  if (cut !== undefined) return cut
  restructure(copy, sheet, (key) => {
    if (!shifted(key)) return key
    const next = lineAfter(key)
    return next > limit ? undefined : withLine(key, axis, next)
  })
  growToFit(sheet)
  return undefined
}

const deleteCells = (copy: WorkingCopy, sheet: WorkingSheet, op: Op<'deleteCells'>): Applied => {
  const box = rectangleOn(sheet, op.range)
  if (isRefusal(box)) return box
  const height = box.bottom - box.top + 1
  const width = box.right - box.left + 1
  const up = op.shift === 'up'
  const cut = copy.layoutEngine?.shiftedCellsLayout(sheet, {
    shifted: up
      ? { ...box, top: box.bottom + 1, bottom: SHEET_LAST_ROW }
      : { ...box, left: box.right + 1, right: SHEET_LAST_COLUMN },
    by: up ? { rows: -height, columns: 0 } : { rows: 0, columns: -width },
    cleared: box,
  })
  if (cut !== undefined) return cut
  return restructure(copy, sheet, (key) => {
    const row = rowOfKey(key)
    const column = columnOfKey(key)
    if (isInside({ row, column }, box)) return undefined
    if (op.shift === 'up') {
      const inColumns = column >= box.left && column <= box.right
      return inColumns && row > box.bottom ? keyOf(row - height, column) : key
    }
    const inRows = row >= box.top && row <= box.bottom
    return inRows && column > box.right ? keyOf(row, column - width) : key
  })
}

const moveRange = (copy: WorkingCopy, sheet: WorkingSheet, op: Op<'moveRange'>): Applied => {
  const source = rectangleOn(sheet, op.range)
  if (isRefusal(source)) return source
  const target = positionOf(op.to)
  if (target === undefined)
    return refuse(`"${op.to}" is not a cell address in A1 notation`, 'sheet-not-a-range')
  const rows = target.row - source.top
  const columns = target.column - source.left
  const destination = {
    top: source.top + rows,
    bottom: source.bottom + rows,
    left: source.left + columns,
    right: source.right + columns,
  }
  if (!fits(sheet, destination)) return outside(sheet, rangeOf(destination))
  const cut = copy.layoutEngine?.shiftedCellsLayout(sheet, {
    shifted: source,
    by: { rows, columns },
    cleared: destination,
  })
  if (cut !== undefined) return cut
  return restructure(copy, sheet, (key) => {
    const position = { row: rowOfKey(key), column: columnOfKey(key) }
    if (isInside(position, source)) return keyOf(position.row + rows, position.column + columns)
    return isInside(position, destination) ? undefined : key
  })
}

/** The sheet already named `key`, other than `except`: keys compared, never normalised again. */
const sheetKeyed = (copy: WorkingCopy, key: string, except?: string) =>
  copy.sheets.find((sheet) => sheet.id !== except && sheet.nameKey === key)

/** The refusal of a name a sheet may not have, carrying its code. */
const nameRefusal = (name: string): Applied => {
  const verdict = sheetNameCheck(name)
  return verdict === true ? undefined : refuse(verdict.message, verdict.code)
}

const addSheet = (copy: WorkingCopy, op: Op<'addSheet'>): Applied => {
  const badName = nameRefusal(op.name)
  if (badName !== undefined) return badName
  if (workingSheetOf(copy, op.id) !== undefined) {
    return refuse(`The document already has a sheet with the id "${op.id}"`, 'sheet-id-taken')
  }
  const nameKey = sheetNameKey(op.name)
  if (sheetKeyed(copy, nameKey) !== undefined) {
    return refuse(`The document already has a sheet named "${op.name}"`, 'sheet-name-taken')
  }
  if (copy.sheets.length >= SHEET_MAX_SHEETS) {
    return refuse(`A document holds at most ${SHEET_MAX_SHEETS} sheets`, 'sheet-max-sheets')
  }
  copy.sheets = [
    ...copy.sheets,
    {
      ...{ id: op.id, name: op.name, nameKey, stored: {}, copy: undefined },
      ...{ storedLayout: {}, layout: undefined },
      ...{ rowCount: SHEET_DEFAULT_ROWS, columnCount: SHEET_DEFAULT_COLUMNS },
    },
  ]
  return undefined
}

const renameSheet = (copy: WorkingCopy, sheet: WorkingSheet, op: Op<'renameSheet'>): Applied => {
  const badName = nameRefusal(op.name)
  if (badName !== undefined) return badName
  const nameKey = sheetNameKey(op.name)
  if (sheetKeyed(copy, nameKey, sheet.id) !== undefined) {
    return refuse(`The document already has a sheet named "${op.name}"`, 'sheet-name-taken')
  }
  sheet.name = op.name
  sheet.nameKey = nameKey
  touch(copy, sheet.id)
  return undefined
}

const deleteSheet = (copy: WorkingCopy, sheet: WorkingSheet): Applied => {
  if (copy.sheets.length === 1)
    return refuse('A document keeps at least one sheet', 'sheet-keeps-one-sheet')
  copy.sheets = copy.sheets.filter((candidate) => candidate.id !== sheet.id)
  copy.reached.delete(sheet.id)
  return undefined
}

type SheetOp = Exclude<SheetOperation, Op<'addSheet' | 'setSettings' | 'findReplace'>>
type RowOp = Op<'insertRows' | 'deleteRows' | 'moveRows'>
type ColumnOp = Op<'insertColumns' | 'deleteColumns' | 'moveColumns'>

const onRows = (copy: WorkingCopy, sheet: WorkingSheet, op: RowOp): Applied => {
  if (op.op === 'moveRows') return moveLines(copy, sheet, 'rows', op)
  const span = { axis: 'rows' as const, at: op.at, count: op.count }
  return op.op === 'insertRows' ? insertLines(copy, sheet, span) : deleteLines(copy, sheet, span)
}

const onColumns = (copy: WorkingCopy, sheet: WorkingSheet, op: ColumnOp): Applied => {
  if (op.op === 'moveColumns') {
    const move = { from: lineOf(op.from), count: op.count, to: lineOf(op.to) }
    return moveLines(copy, sheet, 'columns', move)
  }
  const span = { axis: 'columns' as const, at: lineOf(op.at), count: op.count }
  return op.op === 'insertColumns' ? insertLines(copy, sheet, span) : deleteLines(copy, sheet, span)
}

const isRowOp = (op: SheetOp): op is RowOp =>
  op.op === 'insertRows' || op.op === 'deleteRows' || op.op === 'moveRows'

const isColumnOp = (op: SheetOp): op is ColumnOp =>
  op.op === 'insertColumns' || op.op === 'deleteColumns' || op.op === 'moveColumns'

/** A cell or sheet operation on a sheet the batch named, which exists. */
const onCellsOrSheet = (
  copy: WorkingCopy,
  sheet: WorkingSheet,
  op: Exclude<SheetOp, RowOp | ColumnOp | SheetCleanUpOperation | SheetLayoutOperation>
): Applied => {
  switch (op.op) {
    case 'setCells':
      return setCells(copy, sheet, op)
    case 'clearRange':
      return clearRange(copy, sheet, op)
    case 'insertCells':
      return insertCells(copy, sheet, op)
    case 'deleteCells':
      return deleteCells(copy, sheet, op)
    case 'moveRange':
      return moveRange(copy, sheet, op)
    case 'renameSheet':
      return renameSheet(copy, sheet, op)
    case 'deleteSheet':
      return deleteSheet(copy, sheet)
    case 'goalSeek':
      return judgeGoalSeek(sheet, op)
  }
}

/** One operation on a sheet the batch named, which exists. */
const onSheet = (copy: WorkingCopy, sheet: WorkingSheet, op: SheetOp): Applied => {
  if (isRowOp(op)) return onRows(copy, sheet, op)
  if (isColumnOp(op)) return onColumns(copy, sheet, op)
  if (isCleanUpOperation(op)) return applyCleanUp(copy, sheet, op)
  if (isLayoutOperation(op)) {
    return copy.layoutEngine === undefined
      ? layoutCannotRun()
      : copy.layoutEngine.applyLayout(copy, sheet, op)
  }
  return onCellsOrSheet(copy, sheet, op)
}

/** The operations refused while the document holds a formula or a named range: they would move what it reads. */
export const MOVES_REFERENCES: ReadonlySet<SheetOperation['op']> = new Set([
  'insertRows',
  'deleteRows',
  'moveRows',
  'insertColumns',
  'deleteColumns',
  'moveColumns',
  'insertCells',
  'deleteCells',
  'moveRange',
  'renameSheet',
  'deleteSheet',
])

/**
 * The refusal of an operation that would move what a formula reads, while
 * the document holds one: a formula's references are not rewritten yet, so
 * moving rows, columns, cells or sheets would leave it reading the wrong cells.
 */
const formulaReferencesRefusal = (copy: WorkingCopy, op: SheetOperation): Applied =>
  copy.formulas > 0 && MOVES_REFERENCES.has(op.op)
    ? refuse(
        'This document holds formulas, and their references are not rewritten yet: rows, columns and cells cannot be inserted, deleted or moved, nor sheets renamed or deleted, while it holds one',
        'sheet-formula-references'
      )
    : undefined

/**
 * One operation applied to the batch's working copy, in place: nothing when
 * it applied, the refusal of the whole batch when it cannot.
 */
export const applyOperation = (copy: WorkingCopy, op: SheetOperation): Applied => {
  const guarded = formulaReferencesRefusal(copy, op)
  if (guarded !== undefined) return guarded
  if (op.op === 'addSheet') return addSheet(copy, op)
  if (op.op === 'setSettings') return applySettings(copy, op)
  if (op.op === 'findReplace') {
    return copy.find === undefined ? findCannotRun() : copy.find.replace(copy, op)
  }
  const sheet = workingSheetOf(copy, op.sheet)
  if (sheet === undefined) {
    return refuse(`The document has no sheet with the id "${op.sheet}"`, 'sheet-not-found')
  }
  return onLaidOutSheet(copy, sheet, op)
}

/** One operation on its sheet, waiting for the layout engine if it needs it, the layout checked after a move. */
const onLaidOutSheet = (copy: WorkingCopy, sheet: WorkingSheet, op: SheetOp): Applied => {
  if (waitsForLayout(copy, sheet, op)) return layoutCannotRun()
  const applied = onSheet(copy, sheet, op)
  return (
    applied ??
    (MOVES_LINES_OR_CELLS.has(op.op) ? copy.layoutEngine?.checkedLayout(sheet) : undefined)
  )
}

/**
 * Whether an operation needs the layout engine and none was passed in: a
 * layout operation, or any operation on a laid-out sheet but a write of cells
 * no merge can cover. A sheet with no layout never consults it, since every
 * carry and check of an empty layout is nothing.
 */
const waitsForLayout = (copy: WorkingCopy, sheet: WorkingSheet, op: SheetOperation): boolean =>
  copy.layoutEngine === undefined &&
  (isLayoutOperation(op) ||
    (hasLayout(sheet) && !(op.op === 'setCells' && writesBesideMerges(sheet, op))))

/**
 * The refusal of an operation that needs the layout engine where none was
 * passed in. The server always passes it, so this never reaches the wire:
 * the spreadsheet editor queues the batch until its engine chunk has loaded.
 */
export const layoutCannotRun = (): SheetBatchRefusal =>
  refuse('The layout of this sheet cannot be changed here yet', 'sheet-layout-not-loaded')

/** The refusal of a find and replace where no find engine was passed in. */
export const findCannotRun = (): SheetBatchRefusal =>
  refuse('Find and replace cannot run here', 'sheet-find-pattern')

/** The operations that move rows, columns or cells: the layout is checked after each. */
const MOVES_LINES_OR_CELLS: ReadonlySet<SheetOperation['op']> = new Set([
  'insertRows',
  'deleteRows',
  'moveRows',
  'insertColumns',
  'deleteColumns',
  'moveColumns',
  'insertCells',
  'deleteCells',
  'moveRange',
])
