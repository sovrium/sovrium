/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A range selected on the grid, pure: the rectangle between the active place
 * (the anchor, which holds the keyboard) and the focus, grown over every merge
 * it reaches part of, and how the Name box writes it.
 *
 * The surface the grid and later tools read, and nothing more:
 * {@link selectionRangeOf}, {@link growOverMerges} and {@link readTypedRange}
 * (a range is written by `rangeOf` and tested by `isInside`). A header selects its whole
 * line, and a header with another its run of lines.
 */

import {
  rectangleOf,
  rectanglesOverlap,
  type SheetRectangle,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-address-service'
import type { SheetBounds, SheetSelection } from './sheet-navigation'

/** The rectangle between two places of a sheet; a header place spans its whole line. */
export const selectionRangeOf = (
  anchor: SheetSelection,
  focus: SheetSelection,
  bounds: Pick<SheetBounds, 'rows' | 'columns'>
): SheetRectangle => {
  const rows = anchor.row === 0 ? [1, bounds.rows] : [anchor.row, focus.row]
  const columns = anchor.column === 0 ? [1, bounds.columns] : [anchor.column, focus.column]
  const [top = 1, bottom = 1] = rows.toSorted((a, b) => a - b)
  const [left = 1, right = 1] = columns.toSorted((a, b) => a - b)
  return { top: Math.max(top, 1), bottom, left: Math.max(left, 1), right }
}

/**
 * `range` grown until it cuts no merge: each pass takes in every merge it
 * reaches part of. Answers the rectangle and how many passes it took (at
 * most as many as the merges it reached).
 */
export const growOverMerges = (
  range: SheetRectangle,
  merges: readonly SheetRectangle[]
): { readonly range: SheetRectangle; readonly passes: number } => {
  const grow = (current: SheetRectangle, passes: number): ReturnType<typeof growOverMerges> => {
    const grown = merges
      .filter((merge) => rectanglesOverlap(merge, current))
      .reduce(
        (box, merge) => ({
          top: Math.min(box.top, merge.top),
          bottom: Math.max(box.bottom, merge.bottom),
          left: Math.min(box.left, merge.left),
          right: Math.max(box.right, merge.right),
        }),
        current
      )
    const same =
      grown.top === current.top &&
      grown.bottom === current.bottom &&
      grown.left === current.left &&
      grown.right === current.right
    return same ? { range: current, passes } : grow(grown, passes + 1)
  }
  return grow(range, 0)
}

/** A range typed in the Name box, read inside the sheet; none for one that is not a range of two cells or more. */
export const readTypedRange = (
  text: string,
  bounds: Pick<SheetBounds, 'rows' | 'columns'>
): SheetRectangle | undefined => {
  const box = text.includes(':') ? rectangleOf(text) : undefined
  if (box === undefined || box.bottom > bounds.rows || box.right > bounds.columns) return undefined
  return box
}

/** Whether a range holds more than one cell. */
export const isMultiCell = (range: SheetRectangle | undefined): range is SheetRectangle =>
  range !== undefined && (range.bottom > range.top || range.right > range.left)
