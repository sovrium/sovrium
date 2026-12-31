/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { flexRender } from '@tanstack/react-table'
import { Fragment, useContext, useId } from 'react'
import { isUnreadRow, ReadTrackingContext, useUnreadRow } from '../../account-sessions'
import { AddRow } from '../../add-row'
import { ChipsWrapContext } from '../../chip-wrap-context'
import { useInlineExpand } from '../../inline-expand/inline-expand-context'
import { InlineExpandToggle, InlineRecordBody } from '../../inline-expand/inline-expand-row'
import { performRowAction, type RowActionContext } from '../../row-action'
import { rowIdOf } from '../../row-identity'
import { useGridString } from '../grid-strings'
import { columnLabelResolver, resolveAddRow } from '../table-add-row-columns'
import type { TableContentProps } from '../table-content-types'
import type { DataTableInstance, DataTableRow } from '../table-features'
import type { ReactNode } from 'react'

/**
 * The grid read as a list of two-line items on a phone (`phoneLayout: rows`):
 * the first field column is each item's title, the next two its second line,
 * in the cells' own formatting. Row-number and action columns carry no field
 * and are left out, which is why the row stays one reading line instead of a
 * squeezed grid that scrolls sideways; a selectable grid's checkbox leads the
 * item, drawn above the opener so ticking it never opens the row. The row's
 * actions end the item as the grid draws them: as the row's buttons
 * (`rowActions.display: inline`, the default), each shown on the rows its
 * `visibleWhen` names, or as the row's one Actions button when they are
 * gathered in a menu (`rowActions.display: menu`). Either sits above the
 * opener, so pressing it never opens the row, and a destructive action asks
 * first, as on the grid.
 *
 * A grid that OPENS a row (`onRowClick`) lays a button over each item that
 * opens it — the same action a click on the grid's row runs, reachable by a tap
 * and by the keyboard, and named by the item's text. The button holds no
 * content of its own: a cell drawn as a link (a file, a URL) is never nested
 * inside it, which HTML forbids, and stays clickable above it. A grid with
 * nowhere to open keeps plain items.
 */
export function PhoneRows({
  table,
  ariaLabel,
  onRowClickAction,
  tableName,
}: {
  readonly table: DataTableInstance
  readonly ariaLabel?: string
} & RowActionContext) {
  const { fieldColumns, selectColumn, actionColumns } = itemColumns(table)
  const inRow = selectColumn !== undefined || actionColumns.length > 0
  const rowAction: RowActionContext | undefined =
    onRowClickAction === undefined ? undefined : { onRowClickAction, tableName }
  // Rows that open their record under themselves carry its toggle.
  const expands = useInlineExpand() !== undefined
  const tracksReading = useContext(ReadTrackingContext)
  return (
    <ul
      aria-label={ariaLabel}
      className="divide-border divide-y"
    >
      {table.getRowModel().rows.map((row) => (
        <Fragment key={row.id}>
          <li
            data-table-phone-row=""
            {...phoneRowMarks(tracksReading, row)}
            className={inRow ? SELECTABLE_ITEM : `${ITEM_CLASSES} relative`}
          >
            {selectColumn !== undefined && (
              <span className="relative z-10 flex shrink-0">
                {renderColumnCell(row.getVisibleCells(), selectColumn)}
              </span>
            )}
            <PhoneRowLines selectable={inRow}>
              <PhoneRowOpener
                row={row}
                rowAction={rowAction}
              >
                <PhoneRowContent
                  row={row}
                  fieldColumns={fieldColumns}
                />
              </PhoneRowOpener>
            </PhoneRowLines>
            <ItemActions
              row={row}
              columns={actionColumns}
            />
            {expands && (
              <span className="absolute top-2 right-2">
                <InlineExpandToggle row={row} />
              </span>
            )}
          </li>
          <PhoneRowRecord row={row} />
        </Fragment>
      ))}
    </ul>
  )
}

/** An item's own marks: its record's id and, on a table tracking reading, `data-unread`. */
const phoneRowMarks = (tracksReading: boolean, row: DataTableRow) => ({
  'data-row-id': rowIdOf(row),
  ...(isUnreadRow(tracksReading, row) && { 'data-unread': 'true' }),
})

type FieldColumn = ReturnType<DataTableInstance['getVisibleLeafColumns']>[number]

/**
 * The columns an item is drawn from: its first three field columns, the
 * selection column whose checkbox leads it, and the action columns whose
 * buttons or menu end it, also where a phone's grid hides them, since an item
 * draws no columns.
 */
function itemColumns(table: DataTableInstance) {
  const visibleColumns = table.getVisibleLeafColumns()
  return {
    fieldColumns: visibleColumns
      .filter((column) => column.columnDef.meta?.field !== undefined)
      .slice(0, 3),
    selectColumn: visibleColumns.find((column) => column.columnDef.meta?.selection === true),
    actionColumns: table
      .getAllLeafColumns()
      .filter((column) => column.columnDef.meta?.rowActions !== undefined),
  }
}

/**
 * The row's actions at the item's end — its buttons, or its one Actions menu —
 * above the opener so a press never opens the row.
 */
function ItemActions({
  row,
  columns,
}: {
  readonly row: DataTableRow
  readonly columns: readonly FieldColumn[]
}): ReactNode {
  if (columns.length === 0) return undefined
  const cells = row.getAllCells()
  return (
    <span className="relative z-10 flex shrink-0 flex-wrap items-center gap-1">
      {columns.map((column) => (
        <Fragment key={column.id}>{renderColumnCell(cells, column)}</Fragment>
      ))}
    </span>
  )
}

/** One item's two lines: the title column's value, then the next two cells. */
function PhoneRowContent({
  row,
  fieldColumns,
}: {
  readonly row: DataTableRow
  readonly fieldColumns: readonly FieldColumn[]
}) {
  const [titleColumn, ...detailColumns] = fieldColumns
  const cells = row.getVisibleCells()
  // A record its reader has not read: a heavier title, and an "Unread" a screen reader announces.
  const unreadLabel = useGridString('datatable.unread', 'Unread')
  const unread = useUnreadRow(row)
  // The title is drawn by its column's cell, as the details are: a file reads
  // as its link and an option as its label, never as the stored value. Each
  // carries its field's name, as the grid's cell does. An item grows with what
  // it holds, so its chips wrap, every one drawn.
  return (
    <ChipsWrapContext.Provider value>
      <span
        data-table-phone-row-title=""
        data-field={titleColumn?.columnDef.meta?.field}
        className={`text-foreground truncate ${unread ? 'font-semibold' : 'font-medium'}`}
      >
        {unread && <span className="sr-only">{unreadLabel}</span>}
        {titleColumn === undefined ? undefined : renderColumnCell(cells, titleColumn)}
      </span>
      <span className="text-muted-foreground flex min-w-0 flex-wrap gap-x-3 text-sm [&_*]:align-top">
        {detailColumns.map((column) => (
          <span
            key={column.id}
            data-field={column.columnDef.meta?.field}
            className="min-w-0 truncate"
          >
            {renderColumnCell(cells, column)}
          </span>
        ))}
      </span>
    </ChipsWrapContext.Provider>
  )
}

/** A column's cell of this row, in the cell's own formatting. */
function renderColumnCell(
  cells: ReturnType<DataTableRow['getVisibleCells']>,
  column: FieldColumn
): ReactNode {
  const cell = cells.find((candidate) => candidate.column.id === column.id)
  return cell === undefined ? undefined : flexRender(cell.column.columnDef.cell, cell.getContext())
}

const CONTENT_CLASSES = 'flex min-w-0 flex-col gap-0.5'
const ITEM_CLASSES = `${CONTENT_CLASSES} px-3 py-2`
/** An item led by its checkbox: the box, then the two lines beside it. */
const SELECTABLE_ITEM = 'relative flex items-center gap-3 px-3 py-2'

/**
 * Beside a checkbox, the item's two lines stack in a column of their own; the
 * column is not positioned, so the opener still covers the whole item.
 */
function PhoneRowLines({
  selectable,
  children,
}: {
  readonly selectable: boolean
  readonly children: ReactNode
}): ReactNode {
  return selectable ? <span className={`${CONTENT_CLASSES} flex-1`}>{children}</span> : children
}

/** A row's open record, as the next item of the list: under its row, before the next one. */
function PhoneRowRecord({ row }: { readonly row: DataTableRow }) {
  const expand = useInlineExpand()
  if (expand === undefined || !expand.isExpanded(rowIdOf(row))) return null
  return (
    <li data-table-phone-row-record="">
      <InlineRecordBody row={row} />
    </li>
  )
}

/**
 * The item's content, under the button that opens its row when the grid opens
 * rows. The button is the content's sibling, stretched over the item: a tap on
 * the text passes through to it (`pointer-events-none`), while a link or a
 * control a cell draws takes its own taps.
 */
function PhoneRowOpener({
  row,
  rowAction,
  children,
}: {
  readonly row: DataTableRow
  readonly rowAction: RowActionContext | undefined
  readonly children: ReactNode
}): ReactNode {
  const contentId = useId()
  if (rowAction === undefined) return children
  return (
    <>
      <button
        type="button"
        data-table-phone-row-open=""
        aria-labelledby={contentId}
        className="hover:bg-muted/50 focus-visible:ring-ring/50 absolute inset-0 w-full outline-none focus-visible:ring-[3px]"
        onClick={(event) => performRowAction(row, rowAction, event.currentTarget)}
      />
      <span
        id={contentId}
        className={`${CONTENT_CLASSES} pointer-events-none relative [&_a]:pointer-events-auto [&_button]:pointer-events-auto [&_input]:pointer-events-auto`}
      >
        {children}
      </span>
    </>
  )
}

/**
 * The grid's New row entry under the phone items: the same trailing add-row
 * the grid draws, over the field columns only, so `phoneLayout: rows` changes
 * how each row reads and never what the grid offers. Absent when the role
 * cannot create, exactly as on a wide screen.
 */
export function PhoneAddRow({ grid }: { readonly grid: TableContentProps }) {
  const fieldColumns = grid.table
    .getVisibleLeafColumns()
    .filter((column) => column.columnDef.meta?.field !== undefined)
  const config = resolveAddRow(
    grid,
    fieldColumns,
    columnLabelResolver(grid.columnConfig, grid.fieldMeta)
  )
  if (config === undefined) return null
  return (
    <div className="overflow-x-auto">
      <table
        data-slot="table"
        className="w-full"
      >
        <tbody data-slot="table-body">
          <AddRow config={config} />
        </tbody>
      </table>
    </div>
  )
}
