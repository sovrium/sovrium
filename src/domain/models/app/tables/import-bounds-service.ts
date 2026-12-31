/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The values of a row its own columns refuse once they are written, read from
 * what the config declares: a number outside the bounds of its field, a choice
 * the field does not offer. The database keeps the same rules and is the one
 * that binds; its refusal names no field, so an import says it beforehand.
 */

import { findColumnBoundRefusal, type BoundedColumn } from './column-bounds-validation'
import { findUndeclaredSingleSelectValues } from './single-select-values-validation'

type Row = Readonly<Record<string, unknown>>

/** The least a rating holds when its config gives only the most (`sql-check-constraints.ts`). */
const FIRST_RATING = 1

/** `column` with the bounds it has without declaring them. */
export const boundedOf = (column: BoundedColumn): BoundedColumn => {
  if (column.type === 'progress') return { ...column, min: 0, max: 100 }
  return column.type === 'rating' && column.max !== undefined
    ? { ...column, min: column.min ?? FIRST_RATING }
    : column
}

/** The fields of `columns` whose value in `row` is out of what they take; an empty value is none. */
export const fieldsOutOfBounds = (
  columns: readonly BoundedColumn[],
  row: Row
): readonly string[] => {
  const given = columns.filter(({ name }) => row[name] !== undefined && row[name] !== '')
  const chosen = findUndeclaredSingleSelectValues(given, row).map(({ field }) => field)
  const bounded = given
    .filter((column) => findColumnBoundRefusal([boundedOf(column)], row) !== undefined)
    .map(({ name }) => name)
  return [...new Set([...bounded, ...chosen])]
}
