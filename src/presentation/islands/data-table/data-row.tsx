/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { flexRender } from '@tanstack/react-table'
import { useCallback } from 'react'
import {
  computeTableFillHandleClasses,
  computeTableRowClasses,
} from '@/presentation/design/table-default-classes'
import { AiRefinementMarker } from '../runtime/ai-refinement-marker'
import { useRowMarkers, useUnreadRow } from './account-sessions'
import { clickLandsOnInnerControl, stopClickPropagation } from './cell-click'
import { CellWriteNotes, UnreadMark, type CellMarks } from './cell-write-notes'
import { cellPresentation } from './column-presentation'
import {
  cellRefinementStatus,
  cellKeyDownHandler,
  cellRowId,
  cursorCellAttributes,
  dataCellAttributes,
} from './data-cell-attributes'
import {
  cellLocked,
  editorOpener,
  isEditingThisCell,
  singleGestureControl,
  InlineEditor,
} from './inline-cell-editing'
import { useGridString } from './island/grid-strings'
import { performRowAction, rowEnterHandler, useRowLinkPlacement, type RowLink } from './row-action'
import { resolveCellFill, useRowPaint } from './row-color'
import { RowLinkAnchor } from './row-link'
import { useCellRefusal, useRowWriteMarks } from './write-marks'
import type { CellMeta, DataRowContext } from './data-row-types'
import type { GridCursor } from './island/grid-cursor-model'
import type { DataTableCell, DataTableRow } from './island/table-features'
import type { CSSProperties, MouseEvent as ReactMouseEvent, ReactElement, ReactNode } from 'react'

export type {
  CellCommit,
  DataRowContext,
  DataTableRowClickAction,
  InlineAutoSave,
} from './data-row-types'

/**
 * THE single data-row renderer. Both the flat body and the grouped body render
 * rows through here.
 *
 * They used to have one renderer each, and the two drifted: the grouped copy
 * called `flexRender` directly instead of going through {@link renderCellContent}
 * (so grouping silently deleted inline editing), carried a `handleRowClick` that
 * only toggled selection (so grouping silently deleted `onRowClick`), and never
 * emitted `data-row-id`. Grouping is a RENDERING STRATEGY, not a feature switch —
 * keeping one renderer is what makes that true by construction rather than by
 * remembering to patch both.
 */

// ---------------------------------------------------------------------------
// Cell content
// ---------------------------------------------------------------------------

function renderCellContent({
  cell,
  meta,
  ctx,
}: {
  readonly cell: DataTableCell
  readonly meta: CellMeta
  readonly ctx: DataRowContext
}): { content: ReactNode; isEditable: boolean; onDoubleClick?: () => void } {
  const field = meta?.field
  const rowId = cell.row.original.id as string | number | undefined
  const { editingCell } = ctx

  // Single-gesture controls are checked FIRST: they own the cell outright, and
  // a double-click on one must not also open a text editor over the top of it.
  const singleGesture = singleGestureControl(cell, meta, ctx)
  if (singleGesture !== undefined) {
    return { content: singleGesture, isEditable: true }
  }

  if (isEditingThisCell(editingCell, field, rowId) && field && ctx.onEditSave && ctx.onEditCancel) {
    return {
      isEditable: true,
      content: (
        <InlineEditor
          value={editingCell!.value}
          field={field}
          rowId={rowId}
          record={cell.row.original as Record<string, unknown>}
          ctx={ctx}
        />
      ),
    }
  }

  const openEditor = editorOpener(cell, meta, ctx)
  return {
    content: flexRender(cell.column.columnDef.cell, cell.getContext()),
    isEditable: openEditor !== undefined,
    ...(openEditor && { onDoubleClick: openEditor }),
  }
}

/**
 * The fill handle: the square on the cursor's bottom-right corner.
 *
 * Its own gestures are stopped from reaching the cell beneath it. A mousedown
 * that bubbled would move the cursor; a double-click that bubbled would open
 * the editor over a fill the reader had just asked for.
 */
function FillHandle({
  rowId,
  columnId,
  onDragStart,
  onFillDown,
}: {
  readonly rowId: string
  readonly columnId: string
  readonly onDragStart: (source: GridCursor) => void
  readonly onFillDown: (source: GridCursor) => void
}): ReactElement {
  const handleMouseDown = useCallback(
    (event: ReactMouseEvent<HTMLSpanElement>): void => {
      if (event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      onDragStart({ rowId, columnId })
    },
    [onDragStart, rowId, columnId]
  )
  const handleDoubleClick = useCallback(
    (event: ReactMouseEvent<HTMLSpanElement>): void => {
      event.preventDefault()
      event.stopPropagation()
      onFillDown({ rowId, columnId })
    },
    [onFillDown, rowId, columnId]
  )
  return (
    <span
      data-fill-handle="true"
      aria-hidden="true"
      title={useGridString('datatable.fillHandle', 'Drag to fill')}
      onMouseDown={handleMouseDown}
      onDoubleClick={handleDoubleClick}
      onClick={stopClickPropagation}
      className={computeTableFillHandleClasses()}
    />
  )
}

/**
 * The handle for this cell, or nothing: only the cursor carries one, and only
 * when its column can be written — a read-only or computed column offers no
 * handle rather than a refusal after the drag.
 */
function fillHandleFor(
  cell: DataTableCell,
  ctx: DataRowContext,
  isCursor: boolean
): ReactElement | undefined {
  const { onFillDragStart, onFillDown, canFillFrom, cursorPlaced } = ctx
  if (!isCursor || cursorPlaced !== true) return undefined
  if (!onFillDragStart || !onFillDown || !canFillFrom?.(cell)) return undefined
  return (
    <FillHandle
      rowId={cellRowId(cell)}
      columnId={cell.column.id}
      onDragStart={onFillDragStart}
      onFillDown={onFillDown}
    />
  )
}

/** A cell's attributes with the fill its record carries for it laid over its style. */
function withCellFill(
  cell: DataTableCell,
  attributes: Record<string, unknown>
): Record<string, unknown> {
  const fill = resolveCellFill(cell.row.original, cell.column.columnDef.meta?.field)
  if (fill === undefined) return attributes
  return {
    ...attributes,
    style: { ...(attributes['style'] as CSSProperties | undefined), ...fill },
  }
}

interface DataCellProps {
  readonly cell: DataTableCell
  readonly ctx: DataRowContext
  readonly suppressRowClick: boolean
  readonly link?: RowLink
  readonly marks?: CellMarks
}

/**
 * How a row its reader has not read stands out, on a table tracking reading:
 * heavier text and `data-unread`, with `label` for its first cell. A read row,
 * or a row of a table that does not track reading, carries none of them.
 */
function unreadMarksOf(unread: boolean, label: string) {
  return unread
    ? { rowClass: ' font-semibold', rowAttrs: { 'data-unread': 'true' }, label }
    : { rowClass: '', rowAttrs: {}, label: undefined }
}

/**
 * One data `<td>`.
 *
 * Coexistence of inline editing and a row action is discriminated by TARGET,
 * never by timing: a click that lands in an EDITABLE cell belongs to the cell
 * (R1) and is stopped here, while every other cell keeps whole-row click (R2).
 * A timing discriminator (swallow the first click, wait for a possible second)
 * was rejected — it taxes every row click to serve the minority case and is
 * nondeterministic under test.
 *
 * The ACTION cluster is the same rule one column over (R6), and the worse half
 * of it: those cells are not a place a reader might type, they are buttons, and
 * a row navigation that swallowed them turned every Ban, Archive and Delete
 * into a silent drill-down with no confirm ever armed. A button is a more
 * specific target than the row that contains it, so it claims its own clicks
 * exactly as the editable cell and the selection checkbox already do.
 *
 * `data-col-id` carries the column's identity so the grid-level focus handler
 * can map a focused `<td>` back to a cursor without knowing anything about the
 * React tree it came from. `data-field` cannot serve: the generated columns
 * (selection checkbox, row number, action cluster) have no field, and the
 * cursor has to be able to sit on them.
 *
 * `aria-selected` on the CELL announces the cursor. The identically-named
 * attribute on `<tr>` means the row was ticked — a different axis, and both
 * can be true at once.
 *
 * `suppressRowClick` is true when this row answers a click at all — from a row
 * action OR from single-row selection — and a cell holding its own controls may
 * therefore pre-empt it. It used to be `hasRowAction` alone, while the row was
 * made clickable by `hasRowAction || selectionMode === 'single'`. The two
 * conditions disagreed on exactly one case: a single-selection grid with no
 * `onRowClick`, where a click inside an editable cell still toggled row
 * selection. That was survivable while every editor needed a double-click to
 * open — and stopped being survivable the moment a checkbox committed on one
 * click, because ticking it would also have selected its row.
 */
function DataCell({ cell, ctx, suppressRowClick, link, marks }: DataCellProps): ReactElement {
  const { meta } = cell.column.columnDef
  const presentation = cellPresentation(meta, cell.getValue())
  const { content, isEditable, onDoubleClick } = renderCellContent({ cell, meta, ctx })
  const refinement = cellRefinementStatus(cell, meta, ctx)

  const { attrs: cursorAttrs, isCursor } = cursorCellAttributes(
    cell,
    ctx,
    onDoubleClick !== undefined
  )
  const fillHandle = fillHandleFor(cell, ctx, isCursor)
  // An open text editor is laid OVER the cell, so the cell is its containing block.
  const rowId = cell.row.original.id as string | number | undefined
  const field = meta?.field
  const editing = isEditingThisCell(ctx.editingCell, field, rowId)
  // A value the server refused is said under the cell, which is marked invalid.
  const refused = useCellRefusal(ctx.tableName, rowId, field)
  const attributes = dataCellAttributes({
    ctx,
    meta,
    presentation,
    cursorAttrs,
    positioned: fillHandle !== undefined || editing,
    isCursor,
  })

  return (
    <td
      data-slot="table-cell"
      {...withCellFill(cell, attributes)}
      {...(cellLocked(cell, meta) && { 'aria-readonly': 'true' })}
      {...refused.attrs}
      {...(suppressRowClick &&
        (isEditable || meta?.actions === true) && { onClick: stopClickPropagation })}
      {...(onDoubleClick && {
        onDoubleClick,
        onKeyDown: cellKeyDownHandler(onDoubleClick),
      })}
    >
      <UnreadMark marks={marks} />
      {link === undefined ? content : <RowLinkAnchor link={link}>{content}</RowLinkAnchor>}
      <CellWriteNotes {...{ marks, refusal: refused.refusal }} />
      <AiRefinementMarker
        status={refinement}
        placement="tooltip"
      />
      {fillHandle}
    </td>
  )
}

// ---------------------------------------------------------------------------
// Row
// ---------------------------------------------------------------------------

/**
 * The row's background utilities.
 *
 * Striping, hover and selection have always been ONE channel here — three plain
 * background utilities on the same element, with no ordering guarantee between
 * them. That is survivable while the row has no other claim on its background,
 * and stops being survivable the moment an app author fills it.
 *
 * So a FILLED row keeps only the transition: its background is the author's
 * datum (A7 ruling 1 — record data may carry colour, chrome stays out of its
 * way), its chrome moves to the `box-shadow` channel in {@link buildRowStyle},
 * and `striped` is suppressed because two competing fills on one row are
 * unreadable.
 *
 * An UNFILLED row — including an empty-valued row inside a grid that declares
 * `rowColorField`, and every grid that declares none — returns the exact string
 * it has always returned. The scoping is per ROW, not per grid.
 */
function rowBackgroundClass(
  ctx: DataRowContext,
  rowIndex: number,
  selected: boolean,
  filled: boolean
): string {
  // ONE axis, with a stated precedence, where three utilities used to compete
  // on the same element with no ordering guarantee between them: the author's
  // own hue outranks everything, then selection (which the reader just
  // performed and needs to see), then striping (a passive reading aid).
  if (filled) return computeTableRowClasses({ state: 'filled' })
  if (selected) return computeTableRowClasses({ state: 'selected' })
  const striped = ctx.striped && rowIndex % 2 === 1
  return computeTableRowClasses({ state: striped ? 'striped' : 'default' })
}

export function DataRow({
  row,
  rowIndex,
  ctx,
}: {
  readonly row: DataTableRow
  readonly rowIndex: number
  readonly ctx: DataRowContext
}): ReactElement {
  const hasRowAction = ctx.onRowClickAction !== undefined
  const rowIsClickable = hasRowAction || ctx.selectionMode === 'single'
  const cells = row.getVisibleCells()
  const { link, linkCellId } = useRowLinkPlacement(row, cells, ctx)
  const activate = (target?: Element) => performRowAction(row, ctx, target)

  const selected = row.getIsSelected()
  const markers = useRowMarkers(row)
  const unread = unreadMarksOf(useUnreadRow(row), useGridString('datatable.unread', 'Unread'))
  const paint = useRowPaint(row.original, ctx.rowColorField, ctx.rowColorFieldColors, {
    selected,
    clickable: rowIsClickable,
  })
  const write = useRowWriteMarks(ctx.tableName, row.original.id, ctx)

  return (
    <tr
      data-slot="table-row"
      {...markers}
      className={`${rowBackgroundClass(ctx, rowIndex, selected, paint.filled)}${unread.rowClass}`}
      {...unread.rowAttrs}
      {...write.attrs}
      {...(selected && { 'aria-selected': 'true' as const })}
      {...(paint.style && { style: paint.style })}
      {...(paint.filled && { 'data-filled-ink': '' })}
      {...(rowIsClickable && {
        onClick: (e) => {
          if (!clickLandsOnInnerControl(e)) activate(e.currentTarget)
        },
      })}
      {...(paint.filled && {
        onMouseEnter: paint.onMouseEnter,
        onMouseLeave: paint.onMouseLeave,
      })}
      {...(hasRowAction &&
        linkCellId === undefined && { tabIndex: 0, onKeyDown: rowEnterHandler(activate) })}
    >
      {/* By column: `cell.id` holds the row INDEX, so a moved record remounted its cells. */}
      {cells.map((cell, index) => (
        <DataCell
          key={cell.column.id}
          cell={cell}
          ctx={ctx}
          suppressRowClick={rowIsClickable}
          {...(cell.column.id === linkCellId && { link })}
          {...(index === 0 && { marks: { unread: unread.label, saving: write.word } })}
        />
      ))}
    </tr>
  )
}
