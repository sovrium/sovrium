/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The grid's rows, drawn from the sheet's layout: the gutter row of column
 * groups and the header row of column letters, which stay at the top, and a
 * body row of its gutter, its row header (both at the left) and the cells in
 * view. Hidden lines are not drawn; frozen lines stay in place; a merge is
 * one cell spanning its lines, the cells it covers not drawn.
 */

import {
  columnLettersOf,
  isInside,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-address-service'
import { valueTextOf, type Sheet } from './sheet-edits'
import { GridCell, type CellEditing, type CellError } from './sheet-grid-cell'
import { GroupLines, GroupToggles, ShowButton, type EdgeHandlers } from './sheet-grid-edges'
import { spannedSize, type GridLayout } from './sheet-grid-layout'
import { ColumnHeader, RowHeader, type HeaderHandlers } from './sheet-grid-parts'
import type { SheetSelection } from './sheet-navigation'
import type { SheetRectangle } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-address-service'
import type { MergeWindow } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-drawn-window-service'
import type { CSSProperties, ReactElement } from 'react'

/** A line in view: its index among the lines drawn, its key, and where it sits. */
export interface ViewLine {
  readonly index: number
  readonly key: string | number | bigint
  readonly start: number
  readonly size: number
}

/** The handlers of the header at `at`. */
export type HeadersOf = (at: SheetSelection) => HeaderHandlers

/** What every row draws from: the layout, the selection, the marks, the edges. */
export interface GridDraw {
  readonly layout: GridLayout
  readonly active: SheetSelection
  readonly range: SheetRectangle | undefined
  readonly extended: boolean
  readonly marks: ReadonlySet<string>
  /** The width of the row gutter and the height of the column gutter. */
  readonly rowGutter: number
  readonly columnGutter: number
  readonly edges: EdgeHandlers
  readonly headersOf: HeadersOf
  /** The merges meeting the window drawn, indexed once per drawing. */
  readonly merges: MergeWindow
}

const sized = (width: number, height?: number): CSSProperties =>
  height === undefined ? { width } : { width, height }
const placedAt = (left: number, width: number, height: number): CSSProperties => ({
  left,
  width,
  height,
})
const stuckAt = (width: number, top: number): CSSProperties => ({ width, top })
const headerBoxOf = (column: ViewLine, frozen: number) => ({
  left: column.start,
  width: column.size,
  frozen: column.index < frozen,
})

/** Whether a header is selected: the active one, or one of the run selected from a header. */
const headerSelected = (draw: GridDraw, axis: 'rows' | 'columns', line: number): boolean => {
  const { active, range, extended } = draw
  const onAxis = axis === 'rows' ? active.column === 0 : active.row === 0
  if (!onAxis) return false
  if (extended && range !== undefined) {
    return axis === 'rows'
      ? line >= range.top && line <= range.bottom
      : line >= range.left && line <= range.right
  }
  return axis === 'rows' ? active.row === line : active.column === line
}

export function SheetGutterRow({
  columns,
  width,
  draw,
}: {
  readonly columns: readonly ViewLine[]
  readonly width: number
  readonly draw: GridDraw
}): ReactElement | null {
  if (draw.columnGutter === 0) return null
  const view = draw.layout.columns
  return (
    <div
      aria-hidden="false"
      className="bg-muted sticky top-0 z-20"
      style={sized(width, draw.columnGutter)}
    >
      {columns.map((column) => {
        const line = view.lineAt(column.index)
        return (
          <div
            key={column.key}
            className="absolute top-0"
            style={placedAt(column.start, column.size, draw.columnGutter)}
          >
            <GroupLines {...{ axis: 'columns', view, line }} />
            <GroupToggles {...{ axis: 'columns', view, line, handlers: draw.edges }} />
          </div>
        )
      })}
    </div>
  )
}

export function SheetHeaderRow({
  columns,
  width,
  draw,
}: {
  readonly columns: readonly ViewLine[]
  readonly width: number
  readonly draw: GridDraw
}): ReactElement {
  const view = draw.layout.columns
  return (
    <div
      role="row"
      aria-rowindex={1}
      className="sticky z-20 flex h-8"
      style={stuckAt(width, draw.columnGutter)}
    >
      <div
        aria-hidden="true"
        className="bg-muted sticky left-0 z-30 h-8 shrink-0 border-r border-b"
        style={sized(draw.rowGutter + 48)}
      />
      {columns.map((column) => {
        const line = view.lineAt(column.index)
        return (
          <ColumnHeader
            key={column.key}
            letters={columnLettersOf(line)}
            index={line}
            selected={headerSelected(draw, 'columns', line)}
            box={headerBoxOf(column, view.frozen)}
            handlers={draw.headersOf({ row: 0, column: line })}
          >
            <ShowButton {...{ axis: 'columns', view, line, handlers: draw.edges }} />
          </ColumnHeader>
        )
      })}
    </div>
  )
}

export interface SheetBodyRowProps {
  readonly sheet: Sheet
  readonly row: ViewLine
  readonly frozen: boolean
  readonly width: number
  readonly columns: readonly ViewLine[]
  readonly draw: GridDraw
  readonly editing: CellEditing | undefined
  /** The sentence for an error value's code, in the page language. */
  readonly describeError: (code: string) => string | undefined
  readonly onPress: (to: SheetSelection, extend: boolean) => void
  readonly onOpen: (() => void) | undefined
}

const errorOf = (
  code: string | undefined,
  describe: (code: string) => string | undefined
): CellError | undefined => (code === undefined ? undefined : { code, description: describe(code) })

const rowStyle = (props: SheetBodyRowProps): CSSProperties =>
  props.frozen
    ? {
        position: 'sticky',
        top: props.row.start,
        width: props.width,
        height: props.row.size,
        zIndex: 15,
      }
    : { position: 'absolute', top: props.row.start, width: props.width, height: props.row.size }

/** One cell of a body row, or nothing for a cell a merge covers. */
/** A covered cell: nothing, or, frozen below its merge's first row, the merge's width in the row's flow. */
function CoveredCell({
  layout,
  holding,
  line,
  columnLine,
  frozen,
}: {
  readonly layout: GridLayout
  readonly holding: SheetRectangle
  readonly line: number
  readonly columnLine: number
  readonly frozen: boolean
}): ReactElement | null {
  const keeps = frozen && line !== holding.top && columnLine === holding.left
  return keeps ? (
    <div
      aria-hidden="true"
      className="shrink-0"
      style={sized(spannedSize(layout.columns, holding.left, holding.right))}
    />
  ) : null
}

/** Where a cell is drawn: its column's box, or its merge's when it anchors one. */
const cellBoxOf = (
  layout: GridLayout,
  at: { readonly column: ViewLine; readonly row: ViewLine },
  anchored: SheetRectangle | undefined
) => {
  const frozen = at.column.index < layout.columns.frozen
  if (anchored === undefined) {
    return { left: at.column.start, width: at.column.size, height: at.row.size, frozen }
  }
  return {
    ...{ left: at.column.start, frozen },
    width: spannedSize(layout.columns, anchored.left, anchored.right),
    height: spannedSize(layout.rows, anchored.top, anchored.bottom),
    span: { rows: anchored.bottom - anchored.top + 1, columns: anchored.right - anchored.left + 1 },
  }
}

/** The merge holding a drawn cell, and the same merge again when the cell is its top-left one. */
const mergeAt = (draw: GridDraw, line: number, column: number) => {
  const holding = draw.merges.holding(line, column)
  const anchors = holding !== undefined && holding.top === line && holding.left === column
  return { holding, anchored: anchors ? holding : undefined }
}

function BodyCell({
  props,
  line,
  column,
}: {
  readonly props: SheetBodyRowProps
  readonly line: number
  readonly column: ViewLine
}): ReactElement | null {
  const { sheet, draw } = props
  const { layout } = draw
  const columnLine = layout.columns.lineAt(column.index)
  const { holding, anchored } = mergeAt(draw, line, columnLine)
  if (holding !== undefined && anchored === undefined) {
    const frozen = column.index < layout.columns.frozen
    return <CoveredCell {...{ layout, holding, line, columnLine, frozen }} />
  }
  const address = `${columnLettersOf(columnLine)}${line}`
  const place = { row: line, column: columnLine }
  const active = draw.active.row === line && draw.active.column === columnLine
  const cell = Object.hasOwn(sheet.cells, address) ? sheet.cells[address] : undefined
  return (
    <GridCell
      {...{ address, active }}
      box={cellBoxOf(layout, { column, row: props.row }, anchored)}
      column={columnLine}
      text={valueTextOf(cell)}
      numeric={typeof cell?.v === 'number'}
      error={errorOf(cell?.e, props.describeError)}
      selected={
        draw.range === undefined ? active : isInside({ row: line, column: columnLine }, draw.range)
      }
      match={draw.marks.has(address)}
      editing={active ? props.editing : undefined}
      onPress={(event) => props.onPress(place, event.shiftKey)}
      onEnter={(event) => {
        if ((event.buttons & 1) === 1) props.onPress(place, true)
      }}
      onOpen={active ? props.onOpen : undefined}
    />
  )
}

export function SheetBodyRow(props: SheetBodyRowProps): ReactElement {
  const { row, columns, draw } = props
  const view = draw.layout.rows
  const line = view.lineAt(row.index)
  return (
    <div
      role="row"
      aria-rowindex={line + 1}
      className="left-0 flex"
      style={rowStyle(props)}
    >
      {draw.rowGutter > 0 && (
        <div
          className="bg-muted sticky left-0 z-10 shrink-0"
          style={sized(draw.rowGutter, row.size)}
        >
          <GroupLines {...{ axis: 'rows', view, line }} />
          <GroupToggles {...{ axis: 'rows', view, line, handlers: draw.edges }} />
        </div>
      )}
      <RowHeader
        row={line}
        left={draw.rowGutter}
        height={row.size}
        selected={headerSelected(draw, 'rows', line)}
        handlers={draw.headersOf({ row: line, column: 0 })}
      >
        <ShowButton {...{ axis: 'rows', view, line, handlers: draw.edges }} />
      </RowHeader>
      {columns.map((column) => (
        <BodyCell
          key={column.key}
          {...{ props, line, column }}
        />
      ))}
    </div>
  )
}
