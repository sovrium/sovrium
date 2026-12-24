/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useMemo } from 'react'
import { useRecordSelectionToggle } from '../hooks/use-lazy-shared-filter-publisher'
import { ReadingCue } from '../parts/reading-cue'
import { BoardColumnsLine, BoardContinuation } from './board-continuation'
import { boardLayoutOf, countsQueryOf } from './board-layout'
import { buildKanbanDragHandler } from './build-drag-handler'
import { KanbanBoard } from './kanban-board'
import { KanbanFormatProvider } from './kanban-format-context'
import { KanbanFailure, KanbanLoading, MissingGroupBy } from './kanban-skeleton'
import { useBoardRecords } from './use-board-records'
import { useKanbanDragGate } from './use-kanban-drag-gate'
import type { FieldMetaMap } from '../hooks/use-inline-editing'
import type { SharedFilterPublisherConfig } from '../hooks/use-shared-filter-publisher'
import type { ViewStrings } from '../parts/view-states'
import type { BoardPagination } from './use-board-window'
import type {
  KanbanCard,
  KanbanDrag,
  KanbanGroupBy,
  KanbanSwimlanes,
} from '@/domain/models/app/pages/components/component-types/data/kanban/schema'
import type { DataFilter, DataSort } from '@/domain/models/app/pages/components/data-source'
import type { SystemSource } from '@/domain/models/app/pages/components/system-source'
import type { RecordTextFields } from '@/domain/models/app/tables/record-text-service'
import type { ReactElement } from 'react'

export interface KanbanIslandProps {
  /** The board's own words in the page language, where they differ from English. */
  readonly uiStrings?: ViewStrings
  /** The channel the board publishes the card a reader selects on. */
  readonly publishes?: SharedFilterPublisherConfig
  readonly dataSource?: {
    /** DB-table binding — ABSENT for a system-source binding. */
    readonly table?: string
    /**
     * System read-endpoint binding (CAP-1). Groups rows from a named read
     * endpoint instead of a declared DB table. Mutually exclusive with `table`.
     */
    readonly system?: SystemSource
    readonly view?: string
    readonly filter?: readonly DataFilter[]
    readonly sort?: readonly DataSort[]
    /** `style: infinite` draws the board a page of cards at a time, as the reader scrolls. */
    readonly pagination?: BoardPagination
  }
  readonly kanbanGroupBy?: KanbanGroupBy
  /**
   * The board's SECOND grouping axis. Absent on every board that declares none,
   * and its absence is what keeps that board a flat row of columns.
   */
  readonly swimlanes?: KanbanSwimlanes
  readonly card?: KanbanCard
  readonly drag?: KanbanDrag
  readonly emptyColumnMessage?: string
  readonly colorField?: string
  /**
   * Distinct values to render as columns, derived from the groupBy field's
   * schema-defined options (e.g. single-select / status options). When
   * provided, the board renders one column per option even if no record has
   * that value yet — this is what surfaces the empty-column message.
   */
  readonly columnOptions?: readonly string[]
  /**
   * A `columnValue → hex color` map derived from a colored `status` groupBy
   * field, so each column can render its option color as a header accent.
   * Absent when grouping by a plain (uncolored) single-select.
   */
  readonly columnColors?: Readonly<Record<string, string>>
  /** `value → label` per axis, in the page language: what a column or lane header prints. */
  readonly columnLabels?: Readonly<Record<string, string>>
  readonly swimlaneLabels?: Readonly<Record<string, string>>
  /**
   * Distinct values to render as lanes, derived from `swimlanes.field`'s
   * schema-defined options — the lane axis' counterpart to `columnOptions`, and
   * what makes a declared-but-unused lane render (and `showEmpty: false`
   * meaningful, since a lane can only be suppressed if it could have appeared).
   */
  readonly swimlaneOptions?: readonly string[]
  /**
   * `optionValue → #RRGGBB` declared on the field `card.colorField` names,
   * resolved server-side from `app.tables` (an island receives records, never
   * the field schema). Absent when the field declares no option colours — the
   * cards then keep the default monochrome surface, since a kanban card has
   * never invented a hue of its own ([internal ref] A7 ruling 5).
   */
  readonly colorFieldColors?: Readonly<Record<string, string>>
  /**
   * Declared display properties of the columns the card footer names, resolved
   * server-side from `app.tables` — what lets a `currency` footer item print
   * the column's own currency, precision and separators.
   */
  readonly fieldMeta?: FieldMetaMap
  /** How each formatted field reads in a card's text, resolved server-side. */
  readonly recordText?: RecordTextFields
  /** The design entry's `card` part, its states folded in, resolved server-side. */
  readonly cardClass?: string
}

/**
 * The board's column field. An EMPTY `kanbanGroupBy` is a board whose column
 * field its reader may not read (the server drops it for her): `''`, under
 * which one column holds every card. An absent one is a missing configuration.
 */
const columnFieldOf = (groupBy: KanbanGroupBy | undefined): string | undefined =>
  groupBy === undefined ? undefined : (groupBy.field ?? '')

/**
 * The column `aggregate`, computed over the cards held: drawn only once the
 * board holds every card its source answers, never as a column's figure.
 */
const wholeAggregateOf = (whole: boolean, groupBy: KanbanGroupBy | undefined) =>
  whole ? groupBy?.aggregate : undefined

/**
 * The placeholder a board renders INSTEAD of itself, or `undefined` when there
 * is a board to draw: its own function so the composition root stays inside
 * the cyclomatic-complexity cap.
 */
function resolveBoardState(input: {
  readonly groupByField: string | undefined
  readonly isLoading: boolean
  readonly strings: ViewStrings
  readonly isError: boolean
  readonly error: unknown
}): ReactElement | undefined {
  if (input.groupByField === undefined) return <MissingGroupBy strings={input.strings} />
  if (input.isLoading) return <KanbanLoading {...input} />
  if (input.isError) return <KanbanFailure {...input} />
  return undefined
}

/**
 * The board. Its bound table reaches every card through the format context
 * (`format.table`), so a card's `openSheet` names it as a grid row's does and
 * the drawer binds the card's record only to the forms editing that table. The
 * colour-field hues and the drag gate travel the same way: only the card reads
 * them, so no column, lane or cell between here and it carries them.
 */
export default function KanbanIsland(props: KanbanIslandProps): ReactElement {
  const { dataSource, kanbanGroupBy, swimlanes, card, drag, emptyColumnMessage } = props
  const board = useBoardRecords(dataSource, countsQueryOf(props))
  const { localRecords, setLocalRecords, reading } = board
  const groupByField = columnFieldOf(kanbanGroupBy)
  const laneField = swimlanes?.field
  const laneFields = useMemo(() => [groupByField, laneField], [groupByField, laneField])
  const { draggableEnabled, persistEnabled } = useKanbanDragGate(dataSource, drag, laneFields)
  const { fieldMeta, colorFieldColors, recordText } = props
  const format = {
    fieldMeta,
    table: dataSource?.table,
    colorFieldColors,
    draggableEnabled,
    laneFields,
    recordText,
    select: useRecordSelectionToggle(props.publishes),
    aggregate: wholeAggregateOf(board.whole, kanbanGroupBy),
    cardClass: props.cardClass,
  }

  const state = resolveBoardState({ ...board, groupByField, strings: props.uiStrings })
  if (state || groupByField === undefined)
    return state ?? <MissingGroupBy strings={props.uiStrings} />

  const { columns, grid, columnsShown } = boardLayoutOf(props, board, groupByField)
  const handleDragEnd = buildKanbanDragHandler({
    localRecords,
    setLocalRecords,
    groupByField,
    laneField,
    drag,
    tableName: format.table,
    persist: persistEnabled,
  })

  return (
    <KanbanFormatProvider {...format}>
      <ReadingCue reading={reading} />
      <KanbanBoard
        columns={columns}
        grid={grid}
        swimlanes={swimlanes}
        groupBy={kanbanGroupBy}
        card={card}
        emptyColumnMessage={emptyColumnMessage ?? props.uiStrings?.['kanban.empty']}
        onDragEnd={handleDragEnd}
      />
      <BoardContinuation
        continuation={board.continuation}
        words={props.uiStrings}
      />
      <BoardColumnsLine
        shown={columnsShown}
        total={board.groupTotal}
        words={props.uiStrings}
      />
    </KanbanFormatProvider>
  )
}
