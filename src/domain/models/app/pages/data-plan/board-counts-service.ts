/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a board asks the server to count beside its cards: the `groupBy` of its
 * records read, so each column's badge is the number of records of that
 * column the reader may read, counted by the database over every row her
 * rules admit, never the cards the browser holds.
 *
 * The column field comes first, so the first level of the answer counts each
 * column over the whole board; a board with swimlanes asks for the lane field
 * as the second level, which counts each column of each lane. Nothing is
 * asked of a board whose column field its reader may not read (an empty
 * field): the server would refuse to group by it.
 *
 * Shared by the page data plan (`planned-reads-service.ts`), which reads the
 * board's first answer with the page, and the board's island, which asks the
 * same question after a filter or a write: one function, so the two keys
 * cannot drift apart and the island always finds its seeded answer.
 */

/** A field name the board names, when it names one. */
const fieldOf = (axis: unknown): string | undefined => {
  const field = (axis as { readonly field?: unknown } | undefined)?.field
  return typeof field === 'string' && field.length > 0 ? field : undefined
}

/**
 * The `groupBy` a board's records read carries: `column`, or `column,lane` on a
 * board with swimlanes; `undefined` when its column field is not readable.
 */
export const boardCountsGroupBy = (board: {
  readonly kanbanGroupBy?: unknown
  readonly swimlanes?: unknown
}): string | undefined => {
  const column = fieldOf(board.kanbanGroupBy)
  if (column === undefined) return undefined
  const lane = fieldOf(board.swimlanes)
  return lane === undefined || lane === column ? column : `${column},${lane}`
}

/**
 * The most columns a board draws over a field with open values (a text, a
 * user, a relationship): an engine constant, never a key. The server answers
 * the first ones in the field's sort order and how many there are, and the
 * board says so past the bound ("Showing 50 of 312 columns").
 */
export const BOARD_COLUMN_BOUND = 50

/**
 * The query a board's records read adds so the server counts its columns:
 * `groupBy` ({@link boardCountsGroupBy}) and, over a field with open values,
 * `groupLimit`, the column bound, so only the first columns cross the wire
 * with the number of them. A field with declared options draws every option,
 * so its columns are never bounded. `undefined` when there is nothing to count.
 */
export const boardCountsQuery = (board: {
  readonly kanbanGroupBy?: unknown
  readonly swimlanes?: unknown
  readonly columnOptions?: unknown
}): Readonly<Record<string, string>> | undefined => {
  const groupBy = boardCountsGroupBy(board)
  if (groupBy === undefined) return undefined
  const declared = Array.isArray(board.columnOptions) && board.columnOptions.length > 0
  return declared ? { groupBy } : { groupBy, groupLimit: String(BOARD_COLUMN_BOUND) }
}
