/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { groupRecords, type KanbanColumnData, type KanbanHeaderPaint } from './group-records'
import type { TableRecord } from '../runtime/types'
import type { BoardCounts } from './board-counts'

/** One lane of a two-axis board: its value, and the full column set inside it. */
export interface KanbanLaneData {
  readonly value: string
  /** The lane option's label in the page language, when it differs from `value`. */
  readonly label?: string
  readonly columns: readonly KanbanColumnData[]
}

export interface BuildKanbanGridInput {
  readonly records: readonly TableRecord[]
  readonly columnField: string
  readonly columnOptions: readonly string[] | undefined
  readonly columnPaint: KanbanHeaderPaint
  readonly laneField: string
  readonly laneOptions: readonly string[] | undefined
  readonly laneLabels?: Readonly<Record<string, string>>
  /** Draw a declared lane that holds no records. Defaults to `true`. */
  readonly showEmptyLanes: boolean
  /** The server's counts, when the answer carries them: headers count every record, not the held ones. */
  readonly counts?: BoardCounts
}

/** The column values every lane draws, resolved ONCE from the whole record set. */
export interface KanbanGrid {
  readonly lanes: readonly KanbanLaneData[]
  readonly columnHeaders: readonly KanbanColumnData[]
}

/** A lane's size: the server's count, or the cards of a whole answer. */
const sizeOf = (lane: KanbanColumnData): number => lane.count ?? lane.records.length

/**
 * Split a board into the grid its two grouping axes describe.
 *
 * ─── WHY THIS CALLS `groupRecords` TWICE RATHER THAN BUCKETING ITSELF ──────
 *
 * The lane axis inherits the column axis' semantics wholesale — that is the
 * contract `KanbanSwimlanesSchema` states, and the one thing a second grouping
 * implementation would quietly break. Declared option order, an undeclared
 * value appended rather than dropped, and one `Uncategorized` bucket for a
 * null/empty field are all rules that live in exactly one function today. They
 * still do.
 *
 * ─── THE COLUMN SET IS RESOLVED ACROSS ALL RECORDS, NOT PER LANE ───────────
 *
 * Grouping each lane's own records would give each lane its own column list, so
 * an undeclared value present in one lane only would append a fourth column
 * there and nowhere else — and every column right of the gap would then sit at
 * a different x in that lane than in its neighbours. A board is read DOWN a
 * column as much as along a lane, so the column vocabulary is computed once
 * from the whole set and handed to every lane as its `columnOptions`. That also
 * makes the empty cell reachable, which is what surfaces `emptyColumnMessage`
 * one level deeper than a single-axis board needs it.
 */
export function buildKanbanGrid(input: BuildKanbanGridInput): KanbanGrid {
  const { records, columnField, columnOptions, columnPaint, laneField, counts } = input

  // The whole-board column set, in the order the single-axis board would draw
  // it. Doubles as the shared header row, so its counts are board-wide totals.
  const columnHeaders = groupRecords(records, columnField, columnOptions, {
    ...columnPaint,
    ...(counts ? { counted: counts.columns } : {}),
  })
  const columnValues = columnHeaders.map((column) => column.value)

  const allLanes = groupRecords(records, laneField, input.laneOptions, {
    labels: input.laneLabels,
    ...(counts?.lanes ? { counted: counts.lanes } : {}),
  })
  const lanes = input.showEmptyLanes ? allLanes : allLanes.filter((lane) => sizeOf(lane) > 0)

  return {
    columnHeaders,
    lanes: lanes.map((lane) => ({
      value: lane.value,
      ...(lane.label ? { label: lane.label } : {}),
      columns: groupRecords(lane.records, columnField, columnValues, columnPaint),
    })),
  }
}
