/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { groupValueOf, type CountedValues } from './group-records'
import type { TableRecord } from '../runtime/types'

/** One group a grouped records read counted: its values outermost first, its size, its title. */
interface RecordGroupCount {
  readonly path: readonly string[]
  readonly count: number
  readonly label?: unknown
}

/** The groups of a records answer, each with its path (a one-level answer's name is its path). */
const groupsOf = (raw: unknown): readonly RecordGroupCount[] | undefined =>
  Array.isArray(raw)
    ? raw.map(
        (group: {
          readonly name?: unknown
          readonly path?: unknown
          readonly count?: unknown
          readonly label?: unknown
        }) => ({
          path: Array.isArray(group.path) ? group.path.map(String) : [String(group.name ?? '')],
          count: Number(group.count) || 0,
          label: group.label,
        })
      )
    : undefined

/** The counts a board draws in its headers: per column, and per lane on a two-axis board. */
export interface BoardCounts {
  readonly columns: CountedValues
  readonly lanes?: CountedValues
}

/** A group path in the board's buckets: an empty value is the unstaged bucket. */
const keyOf = (path: readonly string[]): string => JSON.stringify(path.map(groupValueOf))

/**
 * The board's header counts, as the server counted them over every record the
 * reader may read: each column and, on a board with swimlanes, each lane (the
 * sum of its cells the server counted). Nothing is counted from the cards the
 * board holds: after a drop, the write's receipt reads the board again (its
 * read asks `groupBy` of the moved field), and the counts move with that answer.
 *
 * `undefined` when the board asked for no counts (a view, a system source or a
 * read model): the board then shows a count only once it holds every card its
 * source answers ({@link heldCountsOf}).
 */
export function boardCountsOf(raw: unknown, laned: boolean): BoardCounts | undefined {
  const groups = groupsOf(raw)
  if (groups === undefined) return undefined
  const counted = new Map(groups.map((group) => [keyOf(group.path), group.count]))
  const countAt = (path: readonly string[]): number => counted.get(keyOf(path)) ?? 0
  // Each value a depth counts, in the server's order, titled when the server
  // labelled it (a linked record's label, a person's name).
  const levelAt = (depth: number): Omit<CountedValues, 'countOf'> => {
    const values = new Set<string>()
    const labels: Record<string, string> = {}
    groups.forEach(({ path, label }) => {
      if (path.length !== depth + 1) return
      const value = groupValueOf(path[depth])
      values.add(value)
      if (typeof label === 'string') labels[value] = label
    })
    return { values: [...values], labels }
  }
  const columns = { ...levelAt(0), countOf: (value: string) => countAt([value]) }
  if (!laned) return { columns }
  const laneCount = (value: string): number =>
    columns.values.reduce((sum, column) => sum + countAt([column, value]), 0)
  return { columns, lanes: { ...levelAt(1), countOf: laneCount } }
}

/**
 * The column counts of a board that holds EVERY card its source answers (a
 * view, a system source or a read model, which answer no grouped count): the
 * cards it holds are then the true count of each column. Never used for a
 * board holding fewer: a count of the cards held is not the column's.
 */
export const heldCountsOf = (records: readonly TableRecord[], columnField: string): BoardCounts => {
  const counts = new Map<string, number>()
  records.forEach((record) => {
    const value = groupValueOf(record[columnField])
    counts.set(value, (counts.get(value) ?? 0) + 1)
  })
  return { columns: { values: [...counts.keys()], countOf: (value) => counts.get(value) ?? 0 } }
}
