/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the structural operations of a batch do to a sheet's layout: the
 * merged ranges, frozen lines, hidden spans, groups and sizes follow the rows
 * and columns they belong to.
 *
 * - Lines inserted inside a merge, a span or a group grow it, the new lines
 *   taking its property; one at or after them moves; frozen lines grow when
 *   the insertion is among them.
 * - Lines deleted shrink what held them; what is left without a line goes, a
 *   merge left with one cell goes, two groups made equal are one; frozen
 *   lines shrink by the frozen lines deleted.
 * - Lines moved take their sizes, hidden flags and the merges and groups
 *   wholly inside them; a move cutting through a merge or a group is refused.
 * - Cells inserted, deleted or moved take the merges wholly inside the cells
 *   they shift; one they would cut refuses the batch.
 *
 * Each walks the merged ranges and spans of the sheet once: what the batch's
 * precheck charges a moving operation for them (X). A sheet without a layout
 * is never opened. Pure for its callers: no I/O, no Effect.
 */

import {
  columnLettersOf,
  rangeOf,
  rectanglesOverlap,
  type SheetRectangle,
} from './sheet-address-service'
import {
  SHEET_MAX_COLUMNS,
  SHEET_MAX_FROZEN_COLUMNS,
  SHEET_MAX_FROZEN_ROWS,
  SHEET_MAX_ROWS,
} from './sheet-ceilings'
import {
  byGroupOrder,
  joinedSpans,
  lastOf,
  type AxisLayout,
  type LayoutAxis,
  type LineGroup,
  type LineSpan,
  type SizedSpan,
} from './sheet-layout-copy-service'
import { hasLayout, layoutOf, mergesOf } from './sheet-layout-reading-service'
import {
  freezeCutRefusal,
  hideAllRefusal,
  isWithin,
  mergesRefusal,
  spansRefusal,
} from './sheet-layout-service'
import { axisLayoutOf, joinedSizes, runLabelOf } from './sheet-layout-span-service'
import { refuse, type SheetBatchRefusal, type WorkingSheet } from './sheet-working-copy-service'

/* eslint-disable functional/immutable-data, functional/no-expression-statements, functional/no-loop-statements, functional/prefer-immutable-types -- the layout of the batch's one working copy, changed in place (see sheet-working-copy-service.ts) */

/** An interval of lines along an axis: the first and the last. */
interface Interval {
  readonly first: number
  readonly last: number
}

const extentOf = (merge: SheetRectangle, axis: LayoutAxis): Interval =>
  axis === 'rows'
    ? { first: merge.top, last: merge.bottom }
    : { first: merge.left, last: merge.right }

const withExtent = (merge: SheetRectangle, axis: LayoutAxis, extent: Interval): SheetRectangle =>
  axis === 'rows'
    ? { ...merge, top: extent.first, bottom: extent.last }
    : { ...merge, left: extent.first, right: extent.last }

const holdsTwoCells = (merge: SheetRectangle): boolean =>
  merge.bottom > merge.top || merge.right > merge.left

/** Each span of `spans` carried by `carry`, those it drops left out. */
const carried = <S extends LineSpan>(
  spans: readonly S[],
  carry: (interval: Interval) => Interval | undefined
): S[] =>
  spans.flatMap((span) => {
    const next = carry({ first: span.from, last: lastOf(span) })
    return next === undefined
      ? []
      : [{ ...span, from: next.first, count: next.last - next.first + 1 }]
  })

/** Every merged range and span of one axis carried by `carry`, the merges along that axis. */
const carryAxis = (
  sheet: WorkingSheet,
  axis: LayoutAxis,
  carry: (interval: Interval) => Interval | undefined
): AxisLayout => {
  const layout = layoutOf(sheet)
  layout.merges = layout.merges.flatMap((merge) => {
    const next = carry(extentOf(merge, axis))
    const moved = next === undefined ? undefined : withExtent(merge, axis, next)
    return moved !== undefined && holdsTwoCells(moved) ? [moved] : []
  })
  const lines = axisLayoutOf(layout, axis)
  lines.hidden = joinedSpans(carried(lines.hidden, carry).toSorted((a, b) => a.from - b.from))
  lines.sizes = joinedSizes(carried(lines.sizes, carry).toSorted((a, b) => a.from - b.from))
  lines.groups = distinctGroups(carried(lines.groups, carry).toSorted(byGroupOrder))
  return lines
}

/** Groups made equal by a change kept once, the first of them. */
const distinctGroups = (groups: readonly LineGroup[]): LineGroup[] =>
  groups.filter(
    (group, index) =>
      index === 0 ||
      group.from !== groups[index - 1]!.from ||
      group.count !== groups[index - 1]!.count
  )

const frozenCeilingOf = (axis: LayoutAxis): number =>
  axis === 'rows' ? SHEET_MAX_FROZEN_ROWS : SHEET_MAX_FROZEN_COLUMNS

/**
 * `count` lines inserted above line `at` along `axis`, the sheet's lines
 * reaching at most `limit`: what held line `at` strictly inside grows, what
 * starts at or after it moves, and the frozen lines grow when `at` is one.
 */
export const insertLinesLayout = (
  sheet: WorkingSheet,
  move: { readonly axis: LayoutAxis; readonly at: number; readonly count: number },
  limit: number
): SheetBatchRefusal | undefined => {
  if (!hasLayout(sheet)) return undefined
  const { axis, at, count } = move
  const lines = carryAxis(sheet, axis, ({ first, last }) => {
    const grown = first < at && at <= last
    const next = {
      first: first >= at ? first + count : first,
      last: grown || first >= at ? last + count : last,
    }
    return next.first > limit ? undefined : { first: next.first, last: Math.min(next.last, limit) }
  })
  if (at > lines.frozen) return undefined
  const grown = lines.frozen + count
  lines.frozen = Math.min(grown, frozenCeilingOf(axis), limit)
  return lines.frozen < grown ? cappedEdgeRefusal(sheet, axis, lines.frozen) : undefined
}

/** The refusal of a frozen edge, capped by an insertion, that would cut through a merge. */
const cappedEdgeRefusal = (
  sheet: WorkingSheet,
  axis: LayoutAxis,
  edge: number
): SheetBatchRefusal | undefined => {
  const cut = mergesOf(sheet).find((merge) => {
    const { first, last } = extentOf(merge, axis)
    return first <= edge && edge < last
  })
  if (cut === undefined) return undefined
  const line = axis === 'rows' ? `row ${edge}` : `column ${columnLettersOf(edge)}`
  return refuse(
    `The merged cells ${rangeOf(cut)} would be cut by the frozen ${axis}' edge after ${line}`,
    'sheet-freeze-cuts-merge'
  )
}

/**
 * `removed` lines deleted from line `at` along `axis`: what held some of them
 * shrinks, what held only them goes, and the frozen lines shrink by the
 * frozen lines deleted.
 */
export const deleteLinesLayout = (
  sheet: WorkingSheet,
  move: { readonly axis: LayoutAxis; readonly at: number; readonly removed: number }
): void => {
  if (!hasLayout(sheet)) return
  const { axis, at, removed } = move
  const end = at + removed - 1
  const overlapOf = (first: number, last: number) =>
    Math.max(0, Math.min(last, end) - Math.max(first, at) + 1)
  const lines = carryAxis(sheet, axis, ({ first, last }) => {
    const left = last - first + 1 - overlapOf(first, last)
    if (left === 0) return undefined
    const start = first < at ? first : first > end ? first - removed : at
    return { first: start, last: start + left - 1 }
  })
  lines.frozen -= overlapOf(1, lines.frozen)
}

/** A run of lines moved: where each line goes, and the run itself. */
export interface LayoutMove {
  readonly axis: LayoutAxis
  readonly from: number
  readonly count: number
  /** The line the run goes above, counted before the move. */
  readonly to: number
  /** Where a line goes. */
  readonly target: (line: number) => number
}

/** Whether a move cuts `interval`: part of it in the run, or the run landing inside it. */
const cuts = (move: LayoutMove, { first, last }: Interval): boolean => {
  const end = move.from + move.count - 1
  const inside = first >= move.from && last <= end
  if (inside) return false
  const overlaps = first <= end && last >= move.from
  return overlaps || (first < move.to && move.to <= last)
}

/** The refusal of a move cutting through a merge or a group along its axis. */
export const movedLinesRefusal = (
  sheet: WorkingSheet,
  move: LayoutMove
): SheetBatchRefusal | undefined => {
  if (!hasLayout(sheet)) return undefined
  const layout = layoutOf(sheet)
  const merge = layout.merges.find((candidate) => cuts(move, extentOf(candidate, move.axis)))
  if (merge !== undefined) return mergeCutRefusal(merge)
  const group = axisLayoutOf(layout, move.axis).groups.find((candidate) =>
    cuts(move, { first: candidate.from, last: lastOf(candidate) })
  )
  return group === undefined
    ? undefined
    : refuse(
        `This change would cut through the group of ${move.axis} ${runLabelOf(move.axis, group.from, group.count)}; it may move a group only whole`,
        'sheet-move-cuts-group'
      )
}

/** The refusal of a change cutting through a merge. */
const mergeCutRefusal = (merge: SheetRectangle): SheetBatchRefusal =>
  refuse(
    `This change would cut through the merged cells ${rangeOf(merge)}; it may move a merge only whole`,
    'sheet-move-cuts-merge'
  )

/**
 * The lines of `interval` cut where a move changes how lines go (the run's
 * first line, the line after it, the line it lands above), each piece carried
 * line for line.
 */
const movedPieces = (move: LayoutMove, { first, last }: Interval): readonly Interval[] => {
  const cutsAt = [move.from, move.from + move.count, move.to]
    .filter((line) => line > first && line <= last)
    .toSorted((a, b) => a - b)
  const starts = [first, ...cutsAt]
  return starts.map((start, index) => {
    const end = (starts[index + 1] ?? last + 1) - 1
    const one = move.target(start)
    const other = move.target(end)
    return { first: Math.min(one, other), last: Math.max(one, other) }
  })
}

/**
 * A run of lines moved, judged by {@link movedLinesRefusal} first: the
 * merges and groups wholly inside it move with it, the others make room or
 * close the gap; hidden flags and sizes follow their lines.
 */
export const moveLinesLayout = (sheet: WorkingSheet, move: LayoutMove): void => {
  if (!hasLayout(sheet)) return
  const layout = layoutOf(sheet)
  const whole = (interval: Interval): Interval => {
    const one = move.target(interval.first)
    const other = move.target(interval.last)
    return { first: Math.min(one, other), last: Math.max(one, other) }
  }
  layout.merges = layout.merges.map((merge) =>
    withExtent(merge, move.axis, whole(extentOf(merge, move.axis)))
  )
  const lines = axisLayoutOf(layout, move.axis)
  lines.groups = carried(lines.groups, whole).toSorted(byGroupOrder)
  const pieces = <S extends LineSpan>(spans: readonly S[]): S[] =>
    spans
      .flatMap((span) =>
        movedPieces(move, { first: span.from, last: lastOf(span) }).map((piece) => ({
          ...span,
          from: piece.first,
          count: piece.last - piece.first + 1,
        }))
      )
      .toSorted((a, b) => a.from - b.from)
  lines.hidden = joinedSpans(pieces(lines.hidden))
  lines.sizes = joinedSizes(pieces<SizedSpan>(lines.sizes))
}

/**
 * Cells shifted inside one sheet (`insertCells`, `deleteCells`,
 * `moveRange`): the merges the shifted cells hold move with them, those the
 * removed or overwritten cells hold go, and one the change would cut refuses
 * the batch. `shifted` is the region whose cells move, `by` how far, and
 * `cleared` the region whose cells are removed or overwritten.
 */
export const shiftedCellsLayout = (
  sheet: WorkingSheet,
  change: {
    readonly shifted: SheetRectangle
    readonly by: { readonly rows: number; readonly columns: number }
    readonly cleared?: SheetRectangle | undefined
  }
): SheetBatchRefusal | undefined => {
  if (!hasLayout(sheet)) return undefined
  const layout = layoutOf(sheet)
  const { shifted, by, cleared } = change
  const cut = layout.merges.find((merge) => {
    if (isWithin(merge, shifted)) return false
    if (cleared !== undefined && isWithin(merge, cleared)) return false
    return (
      rectanglesOverlap(merge, shifted) ||
      (cleared !== undefined && rectanglesOverlap(merge, cleared))
    )
  })
  if (cut !== undefined) return mergeCutRefusal(cut)
  layout.merges = layout.merges.flatMap((merge) => {
    if (isWithin(merge, shifted)) {
      return [
        {
          top: merge.top + by.rows,
          bottom: merge.bottom + by.rows,
          left: merge.left + by.columns,
          right: merge.right + by.columns,
        },
      ]
    }
    return cleared !== undefined && isWithin(merge, cleared) ? [] : [merge]
  })
  return undefined
}

/** A run of lines held inside the grid's last line: clipped, or none when it lies wholly past it. */
const clipped = <S extends LineSpan>(spans: readonly S[], limit: number): S[] =>
  spans.flatMap((span) =>
    span.from > limit ? [] : [{ ...span, count: Math.min(lastOf(span), limit) - span.from + 1 }]
  )

/** (a) The layout held inside the grid, and the sheet grown to hold every merge, as it grows for a cell. */
const bounded = (sheet: WorkingSheet): void => {
  const layout = layoutOf(sheet)
  layout.merges = layout.merges.flatMap((merge) => {
    if (merge.top > SHEET_MAX_ROWS || merge.left > SHEET_MAX_COLUMNS) return []
    const held = {
      ...merge,
      bottom: Math.min(merge.bottom, SHEET_MAX_ROWS),
      right: Math.min(merge.right, SHEET_MAX_COLUMNS),
    }
    return held.bottom > held.top || held.right > held.left ? [held] : []
  })
  for (const axis of ['rows', 'columns'] as const) {
    const lines = axisLayoutOf(layout, axis)
    const limit = axis === 'rows' ? SHEET_MAX_ROWS : SHEET_MAX_COLUMNS
    lines.hidden = clipped(lines.hidden, limit)
    lines.sizes = clipped(lines.sizes, limit)
    lines.groups = clipped(lines.groups, limit)
  }
  sheet.rowCount = Math.max(sheet.rowCount, ...layout.merges.map((merge) => merge.bottom))
  sheet.columnCount = Math.max(sheet.columnCount, ...layout.merges.map((merge) => merge.right))
}

/** (b) Every collection within its ceiling. */
const countsRefusal = (sheet: WorkingSheet): SheetBatchRefusal | undefined => {
  const layout = layoutOf(sheet)
  const merged = mergesRefusal(sheet, layout.merges.length)
  if (merged !== undefined) return merged
  for (const axis of ['rows', 'columns'] as const) {
    const lines = axisLayoutOf(layout, axis)
    const refused =
      spansRefusal(sheet, 'hidden', axis, lines.hidden.length) ??
      spansRefusal(sheet, 'groups', axis, lines.groups.length) ??
      spansRefusal(sheet, 'sizes', axis, lines.sizes.length)
    if (refused !== undefined) return refused
  }
  return undefined
}

/**
 * The one check after every structural operation, on the sheet's resulting
 * layout, in order: (a) bounds, the sheet growing to hold its merges; (b) the
 * counts; (c) no merge cut by a frozen edge; (d) at least one row and one
 * column shown. It walks each merge, span and group list once, which the
 * operation's charge (its X term) pays. A sheet without layout has nothing
 * to check.
 */
export const checkedLayout = (sheet: WorkingSheet): SheetBatchRefusal | undefined => {
  if (!hasLayout(sheet)) return undefined
  bounded(sheet)
  const layout = layoutOf(sheet)
  const frozen = { rows: layout.rows.frozen, columns: layout.columns.frozen }
  return (
    countsRefusal(sheet) ??
    freezeCutRefusal(layout.merges, frozen) ??
    hideAllRefusal(sheet, 'rows', layout.rows) ??
    hideAllRefusal(sheet, 'columns', layout.columns)
  )
}
