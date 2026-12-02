/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A sheet's layout as a batch works on it: its merged ranges as rectangles,
 * and for each axis its frozen lines, hidden spans, groups and sizes, every
 * line a number (a column's letters read once, when the layout is opened).
 *
 * The layout is opened the first time an operation of the batch needs it, and
 * written back as the document keeps it once the batch is over; a sheet whose
 * layout no operation reached keeps its stored keys as they were. Spans are
 * kept sorted by their first line, so an operation finds its place by a binary
 * search and joins or cuts its neighbours only.
 *
 * Pure for its callers: no I/O, no Effect. The spreadsheet editor in the
 * browser applies batches with it too.
 */

import {
  columnLettersOf,
  columnNumberOf,
  rangeOf,
  rectangleOf,
  type SheetRectangle,
} from './sheet-address-service'
import type { SheetDocument } from './sheet-field-document'

/* eslint-disable functional/immutable-data, functional/no-expression-statements, functional/no-let, functional/no-loop-statements, functional/prefer-immutable-types, no-restricted-syntax -- the layout of one batch's working copy, local to one call, changed in place like its cells (see sheet-working-copy-service.ts) */

type Sheet = SheetDocument['sheets'][number]

/** The keys of a stored sheet that hold its layout. */
export type StoredLayout = Pick<
  Sheet,
  | 'merges'
  | 'frozen'
  | 'hiddenRows'
  | 'hiddenColumns'
  | 'rowGroups'
  | 'columnGroups'
  | 'rowHeights'
  | 'columnWidths'
>

/** A run of lines: the first one and how many, along one axis. */
export interface LineSpan {
  from: number
  count: number
}

/** A group of lines, collapsed or not. */
export interface LineGroup extends LineSpan {
  collapsed: boolean
}

/** A run of lines drawn at one size. */
export interface SizedSpan extends LineSpan {
  size: number
}

/** One axis of a layout: the lines frozen, hidden, grouped and sized. */
export interface AxisLayout {
  frozen: number
  /** Sorted, disjoint, never touching. */
  hidden: LineSpan[]
  /** Sorted by first line, the outer group first; two are disjoint or nested. */
  groups: LineGroup[]
  /** Sorted, disjoint; two that touch have different sizes. */
  sizes: SizedSpan[]
}

/** A sheet's layout as the batch works on it. */
export interface WorkingLayout {
  /** Disjoint, each of at least two cells, in the order the document keeps them. */
  merges: SheetRectangle[]
  readonly rows: AxisLayout
  readonly columns: AxisLayout
}

/** Rows or columns, the two axes a layout runs along. */
export type LayoutAxis = 'rows' | 'columns'

/** The last line of a span. */
export const lastOf = (span: LineSpan): number => span.from + span.count - 1

/** The keys of a stored sheet's layout, nothing copied. */
export const storedLayoutOf = (sheet: Sheet): StoredLayout => ({
  merges: sheet.merges,
  frozen: sheet.frozen,
  hiddenRows: sheet.hiddenRows,
  hiddenColumns: sheet.hiddenColumns,
  rowGroups: sheet.rowGroups,
  columnGroups: sheet.columnGroups,
  rowHeights: sheet.rowHeights,
  columnWidths: sheet.columnWidths,
})

/** How many merged ranges and spans a stored layout holds: X, as a batch is charged for it. */
export const layoutUnitsOf = (layout: StoredLayout): number =>
  [
    layout.merges,
    layout.hiddenRows,
    layout.hiddenColumns,
    layout.rowGroups,
    layout.columnGroups,
    layout.rowHeights,
    layout.columnWidths,
  ].reduce((total, list) => total + (list?.length ?? 0), 0)

/** Whether a stored layout holds anything at all. */
export const holdsLayout = (layout: StoredLayout): boolean =>
  layoutUnitsOf(layout) > 0 || (layout.frozen?.rows ?? 0) > 0 || (layout.frozen?.columns ?? 0) > 0

/** Spans ordered by their first line. */
export const byFrom = (left: LineSpan, right: LineSpan): number => left.from - right.from

/** Groups ordered by their first line, the outer one first. */
export const byGroupOrder = (left: LineSpan, right: LineSpan): number =>
  left.from - right.from || right.count - left.count

/** A line given by its number, or a column by its letters. */
export const lineOf = (from: number | string): number =>
  typeof from === 'number' ? from : columnNumberOf(from)

const axisOf = (
  frozen: number | undefined,
  spans: {
    readonly hidden: readonly { from: number | string; count: number }[] | undefined
    readonly groups:
      | readonly { from: number | string; count: number; collapsed?: boolean | undefined }[]
      | undefined
    readonly sizes: readonly { from: number | string; count: number; size: number }[] | undefined
  }
): AxisLayout => ({
  frozen: frozen ?? 0,
  hidden: (spans.hidden ?? [])
    .map((span) => ({ from: lineOf(span.from), count: span.count }))
    .toSorted(byFrom),
  groups: (spans.groups ?? [])
    .map((group) => ({
      from: lineOf(group.from),
      count: group.count,
      collapsed: group.collapsed === true,
    }))
    .toSorted(byGroupOrder),
  sizes: (spans.sizes ?? [])
    .map((span) => ({ from: lineOf(span.from), count: span.count, size: span.size }))
    .toSorted(byFrom),
})

/** A stored layout's merged ranges, read as rectangles. */
export const storedMergesOf = (stored: StoredLayout): readonly SheetRectangle[] =>
  (stored.merges ?? []).flatMap((range) => rectangleOf(range) ?? [])

/** The working layout of a stored sheet's layout keys. */
export const openLayout = (stored: StoredLayout): WorkingLayout => ({
  merges: [...storedMergesOf(stored)],
  rows: axisOf(stored.frozen?.rows, {
    hidden: stored.hiddenRows,
    groups: stored.rowGroups,
    sizes: stored.rowHeights,
  }),
  columns: axisOf(stored.frozen?.columns, {
    hidden: stored.hiddenColumns,
    groups: stored.columnGroups,
    sizes: stored.columnWidths,
  }),
})

const nonEmpty = <K extends string, T>(key: K, list: readonly T[]) =>
  (list.length === 0 ? {} : { [key]: list }) as Partial<Record<K, readonly T[]>>

const letter = (span: LineSpan) => ({ from: columnLettersOf(span.from), count: span.count })
const row = (span: LineSpan) => ({ from: span.from, count: span.count })
const collapsed = (group: LineGroup) => (group.collapsed ? { collapsed: true } : {})

/** A working layout written back as the document keeps it: every key absent when empty. */
export const closedLayoutOf = (layout: WorkingLayout): StoredLayout => {
  const { rows, columns } = layout
  const frozen = {
    ...(rows.frozen > 0 ? { rows: rows.frozen } : {}),
    ...(columns.frozen > 0 ? { columns: columns.frozen } : {}),
  }
  return {
    ...nonEmpty('merges', layout.merges.map(rangeOf)),
    ...(Object.keys(frozen).length > 0 ? { frozen } : {}),
    ...nonEmpty('hiddenRows', rows.hidden.map(row)),
    ...nonEmpty('hiddenColumns', columns.hidden.map(letter)),
    ...nonEmpty(
      'rowGroups',
      rows.groups.map((group) => ({ ...row(group), ...collapsed(group) }))
    ),
    ...nonEmpty(
      'columnGroups',
      columns.groups.map((group) => ({ ...letter(group), ...collapsed(group) }))
    ),
    ...nonEmpty(
      'rowHeights',
      rows.sizes.map((span) => ({ ...row(span), size: span.size }))
    ),
    ...nonEmpty(
      'columnWidths',
      columns.sizes.map((span) => ({ ...letter(span), size: span.size }))
    ),
  } as StoredLayout
}

/**
 * The index of the first span of `spans` (sorted, disjoint) whose last line is
 * at or after `line`, by a binary search; `spans.length` when none is. Each
 * comparison is counted on `counter` when one is given.
 */
export const firstSpanEndingFrom = (
  spans: readonly LineSpan[],
  line: number,
  counter?: { comparisons: number }
): number => {
  let low = 0
  let high = spans.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (counter !== undefined) counter.comparisons += 1
    if (lastOf(spans[middle]!) < line) low = middle + 1
    else high = middle
  }
  return low
}

/** Hidden spans that meet or touch joined, in one pass; `spans` sorted by first line. */
export const joinedSpans = (spans: readonly LineSpan[]): LineSpan[] =>
  spans.reduce<LineSpan[]>((joined, span) => {
    const previous = joined.at(-1)
    if (previous !== undefined && lastOf(previous) + 1 >= span.from) {
      previous.count = Math.max(lastOf(previous), lastOf(span)) - previous.from + 1
      return joined
    }
    joined.push({ ...span })
    return joined
  }, [])

/**
 * The lines of `groups` drawn as hidden: those of every collapsed group, as
 * sorted, joined spans.
 */
export const collapsedSpansOf = (groups: readonly LineGroup[]): LineSpan[] =>
  joinedSpans(groups.filter((group) => group.collapsed))

/**
 * The level of each group, in `groups`' order (sorted, outer first): 1 for a
 * group no other holds, one more for each group holding it. One pass with a
 * stack of the groups still open.
 */
export const groupLevelsOf = (groups: readonly LineSpan[]): number[] => {
  const open: number[] = []
  return groups.map((group) => {
    while (open.length > 0 && open.at(-1)! < group.from) open.pop()
    open.push(lastOf(group))
    return open.length
  })
}
