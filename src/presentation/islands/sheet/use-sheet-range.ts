/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The range selected on the grid, built once for every tool that reads one.
 * The active place (the cursor's selection, which holds the keyboard) is the
 * range's anchor; this hook keeps its focus. Selecting another place
 * collapses the range to that place, as does {@link SheetRange.collapse}.
 *
 * The surface: `range` (the rectangle, grown over every merge it reaches
 * part of; the active cell's own merge, or the cell, when nothing is
 * extended), `multi` (whether it holds more than one cell), `extend(to)`,
 * `selectRange(rectangle)`, `selectAll()` and `collapse()`.
 */

import { useCallback, useMemo, useState } from 'react'
import { growOverMerges, isMultiCell, selectionRangeOf } from './sheet-range'
import type { SheetBounds, SheetSelection } from './sheet-navigation'
import type { SheetCursor } from './use-sheet-cursor'
import type { SheetRectangle } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-address-service'

export interface SheetRange {
  /** The rectangle selected; none while a single header is. */
  readonly range: SheetRectangle | undefined
  /** Whether the range holds more than one cell. */
  readonly multi: boolean
  /** Whether the range was extended from the active place (a header run, a dragged rectangle). */
  readonly extended: boolean
  /** Where the range ends, the corner the keyboard extends from. */
  readonly focus: SheetSelection
  readonly extend: (to: SheetSelection) => void
  readonly selectRange: (range: SheetRectangle) => void
  readonly selectAll: () => void
  readonly collapse: () => void
}

const samePlace = (a: SheetSelection, b: SheetSelection): boolean =>
  a.row === b.row && a.column === b.column

export function useSheetRange(
  cursor: SheetCursor,
  bounds: SheetBounds,
  merges: readonly SheetRectangle[]
): SheetRange {
  const [held, setHeld] = useState<
    { readonly anchor: SheetSelection; readonly focus: SheetSelection } | undefined
  >(undefined)
  const anchor = cursor.selection
  const focus = held !== undefined && samePlace(held.anchor, anchor) ? held.focus : undefined
  const range = useMemo(() => {
    const onHeader = anchor.row === 0 || anchor.column === 0
    if (focus === undefined && onHeader) return undefined
    const corner = focus ?? anchor
    return growOverMerges(selectionRangeOf(anchor, corner, bounds), merges).range
  }, [anchor, focus, bounds, merges])
  const { select } = cursor
  const extend = useCallback((to: SheetSelection) => setHeld({ anchor, focus: to }), [anchor])
  const selectRange = useCallback(
    (box: SheetRectangle) => {
      const start = { row: box.top, column: box.left }
      select(start, true)
      setHeld({ anchor: start, focus: { row: box.bottom, column: box.right } })
    },
    [select]
  )
  return {
    range,
    multi: isMultiCell(range),
    extended: focus !== undefined,
    focus: focus ?? anchor,
    extend,
    selectRange,
    selectAll: () => selectRange({ top: 1, left: 1, bottom: bounds.rows, right: bounds.columns }),
    collapse: () => setHeld(undefined),
  }
}
