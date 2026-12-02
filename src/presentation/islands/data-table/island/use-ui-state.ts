/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useState } from 'react'
import { keptGrouping } from './kept-arrangement'
import type { ViewState } from '@/domain/models/api/tables/view-state'
import type { DataTableColumn } from '@/domain/models/app/pages/components/component-types/data/table/schema'
import type { GridRowHeight } from '@/presentation/design/table-body-default-classes'

/**
 * The reader's own grouping for the visit: `undefined` keeps the configured one
 * (`groupBy` of the bound view), `{}` is "no grouping", `{ field }` groups by
 * that field.
 */
export type SessionGrouping = { readonly field?: string } | undefined

/**
 * The view the reader switched to for the visit: `undefined` keeps the
 * configured one (`dataSource.view`), `{}` reads the table through no view,
 * `{ id }` through that view.
 */
export type SessionView = { readonly id?: string } | undefined

/**
 * The layout of the default view the grid opened on, when it opened on one: the
 * columns it shows and their order, and the field it groups by. It is part of
 * the author's arrangement, so the reader's kept arrangement is measured
 * against it rather than against the grid's columns alone.
 */
export interface OpeningLayout {
  readonly visibility?: Readonly<Record<string, boolean>>
  readonly order?: readonly string[]
  readonly group?: string
}

/**
 * The visibility a grid opens with: every field column declared
 * `visible: 'hidden'` starts unchecked, exactly as if the reader had unchecked
 * it under View › Hide fields, so checking it there draws it. A column declared
 * `visible: false` is not here: it was never made a column at all.
 */
export const startingVisibility = (
  columns: readonly DataTableColumn[] | undefined
): Record<string, boolean> =>
  Object.fromEntries(
    (columns ?? [])
      .filter((column) => 'field' in column && column.visible === 'hidden')
      .map((column) => ['field' in column ? column.field : '', false])
  )

/**
 * Local UI state for the data-table island: column visibility and order, which
 * groups the reader has collapsed or opened, and the grouping and row height the
 * reader picked from the bottom bar. A signed-in reader starts from the
 * arrangement she keeps (`kept`, stamped by the server); the grid stores it again
 * as she changes it (`use-kept-view-state.ts`). A visitor's lasts for the visit.
 *
 * Kept separate from `useDataTableState` (which is concerned with TanStack
 * Table's controlled state — sorting/pagination/density) so the orchestrator's
 * hook count and complexity stay below the size limits.
 */
export function useDataTableUiState(
  columns: readonly DataTableColumn[] | undefined,
  kept: ViewState | undefined
) {
  const [columnVisibility, setColumnVisibility] = useState<Record<string, boolean>>(() => ({
    ...startingVisibility(columns),
    ...kept?.columnVisibility,
  }))
  const [columnOrder, setColumnOrder] = useState<string[]>(() => [...(kept?.columnOrder ?? [])])
  // Groups whose open/closed state the reader has flipped, keyed by group path.
  // Stored as a readonly array — toggling rewrites the array verbatim.
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlyArray<string>>([])
  const [grouping, setGrouping] = useState<SessionGrouping>(() => keptGrouping(kept))
  const [rowHeight, setRowHeight] = useState<GridRowHeight | undefined>(kept?.rowHeight)
  const [view, setView] = useState<SessionView>(undefined)
  const [opening, setOpening] = useState<OpeningLayout | undefined>(undefined)

  /** Collapse / expand a single group by its key. */
  const toggleGroupCollapsed = useCallback((groupValue: string) => {
    setCollapsedGroups((prev) =>
      prev.includes(groupValue) ? prev.filter((v) => v !== groupValue) : [...prev, groupValue]
    )
  }, [])

  return {
    columnVisibility,
    setColumnVisibility,
    columnOrder,
    setColumnOrder,
    collapsedGroups,
    toggleGroupCollapsed,
    grouping,
    setGrouping,
    rowHeight,
    setRowHeight,
    view,
    setView,
    kept,
    opening,
    setOpening,
  }
}
