/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback } from 'react'
import {
  startingVisibility,
  type OpeningLayout,
  type SessionGrouping,
} from '../island/use-ui-state'
import type { DataTableInstance } from '../island/table-features'
import type { ViewState } from '@/domain/models/api/tables/view-state'
import type { DataTableColumn } from '@/domain/models/app/pages/components/component-types/data/table/schema'

/** The part of a listed view that shapes the grid rather than its rows. */
export interface ViewLayout {
  /** The columns the view shows, in its order. Absent: the columns the author started. */
  readonly fields?: readonly string[]
  /** The field the view groups its rows by. Absent: no grouping. */
  readonly groupBy?: { readonly field: string }
}

/** The grid state a view's layout is applied to. */
interface LayoutSetters {
  readonly setColumnVisibility: (visibility: Record<string, boolean>) => void
  readonly setColumnOrder: (order: string[]) => void
  readonly setGrouping: (grouping: SessionGrouping) => void
  /** The arrangement the reader keeps, which the grid started from. */
  readonly kept: ViewState | undefined
  readonly setOpening: (opening: OpeningLayout) => void
}

/** The columns a view names, as the grid's visibility and order; `undefined` for every column. */
function columnsOf(
  table: DataTableInstance,
  view: ViewLayout | undefined
): { readonly visibility: Record<string, boolean>; readonly order: string[] } | undefined {
  const columns = table.getAllLeafColumns()
  const fieldOf = (id: string): string | undefined =>
    columns.find((column) => column.id === id)?.columnDef.meta?.field
  const fields = view?.fields?.filter((field) => columns.some((c) => fieldOf(c.id) === field))
  if (fields === undefined || fields.length === 0) return undefined
  const named = new Set(fields)
  const visibility = Object.fromEntries(
    columns
      .filter((column) => fieldOf(column.id) !== undefined)
      .map((column) => [column.id, named.has(fieldOf(column.id) ?? '')])
  )
  const leading = columns
    .slice(
      0,
      Math.max(
        0,
        columns.findIndex((column) => fieldOf(column.id) !== undefined)
      )
    )
    .map((column) => column.id)
  const ordered = fields.flatMap((field) =>
    columns.filter((column) => fieldOf(column.id) === field).map((column) => column.id)
  )
  const rest = columns
    .map((column) => column.id)
    .filter((id) => !leading.includes(id) && !ordered.includes(id))
  return { visibility, order: [...leading, ...ordered, ...rest] }
}

/** Open the grid on the default view's layout, under the arrangement its reader keeps. */
function openOn(
  ui: LayoutSetters,
  columns: ReturnType<typeof columnsOf>,
  group: string | undefined
): void {
  const { kept } = ui
  if (columns !== undefined) {
    ui.setColumnVisibility({ ...columns.visibility, ...kept?.columnVisibility })
    if (kept?.columnOrder === undefined) ui.setColumnOrder(columns.order)
  }
  if (group !== undefined && kept?.groupBy === undefined) ui.setGrouping({ field: group })
  ui.setOpening({ ...(columns !== undefined && columns), ...(group !== undefined && { group }) })
}

/**
 * Apply a view's `fields` and `groupBy` to the grid, or clear them for the
 * table read through no view.
 *
 * A view's rows come from the server — its filters and sorts travel with the
 * read — but which columns it shows, in what order, and what it groups by are
 * the GRID's to draw. So picking a view hides every field column it does not
 * name, puts the ones it does in its order, and groups by its field. The
 * generated columns (the selection checkbox, the action cluster) bind no field
 * and keep their places: the checkbox leads, the actions trail.
 *
 * Opening on the table's default view (`opening`) is where the grid STARTS,
 * not a change by the reader: the view's layout becomes the baseline her kept
 * arrangement is measured against, and what she keeps wins over it — a column
 * she hid stays hidden, her order and grouping stay hers. A view with no
 * columns or grouping of its own leaves the grid as it opened.
 *
 * Picking a view that names no columns, or All, shows the columns as the author
 * started them (`columnConfig`): a column declared `visible: 'hidden'` stays
 * hidden, under what the reader keeps, so a column she keeps shown stays shown.
 */
export function useViewLayout(
  table: DataTableInstance,
  ui: LayoutSetters,
  columnConfig: readonly DataTableColumn[] | undefined
): (view: ViewLayout | undefined, opening?: boolean) => void {
  const { setColumnVisibility, setColumnOrder, setGrouping, kept, setOpening } = ui
  return useCallback(
    (view, opening) => {
      const columns = columnsOf(table, view)
      const group = view?.groupBy?.field
      if (opening === true) {
        openOn(
          { setColumnVisibility, setColumnOrder, setGrouping, kept, setOpening },
          columns,
          group
        )
        return
      }
      setColumnVisibility(
        columns?.visibility ?? { ...startingVisibility(columnConfig), ...kept?.columnVisibility }
      )
      setColumnOrder(columns?.order ?? [])
      setGrouping(group === undefined ? {} : { field: group })
    },
    [table, setColumnVisibility, setColumnOrder, setGrouping, kept, setOpening, columnConfig]
  )
}
