/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Why a row of a file is not imported at all, as the check tells it before
 * anything is written. A row that breaks something is refused whole: nothing of
 * it is added, tied or counted among the rows that are.
 */

import type { ComparedValues } from './import-comparison-service'

/** One thing that refuses a row. */
export interface RowRefusal {
  readonly row: number
  /**
   * `invalid`: the field cannot take the value; `unclear`: the value could be
   * two and nothing settles which; `taken`: the value must be unique, and
   * another row or record has it; `rule`: a rule of the app, in its `message`.
   */
  readonly reason: 'invalid' | 'unclear' | 'taken' | 'rule'
  readonly field?: string | undefined
  readonly message?: string | undefined
}

/** The refusals of each row that has any. */
export type RefusedRows = ReadonlyMap<number, readonly RowRefusal[]>

export const NO_ROW_REFUSED: RefusedRows = new Map()

/** What a refusal is told once for: the words of a rule, or the field it is about. */
const subjectOf = ({ reason, field, message }: RowRefusal): string =>
  JSON.stringify(reason === 'rule' ? [reason, message] : [field])

/** Refusals by row, a field told once for each row: the first reason given for it is kept. */
export const refusedRowsOf = (refusals: readonly RowRefusal[]): RefusedRows =>
  new Map(
    [...Map.groupBy(refusals, ({ row }) => row)].map(([row, all]) => [
      row,
      [...Map.groupBy(all, subjectOf).values()].map((same) => same[0]!),
    ])
  )

/** A row to add, with what it gives each field whose value must be unique. */
export interface UniqueRow {
  readonly row: number
  readonly values: ComparedValues
}

const keyOf = (field: string, value: string): string => JSON.stringify([field, value])

/**
 * The unique values that are not free: one a record holds (`held`, by field),
 * or one an earlier row of the file takes. A row takes its values only when all
 * of them are free, so the next row giving one of a refused row is added.
 */
export const takenValues = (
  rows: readonly UniqueRow[],
  held: ReadonlyMap<string, ReadonlySet<string>>
): readonly RowRefusal[] => {
  const given = new Set<string>()
  return rows.flatMap(({ row, values }): readonly RowRefusal[] => {
    const entries = Object.entries(values)
    const taken = entries.filter(
      ([field, value]) => held.get(field)?.has(value) === true || given.has(keyOf(field, value))
    )
    if (taken.length > 0) return taken.map(([field]) => ({ row, reason: 'taken', field }))
    // eslint-disable-next-line functional/immutable-data -- local to this walk: a file of 50,000 rows must not copy the set once per row
    entries.forEach(([field, value]) => given.add(keyOf(field, value)))
    return []
  })
}
