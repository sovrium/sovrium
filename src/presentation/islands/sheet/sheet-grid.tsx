/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One sheet as an ARIA grid, its rows and columns virtualised: only the lines
 * in view are in the page, and always the frozen ones and the selected one,
 * so the grid keeps its one tab stop wherever the reader scrolled. Each line
 * is drawn at its size and hidden lines not at all (`sheet-grid-layout.ts`).
 * The column headers stay at the top and the row headers at the left, with
 * the frozen lines, while the cells scroll under them.
 */

import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual'
import {
  useCallback,
  useEffect,
  useRef,
  type CSSProperties,
  type KeyboardEvent,
  type ReactElement,
  type RefObject,
} from 'react'
import { columnLettersOf } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-address-service'
import { mergeWindowOf } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-drawn-window-service'
import { GUTTER_LANE } from './sheet-grid-edges'
import { SheetBodyRow, SheetGutterRow, SheetHeaderRow, type GridDraw } from './sheet-grid-rows'
import type { Sheet } from './sheet-edits'
import type { CellEditing } from './sheet-grid-cell'
import type { AxisView, GridLayout } from './sheet-grid-layout'
import type { SheetSelection } from './sheet-navigation'

const HEADER_HEIGHT = 32
const ROW_HEADER_WIDTH = 48

export interface SheetGridProps {
  readonly sheet: Sheet
  readonly writable: boolean
  readonly selection: SheetSelection
  readonly draw: Omit<GridDraw, 'rowGutter' | 'columnGutter' | 'merges'>
  readonly editing: CellEditing | undefined
  /** The sentence for an error value's code, in the page language. */
  readonly describeError: (code: string) => string | undefined
  /** Bumped when the selected cell or header should take the keyboard. */
  readonly focusTurn: number
  /** Reports how many rows a page of the grid shows, for PageUp and PageDown. */
  readonly onPageRows: (rows: number) => void
  /** A press on a cell: select it, or with Shift (or a drag) extend the range to it. */
  readonly onPress: (to: SheetSelection, extend: boolean) => void
  /** Open the selected cell's editor (a writer's double-click). */
  readonly onOpen: (() => void) | undefined
  readonly onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void
}

/** The range in view, plus the frozen lines and the selected index, so they stay in the page. */
const keeping =
  (index: number, frozen: number) =>
  (range: Range): number[] => {
    const kept = new Set([
      ...Array.from({ length: Math.min(frozen, range.count) }, (_line, at) => at),
      ...defaultRangeExtractor(range),
      ...(index >= 0 ? [index] : []),
    ])
    return [...kept].toSorted((a, b) => a - b)
  }

/** The element that holds the selection: a cell, a column header or a row header. */
const selectedElementOf = (grid: HTMLElement, { row, column }: SheetSelection) => {
  if (row === 0) return grid.querySelector<HTMLElement>(`[data-column-header="${column}"]`)
  if (column === 0) return grid.querySelector<HTMLElement>(`[data-row-header="${row}"]`)
  return grid.querySelector<HTMLElement>(`[data-address="${columnLettersOf(column)}${row}"]`)
}

/** The size of the line drawn at an index. */
const sizeAt = (view: AxisView) => (index: number) => view.sizeOf(view.lineAt(index))

const canvas = (width: number, height: number): CSSProperties => ({ width, height })

/** The two virtualisers over one scroll container, each sized from the layout and keeping what must stay. */
function useSheetVirtualizers(
  draw: SheetGridProps['draw'],
  selection: SheetSelection,
  gutters: { readonly row: number; readonly column: number }
) {
  const scroller = useRef<HTMLDivElement | null>(null)
  const getScrollElement = useCallback(() => scroller.current, [])
  const { rows: rowView, columns: columnView } = draw.layout
  const rows = useVirtualizer({
    count: rowView.count,
    getScrollElement,
    estimateSize: sizeAt(rowView),
    paddingStart: HEADER_HEIGHT + gutters.column,
    scrollPaddingStart: HEADER_HEIGHT + gutters.column,
    overscan: 6,
    rangeExtractor: keeping(rowView.indexOf(selection.row) ?? -1, rowView.frozen),
  })
  const columns = useVirtualizer({
    horizontal: true,
    count: columnView.count,
    getScrollElement,
    estimateSize: sizeAt(columnView),
    paddingStart: ROW_HEADER_WIDTH + gutters.row,
    scrollPaddingStart: ROW_HEADER_WIDTH + gutters.row,
    overscan: 2,
    rangeExtractor: keeping(columnView.indexOf(selection.column) ?? -1, columnView.frozen),
  })
  useEffect(() => {
    rows.measure()
    columns.measure()
  }, [draw.layout, rows, columns])
  return { scroller, rows, columns }
}

/** Reports the rows a page shows, and hands the keyboard to the selection, scrolled into view, at each turn. */
function useGridFocus({
  scroller,
  rows,
  columns,
  layout,
  selection,
  focusTurn,
  onPageRows,
}: {
  readonly scroller: RefObject<HTMLDivElement | null>
  readonly rows: { readonly scrollToIndex: (index: number) => void }
  readonly columns: { readonly scrollToIndex: (index: number) => void }
  readonly layout: GridLayout
  readonly selection: SheetSelection
  readonly focusTurn: number
  readonly onPageRows: (rows: number) => void
}): void {
  useEffect(() => {
    const grid = scroller.current
    if (grid === null) return
    onPageRows(Math.max(Math.floor((grid.clientHeight - HEADER_HEIGHT) / 32) - 1, 1))
  }, [onPageRows, scroller])

  useEffect(() => {
    const grid = scroller.current
    if (focusTurn === 0 || grid === null) return
    const row = layout.rows.indexOf(selection.row)
    const column = layout.columns.indexOf(selection.column)
    if (selection.row > 0 && row !== undefined) rows.scrollToIndex(row)
    if (selection.column > 0 && column !== undefined) columns.scrollToIndex(column)
    selectedElementOf(grid, selection)?.focus({ preventScroll: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the turn is what asks for the focus; the selection rides with it
  }, [focusTurn])
}

/** The merges meeting the rows and columns the virtualisers draw: each merge read once per drawing. */
const windowMergesOf = (
  layout: GridLayout,
  rows: readonly { readonly index: number }[],
  columns: readonly { readonly index: number }[]
) =>
  mergeWindowOf(
    layout.merges,
    rows.map((item) => layout.rows.lineAt(item.index)).toSorted((a, b) => a - b),
    columns.map((item) => layout.columns.lineAt(item.index)).toSorted((a, b) => a - b)
  )

export function SheetGrid(props: SheetGridProps): ReactElement {
  const { sheet, selection, focusTurn, onPageRows } = props
  const gutters = {
    row: props.draw.layout.rows.levels * GUTTER_LANE,
    column: props.draw.layout.columns.levels * GUTTER_LANE,
  }
  const { scroller, rows, columns } = useSheetVirtualizers(props.draw, selection, gutters)
  const { layout } = props.draw
  useGridFocus({ scroller, rows, columns, layout, selection, focusTurn, onPageRows })

  const viewColumns = columns.getVirtualItems()
  const width = columns.getTotalSize()
  const items = rows.getVirtualItems()
  const draw: GridDraw = {
    ...props.draw,
    rowGutter: gutters.row,
    columnGutter: gutters.column,
    merges: windowMergesOf(layout, items, viewColumns),
  }

  return (
    <div
      ref={scroller}
      role="grid"
      aria-label={sheet.name}
      aria-rowcount={sheet.rowCount + 1}
      aria-colcount={sheet.columnCount + 1}
      aria-readonly={props.writable ? undefined : true}
      aria-multiselectable="true"
      data-slot="spreadsheet-grid"
      className="bg-background relative h-96 overflow-auto rounded-lg border text-sm"
      onKeyDown={props.onKeyDown}
    >
      <div
        className="relative"
        style={canvas(width, rows.getTotalSize())}
      >
        <SheetGutterRow {...{ columns: viewColumns, width, draw }} />
        <SheetHeaderRow {...{ columns: viewColumns, width, draw }} />
        {items.map((item) => (
          <SheetBodyRow
            key={item.key}
            {...{ sheet, width, draw, describeError: props.describeError }}
            row={item}
            frozen={item.index < layout.rows.frozen}
            columns={viewColumns}
            editing={props.editing}
            onPress={props.onPress}
            onOpen={props.onOpen}
          />
        ))}
      </div>
    </div>
  )
}
