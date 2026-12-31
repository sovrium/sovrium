/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  KANBAN_COLUMN_AGGREGATE_CLASSES,
  KANBAN_COLUMN_TITLE_CLASSES,
  computeKanbanSwimlaneToggleClasses,
  computeKanbanColumnCountClasses,
  computeKanbanColumnDotClasses,
  computeKanbanColumnHeaderClasses,
} from '@/presentation/design/kanban-default-classes'
import { columnDropId } from './collision-detection'
import { aggregateColumn, formatColumnFigure } from './column-aggregate'
import { KanbanCell } from './kanban-cell'
import { LaneChevron } from './kanban-swimlane'
import { useKanbanFormat } from './use-kanban-format'
import type { KanbanColumnPlacement } from './column-sizing'
import type { KanbanColumnData } from './group-records'
import type { KanbanCard } from '@/domain/models/app/pages/components/component-types/data/kanban/schema'
import type { ReactElement } from 'react'

/**
 * DOM id of a foldable column's card well — the target of its `aria-controls`.
 * Scoped by the board's own id, so two boards on one page that share a column
 * value never point their toggles at each other's well.
 */
const columnBodyId = (idPrefix: string, value: string): string =>
  `${idPrefix}-column-${encodeURIComponent(value)}`

/**
 * The column title — plain text, or, on a board that declares
 * `kanbanGroupBy.collapsed`, the WAI-ARIA disclosure a swimlane header uses:
 * `<h2><button aria-expanded aria-controls>`, the whole label the hit target.
 * `expanded` is `undefined` on a board whose columns do not fold.
 */
function ColumnTitle({
  value,
  label,
  bodyId,
  expanded,
  onToggle,
}: {
  readonly value: string
  /** What the header prints: the option's label, else its stored value. */
  readonly label: string
  readonly bodyId: string | undefined
  readonly expanded: boolean | undefined
  readonly onToggle: ((value: string) => void) | undefined
}): ReactElement {
  if (expanded === undefined || !onToggle || bodyId === undefined) {
    return <h2 className={KANBAN_COLUMN_TITLE_CLASSES}>{label}</h2>
  }
  return (
    <h2 className={KANBAN_COLUMN_TITLE_CLASSES}>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={bodyId}
        className={computeKanbanSwimlaneToggleClasses()}
        onClick={() => onToggle(value)}
      >
        <LaneChevron expanded={expanded} />
        {label}
      </button>
    </h2>
  )
}

/**
 * The column's `kanbanGroupBy.aggregate` figure, over the cards it holds now —
 * so a dropped card moves its amount from one header to the other. Nothing on a
 * board without one, or when the figure has no value (`aggregateColumn`).
 */
function ColumnFigure({ column }: { readonly column: KanbanColumnData }): ReactElement | undefined {
  const format = useKanbanFormat()
  const { aggregate } = format
  const value = aggregate && aggregateColumn(column.records, aggregate)
  if (!aggregate || value === undefined) return undefined
  return (
    <span
      data-column-aggregate={aggregate.function}
      className={KANBAN_COLUMN_AGGREGATE_CLASSES}
    >
      {formatColumnFigure(value, aggregate, format)}
    </span>
  )
}

/**
 * How many records of a column the reader may read, which only a screen reader
 * says in words: "2 records", "1 record", in the page language.
 */
function ColumnCount({ count }: { readonly count: number }): ReactElement {
  const { words } = useKanbanFormat()
  const named =
    count === 1
      ? (words?.['sharedFilter.resultCountOne'] ?? '{count} record')
      : (words?.['sharedFilter.resultCount'] ?? '{count} records')
  return (
    <span
      data-slot="badge"
      data-variant="secondary"
      className={computeKanbanColumnCountClasses()}
      aria-label={named.replace('{count}', String(count))}
    >
      {count}
    </span>
  )
}

/**
 * Column header: the optional colored status accent dot, the column label, the
 * record-count badge and the `kanbanGroupBy.aggregate` figure.
 *
 * ONE flex line, the count pushed right by its own `ml-auto`: with
 * `justify-between`, a truncating label and a right-aligned count would leave
 * the accent dot stranded mid-row.
 *
 * The title is a heading — `data-kanban` specs resolve it with
 * `getByRole('heading', { name })`, so the heading semantics are a contract —
 * and an `<h2>`: a board sits under its page's `<h1>`, and a column title one
 * level below it keeps the outline unbroken (RGAA 9.1), with a card's own
 * `<h3>` title under it.
 *
 * EXPORTED because a two-axis board draws this row ONCE above all its lanes
 * rather than once per cell — the columns are labelled in one place and every
 * lane repeats their geometry underneath. A header per cell would put one copy
 * of each column name per lane on the page, turning a single heading into a
 * count that grows with the data.
 */
export function KanbanColumnHeader({
  column,
  bodyId,
  expanded,
  onToggle,
}: {
  readonly column: KanbanColumnData
  /** DOM id of the well a foldable header controls; absent on a board whose columns do not fold. */
  readonly bodyId?: string
  /** Open state of a foldable column; absent on a board whose columns do not fold. */
  readonly expanded?: boolean
  readonly onToggle?: (value: string) => void
}): ReactElement {
  return (
    <div
      data-slot="kanban-column-header"
      className={computeKanbanColumnHeaderClasses()}
    >
      {column.color ? (
        <span
          className={computeKanbanColumnDotClasses()}
          data-column-accent
          // eslint-disable-next-line react-perf/jsx-no-new-object-as-prop -- per-column accent colour is dynamic config data; React Compiler not yet enabled in Bun (see docs/infrastructure/ui/react.md)
          style={{ backgroundColor: column.color }}
          aria-hidden="true"
        />
      ) : undefined}
      <ColumnTitle
        value={column.value}
        label={column.label ?? column.value}
        bodyId={bodyId}
        expanded={expanded}
        onToggle={onToggle}
      />
      {/* How many records of the column the reader may read: the server's count, or
          the cards of a board holding every card its source answers; else no count. */}
      {column.count === undefined ? undefined : <ColumnCount count={column.count} />}
      <ColumnFigure column={column} />
    </div>
  )
}

/**
 * One column of a SINGLE-axis board: its header, over its own droppable well.
 *
 * The well itself, the drop target, the sortable context and the empty message
 * all live in {@link KanbanCell}, which a two-axis board draws headerless at
 * every (lane, column) intersection.
 */
export function KanbanColumn({
  column,
  emptyMessage,
  card,
  expanded,
  onToggle,
  idPrefix,
  placement,
}: {
  readonly column: KanbanColumnData
  readonly placement?: KanbanColumnPlacement
  readonly emptyMessage?: string
  readonly card?: KanbanCard
  /** Open state, present only on a board that declares `kanbanGroupBy.collapsed`. */
  readonly expanded?: boolean
  readonly onToggle?: (value: string) => void
  /** The board's DOM-id scope, so a foldable column's `aria-controls` is unique per page. */
  readonly idPrefix: string
}): ReactElement {
  const bodyId = expanded === undefined ? undefined : columnBodyId(idPrefix, column.value)
  return (
    <KanbanCell
      column={column}
      dropId={columnDropId(column.value)}
      emptyMessage={emptyMessage}
      card={card}
      header={
        <KanbanColumnHeader
          column={column}
          bodyId={bodyId}
          expanded={expanded}
          onToggle={onToggle}
        />
      }
      folded={expanded === false}
      bodyId={bodyId}
      placement={placement}
    />
  )
}
