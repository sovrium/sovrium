/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { boardCountsQuery } from '@/domain/models/app/pages/data-plan/board-counts-service'
import { boardCountsOf, heldCountsOf, type BoardCounts } from './board-counts'
import { buildKanbanGrid, type KanbanGrid } from './group-lanes'
import {
  groupRecords,
  groupValueOf,
  withUncategorizedLabel,
  type KanbanHeaderPaint,
} from './group-records'
import type { ViewStrings } from '../parts/view-states'
import type { TableRecord } from '../runtime/types'
import type { KanbanSwimlanes } from '@/domain/models/app/pages/components/component-types/data/kanban/schema'

/** What the board's layout reads of the island's props. */
export interface BoardLayoutProps {
  readonly uiStrings?: ViewStrings
  readonly swimlanes?: KanbanSwimlanes
  readonly columnOptions?: readonly string[]
  readonly columnColors?: Readonly<Record<string, string>>
  readonly columnLabels?: Readonly<Record<string, string>>
  readonly swimlaneLabels?: Readonly<Record<string, string>>
  readonly swimlaneOptions?: readonly string[]
}

/**
 * Build the (lane, column) grid — or nothing at all, for a board that declares
 * no second axis.
 *
 * `undefined` is what the board branches on, so a config with no `swimlanes`
 * key produces exactly the flat column list it always has.
 */
function resolveGrid(input: {
  readonly records: readonly TableRecord[]
  readonly columnField: string
  readonly columnOptions: readonly string[] | undefined
  readonly columnPaint: KanbanHeaderPaint
  readonly swimlanes: KanbanSwimlanes | undefined
  readonly swimlaneOptions: readonly string[] | undefined
  readonly swimlaneLabels: Readonly<Record<string, string>> | undefined
  readonly counts: BoardCounts | undefined
}): KanbanGrid | undefined {
  const laneField = input.swimlanes?.field
  if (!laneField) return undefined
  return buildKanbanGrid({
    records: input.records,
    columnField: input.columnField,
    columnOptions: input.columnOptions,
    columnPaint: input.columnPaint,
    laneField,
    laneOptions: input.swimlaneOptions,
    laneLabels: input.swimlaneLabels,
    // Defaults TRUE, matching the column axis: a declared option draws its lane
    // even when empty, which is what makes `emptyColumnMessage` reachable one
    // level deeper than a single-axis board needs it.
    showEmptyLanes: input.swimlanes?.showEmpty !== false,
    ...(input.counts ? { counts: input.counts } : {}),
  })
}

/** What the board holds, as its layout reads it (`use-board-records.ts`). */
export interface BoardHeld {
  /** The cards drawn. */
  readonly shown: readonly TableRecord[]
  /** Every card the board holds, drawn or not. */
  readonly localRecords: readonly TableRecord[]
  /** The groups the server counted, when the board asked for them. */
  readonly groups: unknown
  /** How many columns there are, when the server answered only the first ones. */
  readonly groupTotal: number | undefined
  /** The board holds every card its source answers. */
  readonly whole: boolean
}

/**
 * A header's counts: the server's count of what the reader may read, when the
 * board asked for it (`groups`, see {@link countsQueryOf}); otherwise the cards
 * it holds, once it holds every card its source answers; otherwise none.
 */
const countsOfBoard = (
  board: BoardHeld,
  columnField: string,
  laneField: string | undefined
): BoardCounts | undefined =>
  boardCountsOf(board.groups, Boolean(laneField)) ??
  (board.whole ? heldCountsOf(board.localRecords, columnField) : undefined)

/**
 * The single-axis columns and, on a two-axis board, the (lane, column) grid,
 * each header counted by {@link countsOfBoard}.
 *
 * Over a field with open values the server answered the first columns in the
 * field's sort order (`groupTotal`): those are the columns, in that order, and
 * a card held in another is not drawn. `columnsShown` is then how many are
 * drawn, of `groupTotal`.
 */
export function boardLayoutOf(
  props: BoardLayoutProps,
  board: BoardHeld,
  columnField: string
): {
  readonly columns: ReturnType<typeof groupRecords>
  readonly grid: KanbanGrid | undefined
  readonly columnsShown?: number
} {
  const { swimlanes, swimlaneOptions, uiStrings } = props
  const counts = countsOfBoard(board, columnField, swimlanes?.field)
  // A value the server titled (a linked record's label, a person's name) reads by that title.
  const swimlaneLabels = withUncategorizedLabel(
    { ...counts?.lanes?.labels, ...props.swimlaneLabels },
    uiStrings
  )
  const columnPaint = {
    colors: props.columnColors,
    labels: withUncategorizedLabel({ ...counts?.columns.labels, ...props.columnLabels }, uiStrings),
  }
  const bounded = board.groupTotal === undefined ? undefined : counts?.columns.values
  const columnOptions = bounded ?? props.columnOptions
  const shown = board.shown.filter(
    (record) => !bounded || bounded.includes(groupValueOf(record[columnField]))
  )
  const lanes = { columnOptions, columnPaint, swimlanes, swimlaneOptions, swimlaneLabels, counts }
  const counted = counts ? { counted: counts.columns } : {}
  return {
    columns: groupRecords(shown, columnField, columnOptions, { ...columnPaint, ...counted }),
    grid: resolveGrid({ records: shown, columnField, ...lanes }),
    ...(bounded && { columnsShown: bounded.length }),
  }
}

/**
 * The query a board's read adds so the server counts each column (and each
 * column of each lane) over every record the reader may read, bounding the
 * columns of a field with open values (`boardCountsQuery`): only when the
 * board reads a table directly. A view groups by its own declaration, which
 * may name another field, and a system source or a read model answers whole,
 * so those ask nothing and their answer's groups are never read as the
 * board's: their columns show a count only once the board holds every card.
 */
export const countsQueryOf = (props: {
  readonly dataSource?: {
    readonly table?: string
    readonly system?: unknown
    readonly view?: string
  }
  readonly kanbanGroupBy?: unknown
  readonly swimlanes?: unknown
  readonly columnOptions?: unknown
}): Readonly<Record<string, string>> | undefined => {
  const source = props.dataSource
  return source?.table !== undefined && source.system === undefined && source.view === undefined
    ? boardCountsQuery(props)
    : undefined
}
