/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A1 notation, read and written: a column's letters as a number from 1
 * (`A` is 1, `Z` 26, `AA` 27), an address as its column and row, a range as
 * the rectangle it covers. Pure.
 */

/** A cell's position: its column and row, each from 1. */
export interface SheetPosition {
  readonly column: number
  readonly row: number
}

/** A rectangle of cells, its corners inclusive. */
export interface SheetRectangle {
  readonly top: number
  readonly left: number
  readonly bottom: number
  readonly right: number
}

/** `A` → 1, `Z` → 26, `AA` → 27. */
export const columnNumberOf = (letters: string): number =>
  [...letters].reduce((total, letter) => total * 26 + (letter.charCodeAt(0) - 64), 0)

/** 1 → `A`, 27 → `AA`. */
export const columnLettersOf = (column: number): string =>
  column <= 0
    ? ''
    : columnLettersOf(Math.floor((column - 1) / 26)) + String.fromCharCode(65 + ((column - 1) % 26))

const ADDRESS = /^([A-Z]{1,3})([1-9][0-9]*)$/

/** `B2` → column 2, row 2; `undefined` for text that is not an address. */
export const positionOf = (address: string): SheetPosition | undefined => {
  const match = ADDRESS.exec(address)
  if (match === null) return undefined
  return { column: columnNumberOf(match[1] ?? ''), row: Number(match[2]) }
}

/** Column 2, row 2 → `B2`. */
export const addressOf = ({ column, row }: SheetPosition): string =>
  `${columnLettersOf(column)}${row}`

/** `B2:D9` (or `B2`) → its rectangle, corners in any order; `undefined` when unreadable. */
export const rectangleOf = (range: string): SheetRectangle | undefined => {
  const [from = '', to = from] = range.split(':')
  const start = positionOf(from)
  const end = positionOf(to)
  if (start === undefined || end === undefined) return undefined
  return {
    top: Math.min(start.row, end.row),
    bottom: Math.max(start.row, end.row),
    left: Math.min(start.column, end.column),
    right: Math.max(start.column, end.column),
  }
}

/** The rectangle written back as a range: `B2` for one cell, `B2:D9` otherwise. */
export const rangeOf = (rectangle: SheetRectangle): string => {
  const start = addressOf({ column: rectangle.left, row: rectangle.top })
  const end = addressOf({ column: rectangle.right, row: rectangle.bottom })
  return start === end ? start : `${start}:${end}`
}

/** Whether `position` lies inside `rectangle`. */
export const isInside = (position: SheetPosition, rectangle: SheetRectangle): boolean =>
  position.row >= rectangle.top &&
  position.row <= rectangle.bottom &&
  position.column >= rectangle.left &&
  position.column <= rectangle.right

/** Whether two rectangles share at least one cell. */
export const rectanglesOverlap = (a: SheetRectangle, b: SheetRectangle): boolean =>
  a.left <= b.right && b.left <= a.right && a.top <= b.bottom && b.top <= a.bottom

/** The smallest rectangle holding every position, `undefined` for none. */
export const boundingRectangleOf = (
  positions: readonly SheetPosition[]
): SheetRectangle | undefined =>
  positions.reduce<SheetRectangle | undefined>(
    (box, { row, column }) =>
      box === undefined
        ? { top: row, bottom: row, left: column, right: column }
        : {
            top: Math.min(box.top, row),
            bottom: Math.max(box.bottom, row),
            left: Math.min(box.left, column),
            right: Math.max(box.right, column),
          },
    undefined
  )
