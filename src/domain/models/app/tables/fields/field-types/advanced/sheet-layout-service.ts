/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The layout operations of a batch, applied to its working copy in place:
 * cells merged and unmerged, rows and columns frozen, hidden and shown,
 * grouped, ungrouped, collapsed and expanded, and resized; and the checks
 * the cell operations make against the merged ranges (a write into a covered
 * cell, a removal or a shuffle over a merge).
 *
 * None of them moves a cell. Each is charged before the batch starts
 * (`sheet-batch-service.ts`): one cell plus the merged ranges and spans its
 * sheet holds, and a merge also the cells it clears. Every check is made
 * before the layout or a cell changes, so a refused operation leaves the
 * working copy as it found it. Pure for its callers: no I/O, no Effect; the
 * editor in the browser applies batches with it too.
 */

import {
  columnLettersOf,
  rangeOf,
  rectanglesOverlap,
  type SheetRectangle,
} from './sheet-address-service'
import { SHEET_MAX_GROUP_DEPTH, SHEET_MAX_MERGES, SHEET_MAX_SPANS } from './sheet-ceilings'
import { coveredCellOf } from './sheet-cover-sweep-service'
import {
  byGroupOrder,
  groupLevelsOf,
  lastOf,
  lineOf,
  type AxisLayout,
  type LayoutAxis,
  type LineGroup,
} from './sheet-layout-copy-service'
import {
  hasLayout,
  layoutOf,
  mergesOf,
  type SheetLayoutOperation,
} from './sheet-layout-reading-service'
import {
  axisLayoutOf,
  runLabelOf,
  undrawnLinesOf,
  withSize,
  withSpanAdded,
  withSpanRemoved,
} from './sheet-layout-span-service'
import {
  cellsOf,
  columnOfKey,
  holdsFormula,
  isRefusal,
  keyOf,
  keysInside,
  outside,
  reach,
  rectangleOn,
  refuse,
  rowOfKey,
  type SheetBatchRefusal,
  type WorkingCopy,
  type WorkingSheet,
} from './sheet-working-copy-service'
import type { SheetOperation } from './sheet-field-operations'

/* eslint-disable functional/immutable-data, functional/no-expression-statements, functional/no-let, functional/no-loop-statements, functional/prefer-immutable-types -- each operation changes the batch's one working copy in place (see sheet-working-copy-service.ts) */

type Op<T extends SheetOperation['op']> = Extract<SheetOperation, { readonly op: T }>

/** What one operation answers: nothing when it applied, the batch's refusal otherwise. */
type Applied = SheetBatchRefusal | undefined

const lineCountOf = (sheet: WorkingSheet, axis: LayoutAxis): number =>
  axis === 'rows' ? sheet.rowCount : sheet.columnCount

const capitalOf = (axis: LayoutAxis) => (axis === 'rows' ? 'Rows' : 'Columns')

/** Whether `inner` lies wholly inside `outer`. */
export const isWithin = (inner: SheetRectangle, outer: SheetRectangle): boolean =>
  inner.top >= outer.top &&
  inner.bottom <= outer.bottom &&
  inner.left >= outer.left &&
  inner.right <= outer.right

// ─── Merged cells ───────────────────────────────────────────────────────────

/** The merges a `mergeCells` makes over its range. */
const piecesOf = (box: SheetRectangle, how: Op<'mergeCells'>['how']): SheetRectangle[] => {
  if (how === 'all') return [box]
  if (how === 'horizontally') {
    return Array.from({ length: box.bottom - box.top + 1 }, (_row, r) => ({
      ...box,
      top: box.top + r,
      bottom: box.top + r,
    }))
  }
  return Array.from({ length: box.right - box.left + 1 }, (_column, c) => ({
    ...box,
    left: box.left + c,
    right: box.left + c,
  }))
}

/** Whether a frozen edge after line `edge` falls inside the lines `low` to `high`. */
const across = (low: number, high: number, edge: number) => edge > 0 && low <= edge && edge < high

/** The refusal of a merge a frozen edge would cut. */
export const freezeCutRefusal = (
  merges: readonly SheetRectangle[],
  frozen: { readonly rows: number; readonly columns: number }
): Applied => {
  for (const merge of merges) {
    if (across(merge.top, merge.bottom, frozen.rows)) {
      return refuse(
        `The merged cells ${rangeOf(merge)} would be cut by the frozen rows' edge after row ${frozen.rows}`,
        'sheet-freeze-cuts-merge'
      )
    }
    if (across(merge.left, merge.right, frozen.columns)) {
      return refuse(
        `The merged cells ${rangeOf(merge)} would be cut by the frozen columns' edge after column ${columnLettersOf(frozen.columns)}`,
        'sheet-freeze-cuts-merge'
      )
    }
  }
  return undefined
}

export const mergesRefusal = (sheet: WorkingSheet, count: number): Applied =>
  count > SHEET_MAX_MERGES
    ? refuse(
        `A sheet holds at most ${SHEET_MAX_MERGES} merged ranges; this change would give sheet ${sheet.id} ${count}`,
        'sheet-max-merges'
      )
    : undefined

/** The judgement of a merge: its refusal, or the merges it makes and those it replaces. */
const judgedMerge = (
  sheet: WorkingSheet,
  op: Op<'mergeCells'>,
  box: SheetRectangle
): SheetBatchRefusal | { readonly pieces: SheetRectangle[] } => {
  const pieces = piecesOf(box, op.how)
  if (pieces.some((piece) => piece.top === piece.bottom && piece.left === piece.right)) {
    return refuse(
      `Range ${op.range} merged ${op.how} leaves a single cell to merge`,
      'sheet-merge-single'
    )
  }
  const layout = layoutOf(sheet)
  let replaced = 0
  for (const merge of layout.merges) {
    if (isWithin(merge, box)) replaced += 1
    else if (rectanglesOverlap(merge, box)) {
      return refuse(
        `Range ${op.range} cuts through the merged cells ${rangeOf(merge)}: choose a range holding every merged cell it touches`,
        'sheet-merge-overlap'
      )
    }
  }
  const frozen = { rows: layout.rows.frozen, columns: layout.columns.frozen }
  return (
    freezeCutRefusal(pieces, frozen) ??
    mergesRefusal(sheet, layout.merges.length - replaced + pieces.length) ?? { pieces }
  )
}

const mergeCells = (copy: WorkingCopy, sheet: WorkingSheet, op: Op<'mergeCells'>): Applied => {
  const box = rectangleOn(sheet, op.range)
  if (isRefusal(box)) return box
  const judged = judgedMerge(sheet, op, box)
  if (isRefusal(judged)) return judged
  const layout = layoutOf(sheet)
  layout.merges = [...layout.merges.filter((merge) => !isWithin(merge, box)), ...judged.pieces]
  // One walk over the range's cells, whichever is smaller: each cell is the
  // anchor of its piece (its row's first cell, its column's top cell, the
  // range's top-left cell) or a covered cell, emptied as `clearRange` empties.
  const cells = cellsOf(sheet)
  const isAnchor = (key: number) =>
    (op.how === 'vertically' || columnOfKey(key) === box.left) &&
    (op.how === 'horizontally' || rowOfKey(key) === box.top)
  const cleared = keysInside(cells, box).filter((key) => !isAnchor(key))
  for (const key of cleared) {
    if (holdsFormula(cells.get(key))) copy.formulas -= 1
    cells.delete(key)
  }
  reach(copy, sheet.id, cleared)
  return undefined
}

const unmergeCells = (sheet: WorkingSheet, op: Op<'unmergeCells'>): Applied => {
  const box = rectangleOn(sheet, op.range)
  if (isRefusal(box)) return box
  if (!hasLayout(sheet)) return undefined
  const layout = layoutOf(sheet)
  layout.merges = layout.merges.filter((merge) => !rectanglesOverlap(merge, box))
  return undefined
}

// ─── Frozen panes ───────────────────────────────────────────────────────────

const setFrozen = (sheet: WorkingSheet, op: Op<'setFrozen'>): Applied => {
  if (op.rows !== undefined && op.rows > sheet.rowCount) return outside(sheet, `Row ${op.rows}`)
  if (op.columns !== undefined && op.columns > sheet.columnCount) {
    return outside(sheet, `Column ${columnLettersOf(op.columns)}`)
  }
  const layout = layoutOf(sheet)
  const frozen = {
    rows: op.rows ?? layout.rows.frozen,
    columns: op.columns ?? layout.columns.frozen,
  }
  const cut = freezeCutRefusal(layout.merges, frozen)
  if (cut !== undefined) return cut
  layout.rows.frozen = frozen.rows
  layout.columns.frozen = frozen.columns
  return undefined
}

// ─── Hidden lines, groups and sizes ─────────────────────────────────────────

const SPAN_KINDS = {
  hidden: { rows: 'hidden rows', columns: 'hidden columns' },
  groups: { rows: 'row groups', columns: 'column groups' },
  sizes: { rows: 'row heights', columns: 'column widths' },
} as const

export const spansRefusal = (
  sheet: WorkingSheet,
  kind: keyof typeof SPAN_KINDS,
  axis: LayoutAxis,
  count: number
): Applied =>
  count > SHEET_MAX_SPANS
    ? refuse(
        `A sheet holds at most ${SHEET_MAX_SPANS} spans of ${SPAN_KINDS[kind][axis]}; this change would give sheet ${sheet.id} ${count}`,
        'sheet-max-spans'
      )
    : undefined

/** The refusal of an axis on which every line would be hidden or collapsed. */
export const hideAllRefusal = (sheet: WorkingSheet, axis: LayoutAxis, next: AxisLayout): Applied =>
  undrawnLinesOf(next) >= lineCountOf(sheet, axis)
    ? refuse('A sheet keeps at least one row and one column shown', 'sheet-hide-all')
    : undefined

/** A run of lines an operation names: its axis, its first line and how many. */
interface Run {
  readonly axis: LayoutAxis
  readonly from: number
  readonly count: number
}

/** The refusal of a run reaching past its sheet's lines. */
const runOutside = (sheet: WorkingSheet, run: Run): Applied =>
  lastOf(run) > lineCountOf(sheet, run.axis)
    ? outside(sheet, `${capitalOf(run.axis)} ${runLabelOf(run.axis, run.from, run.count)}`)
    : undefined

const hideLines = (sheet: WorkingSheet, run: Run, hide: boolean): Applied => {
  const axis = axisLayoutOf(layoutOf(sheet), run.axis)
  const hidden = hide
    ? withSpanAdded(axis.hidden, run.from, run.count)
    : withSpanRemoved(axis.hidden, run.from, run.count)
  const refused =
    spansRefusal(sheet, 'hidden', run.axis, hidden.length) ??
    (hide ? hideAllRefusal(sheet, run.axis, { ...axis, hidden }) : undefined)
  if (refused !== undefined) return refused
  axis.hidden = hidden
  return undefined
}

const groupLabel = (run: Run) => `${run.axis} ${runLabelOf(run.axis, run.from, run.count)}`

const exactGroupOf = (groups: readonly LineGroup[], run: Run): number =>
  groups.findIndex((group) => group.from === run.from && group.count === run.count)

/** The refusal of a group cutting through another, or the depth past which groups may not nest. */
const groupRefusal = (sheet: WorkingSheet, run: Run, groups: readonly LineGroup[]): Applied => {
  const cut = groups.find(
    (group) =>
      group.from <= lastOf(run) &&
      run.from <= lastOf(group) &&
      !(group.from <= run.from && lastOf(run) <= lastOf(group)) &&
      !(run.from <= group.from && lastOf(group) <= lastOf(run))
  )
  if (cut !== undefined) {
    return refuse(
      `${capitalOf(run.axis)} ${runLabelOf(run.axis, run.from, run.count)} cut through the group of ${groupLabel({ ...cut, axis: run.axis })}: a group holds another whole, or none of it`,
      'sheet-group-overlap'
    )
  }
  const next = [...groups, { from: run.from, count: run.count, collapsed: false }].toSorted(
    byGroupOrder
  )
  if (Math.max(...groupLevelsOf(next)) > SHEET_MAX_GROUP_DEPTH) {
    return refuse(
      `${capitalOf(run.axis)} ${runLabelOf(run.axis, run.from, run.count)} would be a ninth level of groups; groups nest at most ${SHEET_MAX_GROUP_DEPTH} levels`,
      'sheet-group-depth'
    )
  }
  return spansRefusal(sheet, 'groups', run.axis, next.length)
}

const groupLines = (sheet: WorkingSheet, run: Run): Applied => {
  const axis = axisLayoutOf(layoutOf(sheet), run.axis)
  if (exactGroupOf(axis.groups, run) !== -1) return undefined
  const refused = groupRefusal(sheet, run, axis.groups)
  if (refused !== undefined) return refused
  axis.groups = [...axis.groups, { from: run.from, count: run.count, collapsed: false }].toSorted(
    byGroupOrder
  )
  return undefined
}

const groupNotFound = (sheet: WorkingSheet, run: Run): SheetBatchRefusal =>
  refuse(`No group of ${groupLabel(run)} on sheet ${sheet.id}`, 'sheet-group-not-found')

const ungroupLines = (sheet: WorkingSheet, run: Run): Applied => {
  const axis = axisLayoutOf(layoutOf(sheet), run.axis)
  const found = exactGroupOf(axis.groups, run)
  if (found === -1) return groupNotFound(sheet, run)
  axis.groups = axis.groups.filter((_group, index) => index !== found)
  return undefined
}

const setGroupCollapsed = (sheet: WorkingSheet, run: Run, collapsed: boolean): Applied => {
  const axis = axisLayoutOf(layoutOf(sheet), run.axis)
  const found = exactGroupOf(axis.groups, run)
  if (found === -1) return groupNotFound(sheet, run)
  const groups = axis.groups.map((group, index) =>
    index === found ? { ...group, collapsed } : group
  )
  const refused = collapsed ? hideAllRefusal(sheet, run.axis, { ...axis, groups }) : undefined
  if (refused !== undefined) return refused
  axis.groups = groups
  return undefined
}

const resizeLines = (sheet: WorkingSheet, run: Run, size: number | null): Applied => {
  const axis = axisLayoutOf(layoutOf(sheet), run.axis)
  const sizes = withSize(axis.sizes, run.from, run.count, size)
  const refused = spansRefusal(sheet, 'sizes', run.axis, sizes.length)
  if (refused !== undefined) return refused
  axis.sizes = sizes
  return undefined
}

// ─── Applying ───────────────────────────────────────────────────────────────

type LineOp = Exclude<SheetLayoutOperation, Op<'mergeCells' | 'unmergeCells' | 'setFrozen'>>

const AXIS_OF: Readonly<Record<LineOp['op'], LayoutAxis>> = {
  hideRows: 'rows',
  showRows: 'rows',
  groupRows: 'rows',
  ungroupRows: 'rows',
  resizeRows: 'rows',
  hideColumns: 'columns',
  showColumns: 'columns',
  groupColumns: 'columns',
  ungroupColumns: 'columns',
  resizeColumns: 'columns',
  setGroupCollapsed: 'rows',
}

const runOf = (op: LineOp): Run => ({
  axis: op.op === 'setGroupCollapsed' ? op.dimension : AXIS_OF[op.op],
  from: lineOf(op.at),
  count: op.count,
})

const onLines = (sheet: WorkingSheet, op: LineOp, run: Run): Applied => {
  if (op.op === 'setGroupCollapsed') return setGroupCollapsed(sheet, run, op.collapsed)
  if (op.op === 'resizeRows' || op.op === 'resizeColumns') return resizeLines(sheet, run, op.size)
  return LINE_ACTIONS[op.op](sheet, run)
}

/** The operations on a run of lines that take nothing but the run. */
const LINE_ACTIONS: Readonly<
  Record<
    Exclude<LineOp['op'], 'setGroupCollapsed' | 'resizeRows' | 'resizeColumns'>,
    (sheet: WorkingSheet, run: Run) => Applied
  >
> = {
  hideRows: (sheet, run) => hideLines(sheet, run, true),
  hideColumns: (sheet, run) => hideLines(sheet, run, true),
  showRows: (sheet, run) => hideLines(sheet, run, false),
  showColumns: (sheet, run) => hideLines(sheet, run, false),
  groupRows: groupLines,
  groupColumns: groupLines,
  ungroupRows: ungroupLines,
  ungroupColumns: ungroupLines,
}

/** One layout operation on a sheet the batch named, which exists. */
export const applyLayout = (
  copy: WorkingCopy,
  sheet: WorkingSheet,
  op: SheetLayoutOperation
): Applied => {
  if (op.op === 'mergeCells') return mergeCells(copy, sheet, op)
  if (op.op === 'unmergeCells') return unmergeCells(sheet, op)
  if (op.op === 'setFrozen') return setFrozen(sheet, op)
  const run = runOf(op)
  return runOutside(sheet, run) ?? onLines(sheet, op, run)
}

// ─── What the cell operations check ─────────────────────────────────────────

/**
 * The refusal of a write into a cell a merge covers (`keys`, cell keys of the
 * sheet): every cell of a merge but its top-left one stays empty. One sweep
 * ({@link coveredCellOf}), which the batch charges M for.
 */
export const coveredCellRefusal = (
  sheet: WorkingSheet,
  keys: readonly number[],
  address: (key: number) => string
): Applied => {
  if (keys.length === 0) return undefined
  const merges = mergesOf(sheet)
  if (merges.length === 0) return undefined
  const covered = coveredCellOf(merges, keys)
  if (covered === undefined) return undefined
  const { merge } = covered
  return refuse(
    `Cell ${address(covered.key)} is covered by the merged cells ${rangeOf(merge)}: write to ${address(keyOf(merge.top, merge.left))}`,
    'sheet-merged-cell'
  )
}
