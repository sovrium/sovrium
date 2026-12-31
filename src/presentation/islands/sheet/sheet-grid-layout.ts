/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A sheet's layout as the grid draws it, pure: which rows and columns are
 * drawn (hidden lines and the lines of collapsed groups are not), at which
 * size, how many stay frozen, the merged ranges, the groups with their
 * toggles, and where a writer shows a hidden run again. A reader's own
 * collapse of a group, for her visit, is laid over the document's.
 */

import {
  drawnIndexOf,
  undrawnSpansOf,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-drawn-window-service'
import {
  firstSpanEndingFrom,
  groupLevelsOf,
  lastOf,
  openLayout,
  storedLayoutOf,
  type AxisLayout,
  type LayoutAxis,
  type LineGroup,
  type LineSpan,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-layout-copy-service'
import type { Sheet } from './sheet-edits'
import type { SheetRectangle } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-address-service'

/** The default height of a row and width of a column, in pixels. */
export const DEFAULT_SIZES = { rows: 32, columns: 112 } as const

/** The lines of one axis as the grid draws them. */
export interface AxisView {
  /** How many lines are drawn. */
  readonly count: number
  /** The line drawn at index `index`, from 0. */
  readonly lineAt: (index: number) => number
  /** Where line `line` is drawn; none when it is not drawn. */
  readonly indexOf: (line: number) => number | undefined
  /** The size of line `line`, in pixels. */
  readonly sizeOf: (line: number) => number
  /** How many of the drawn lines are frozen. */
  readonly frozen: number
  /** The runs a writer hid (not those of collapsed groups), for the buttons that show them. */
  readonly hidden: readonly LineSpan[]
  /** The groups, with their level, collapsed as drawn. */
  readonly groups: readonly (LineGroup & { readonly level: number })[]
  /** The most levels of groups: the lanes of the gutter. */
  readonly levels: number
  /** The first line drawn after `line`, or `line` itself when it is drawn or none follows. */
  readonly drawnFrom: (line: number) => number
}

/** The layout of a sheet as the grid draws it. */
export interface GridLayout {
  readonly rows: AxisView
  readonly columns: AxisView
  readonly merges: readonly SheetRectangle[]
}

/** A reader's own collapse of groups, by axis and first line and count: `rows:4:3`. */
export type LocalCollapse = ReadonlyMap<string, boolean>

/** The key a group's local collapse is kept under. */
export const groupKeyOf = (axis: LayoutAxis, group: LineSpan): string =>
  `${axis}:${group.from}:${group.count}`

/** One axis drawn: its lines, its undrawn runs, its sizes and its groups. */
const axisViewOf = (
  axis: LayoutAxis,
  lines: AxisLayout,
  extent: { readonly count: number; readonly local: LocalCollapse }
): AxisView => {
  const levels = groupLevelsOf(lines.groups)
  const groups = lines.groups.map((group, index) => ({
    ...group,
    collapsed: extent.local.get(groupKeyOf(axis, group)) ?? group.collapsed,
    level: levels[index] ?? 1,
  }))
  // The hidden runs and the collapsed groups, merged in one pass; a line is placed among them by halves.
  const undrawn = undrawnSpansOf({ hidden: lines.hidden, groups })
  const hiddenCount = undrawn.reduce((total, span) => total + span.count, 0)
  const { lineAt, indexOf } = drawnIndexOf(undrawn)
  const sizeOf = (line: number): number => {
    const span = lines.sizes[firstSpanEndingFrom(lines.sizes, line)]
    return span !== undefined && span.from <= line ? span.size : DEFAULT_SIZES[axis]
  }
  const drawnFrom = (line: number): number => {
    const at = firstSpanEndingFrom(undrawn, line)
    const span = undrawn[at]
    const next = span !== undefined && span.from <= line ? lastOf(span) + 1 : line
    return next > extent.count ? line : next
  }
  const frozen = Array.from({ length: lines.frozen }, (_line, at) => at + 1).filter(
    (line) => indexOf(line) !== undefined
  ).length
  return {
    ...{ count: Math.max(extent.count - hiddenCount, 0), lineAt, indexOf, sizeOf, frozen },
    hidden: lines.hidden,
    groups,
    levels: groups.reduce((most, group) => Math.max(most, group.level), 0),
    drawnFrom,
  }
}

/**
 * What a sheet's drawing depends on and its cells do not: its line counts,
 * merges, frozen panes, hidden lines, groups and sizes. Two sheets with the
 * same key draw the same layout, so an edit of cells alone keeps the grid's
 * layout, and the grid measures nothing again.
 */
export const layoutKeyOf = (sheet: Sheet): string =>
  JSON.stringify([sheet.rowCount, sheet.columnCount, storedLayoutOf(sheet)])

/** A sheet's layout as the grid draws it, a reader's own collapse laid over its groups. */
export const gridLayoutOf = (sheet: Sheet, local: LocalCollapse = new Map()): GridLayout => {
  const layout = openLayout(storedLayoutOf(sheet))
  return {
    rows: axisViewOf('rows', layout.rows, { count: sheet.rowCount, local }),
    columns: axisViewOf('columns', layout.columns, { count: sheet.columnCount, local }),
    merges: layout.merges,
  }
}

/** The merge holding `row`, `column`; none when no merge does. */
export const mergeHolding = (
  merges: readonly SheetRectangle[],
  row: number,
  column: number
): SheetRectangle | undefined =>
  merges.find(
    (merge) =>
      row >= merge.top && row <= merge.bottom && column >= merge.left && column <= merge.right
  )

/** The size of the lines `first` to `last` of an axis, those not drawn counting nothing. */
export const spannedSize = (view: AxisView, first: number, last: number): number =>
  Array.from({ length: last - first + 1 }, (_line, at) => first + at)
    .filter((line) => view.indexOf(line) !== undefined)
    .reduce((total, line) => total + view.sizeOf(line), 0)

/** The group toggle a line of the gutter holds: the group whose last line it is, or the line right after a collapsed one. */
export const togglesAt = (
  view: AxisView,
  line: number
): readonly (LineGroup & { readonly level: number })[] =>
  view.groups.filter((group) =>
    group.collapsed ? view.drawnFrom(lastOf(group) + 1) === line : lastOf(group) === line
  )

/** The hidden run whose show button sits on the edge before line `line`. */
export const hiddenRunBefore = (view: AxisView, line: number): LineSpan | undefined =>
  view.hidden.find((span) => lastOf(span) + 1 === line)

/** A line a step leaves a merge for: past its far edge, the way the step goes. */
const out = (line: number, step: number, low: number, high: number): number =>
  step > 0 && line <= high ? high + 1 : step < 0 && line >= low ? low - 1 : line

/** The first drawn line from `line` going `step` (1 or -1); the line itself past the edge. */
const drawnToward = (view: AxisView, line: number, step: number): number => {
  if (line < 1 || view.indexOf(line) !== undefined) return line
  if (step >= 0) return view.drawnFrom(line)
  const index = Array.from({ length: line - 1 }, (_line, at) => line - 1 - at).find(
    (candidate) => view.indexOf(candidate) !== undefined
  )
  return index ?? line
}

/**
 * Where a move from `from` to `to` lands as the grid draws the sheet: a step
 * out of a merge goes past its far edge, hidden lines are skipped, and a
 * place inside a merge is its top-left cell.
 */
export const placeAfterMove = (
  layout: GridLayout,
  from: { readonly row: number; readonly column: number },
  to: { readonly row: number; readonly column: number }
): { readonly row: number; readonly column: number } => {
  if (to.row === 0 || to.column === 0) return to
  const rowStep = Math.sign(to.row - from.row)
  const columnStep = Math.sign(to.column - from.column)
  const left =
    from.row > 0 && from.column > 0 ? mergeHolding(layout.merges, from.row, from.column) : undefined
  const row = left === undefined ? to.row : out(to.row, rowStep, left.top, left.bottom)
  const column = left === undefined ? to.column : out(to.column, columnStep, left.left, left.right)
  const drawn = {
    row: Math.max(drawnToward(layout.rows, row, rowStep), 0),
    column: Math.max(drawnToward(layout.columns, column, columnStep), 0),
  }
  if (drawn.row === 0 || drawn.column === 0) return drawn
  const landing = mergeHolding(layout.merges, drawn.row, drawn.column)
  return landing === undefined ? drawn : { row: landing.top, column: landing.left }
}
