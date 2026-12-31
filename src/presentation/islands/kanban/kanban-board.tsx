/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { DndContext, type DragEndEvent, type UniqueIdentifier } from '@dnd-kit/core'
import { useId } from 'react'
import {
  computeKanbanBoardClasses,
  computeKanbanScrollEdgeClasses,
} from '@/presentation/design/kanban-default-classes'
import { kanbanCollisionDetection } from './collision-detection'
import { kanbanColumnPlacement } from './column-sizing'
import { KanbanColumn } from './kanban-column'
import { KanbanSwimlaneGrid } from './kanban-swimlane-grid'
import { SettledDropTarget } from './settled-drop-target'
import { useBoardScrollEdge } from './use-board-scroll-edge'
import { useFoldedValues } from './use-folded-values'
import { useKanbanSensors } from './use-kanban-sensors'
import { useSettledDrop } from './use-settled-drop'
import { useSideScroll } from './use-side-scroll'
import type { KanbanGrid } from './group-lanes'
import type { KanbanColumnData } from './group-records'
import type {
  KanbanCard,
  KanbanGroupBy,
  KanbanSwimlanes,
} from '@/domain/models/app/pages/components/component-types/data/kanban/schema'
import type { ReactElement, RefObject } from 'react'

interface KanbanBoardProps {
  readonly columns: readonly KanbanColumnData[]
  /**
   * The (lane, column) grid, present ONLY when the board declares `swimlanes`.
   *
   * Its absence is what selects the single-axis render below, so a board with
   * no second axis draws one row of columns, which
   * APP-PAGES-KANBAN-SWIMLANE-011 pins.
   */
  readonly grid: KanbanGrid | undefined
  readonly swimlanes: KanbanSwimlanes | undefined
  /**
   * `kanbanGroupBy`, read for three keys: `collapsed` — the column values that
   * start folded (declaring it is what makes every column of a single-axis board
   * foldable; a board that declares none keeps plain headings) — and
   * `columnSizing` / `columnWidths`, the columns' widths.
   */
  readonly groupBy: KanbanGroupBy | undefined
  readonly card: KanbanCard | undefined
  readonly emptyColumnMessage: string | undefined
  /**
   * Applies a settled drop. `overId` is dnd-kit's own drop target read after it
   * has caught up with the pointer — see {@link SettledDropTarget} for why the
   * one on the event cannot be trusted.
   */
  readonly onDragEnd: (event: DragEndEvent, overId: UniqueIdentifier | undefined) => void
}

/**
 * The single-axis board: a horizontal row of columns, each with its own header.
 *
 * A board with swimlanes leaves this one as it is, down to the class list:
 * `APP-PAGES-KANBAN-SWIMLANE-011` is there to catch a second axis that quietly
 * re-shapes the first.
 */
function KanbanColumnRow({
  columns,
  card,
  emptyColumnMessage,
  collapsedColumns,
  idPrefix,
  groupBy,
  boardRef,
}: {
  readonly columns: readonly KanbanColumnData[]
  readonly card: KanbanCard | undefined
  readonly emptyColumnMessage: string | undefined
  readonly collapsedColumns: readonly string[] | undefined
  readonly idPrefix: string
  readonly groupBy: KanbanGroupBy | undefined
  readonly boardRef: RefObject<HTMLDivElement | null>
}): ReactElement {
  const [folded, toggle] = useFoldedValues(collapsedColumns)
  const foldable = collapsedColumns !== undefined
  const edge = useBoardScrollEdge(boardRef)
  return (
    <div className="relative">
      <div
        ref={boardRef}
        onScroll={edge.onScroll}
        className={computeKanbanBoardClasses()}
      >
        {columns.map((column) => (
          <KanbanColumn
            key={column.value}
            column={column}
            emptyMessage={emptyColumnMessage}
            card={card}
            expanded={foldable ? !folded.has(column.value) : undefined}
            onToggle={foldable ? toggle : undefined}
            idPrefix={idPrefix}
            placement={kanbanColumnPlacement(groupBy, column.value, folded.has(column.value))}
          />
        ))}
      </div>
      <div
        aria-hidden="true"
        data-scroll-edge="end"
        hidden={!edge.clipped}
        className={computeKanbanScrollEdgeClasses()}
      />
    </div>
  )
}

/**
 * Renders the kanban board's `<DndContext>` shell and column list.
 *
 * `KanbanIsland` is a thin wrapper around state hooks; this component owns the
 * dnd-kit sensors and the choice between the board's two shapes.
 *
 * ONE `<DndContext>` either way, and that is deliberate: a drag must be able to
 * cross a lane boundary as freely as a column one, and a context per lane would
 * make the vertical axis undraggable while every horizontal move kept working.
 */
export function KanbanBoard({
  columns,
  grid,
  swimlanes,
  groupBy,
  card,
  emptyColumnMessage,
  onDragEnd,
}: KanbanBoardProps): ReactElement {
  const sensors = useKanbanSensors()
  const { boardRef, autoScroll, onDragStart } = useSideScroll()
  const settleDrop = grid !== undefined
  const { overIdRef, cancelDrop, handleDragEnd } = useSettledDrop(settleDrop, onDragEnd)
  // Scopes every disclosure's `aria-controls` target to THIS board: two boards
  // on one page that share a column or lane value must not share an id.
  const idPrefix = `kanban-${useId()}`

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={kanbanCollisionDetection}
      autoScroll={autoScroll}
      onDragStart={onDragStart}
      cancelDrop={cancelDrop}
      onDragEnd={handleDragEnd}
    >
      {settleDrop ? <SettledDropTarget overIdRef={overIdRef} /> : undefined}
      {/*
       * The `data-component="kanban"` marker lives on the SSR island wrapper
       * (island-data-components.tsx) — the single, always-present component
       * element. The mounted board must NOT duplicate it, or `[data-component=
       * "kanban"]` resolves to two nodes and any non-`.first()` board-level
       * assertion (e.g. toContainText) trips Playwright's strict mode.
       */}
      {grid ? (
        <KanbanSwimlaneGrid
          grid={grid}
          card={card}
          emptyColumnMessage={emptyColumnMessage}
          initiallyCollapsed={swimlanes?.collapsed}
          idPrefix={idPrefix}
          boardRef={boardRef}
        />
      ) : (
        <KanbanColumnRow
          columns={columns}
          card={card}
          emptyColumnMessage={emptyColumnMessage}
          collapsedColumns={groupBy?.collapsed}
          idPrefix={idPrefix}
          groupBy={groupBy}
          boardRef={boardRef}
        />
      )}
    </DndContext>
  )
}
