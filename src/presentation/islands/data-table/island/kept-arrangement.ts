/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { SessionGrouping } from './use-ui-state'
import type { ViewState } from '@/domain/models/api/tables/view-state'
import type { GridRowHeight } from '@/presentation/design/table-body-default-classes'
import type { SortingState } from '@tanstack/react-table'

/**
 * A signed-in reader's arrangement of the grid, as the shape it is kept in:
 * only what differs from the author's arrangement, so a grid left as its
 * author drew it keeps `{}`. Read from the grid's own state; the filter and the
 * search term are never part of it.
 */

/** What the arrangement is read from: the grid's state now, and the author's. */
export interface ArrangementInput {
  /** The grid's field columns: no other column (selection, row number, actions) is kept. */
  readonly fields: ReadonlySet<string>
  readonly visibility: Readonly<Record<string, boolean>>
  readonly authorVisibility: Readonly<Record<string, boolean>>
  readonly order: readonly string[]
  /** The author's column order, when the default view the grid opened on names one. */
  readonly authorOrder?: readonly string[]
  readonly sizing: Readonly<Record<string, number>>
  readonly rowHeight: GridRowHeight | undefined
  readonly grouping: SessionGrouping
  /** The field the author's view groups by, when it groups. */
  readonly configuredGroup: string | undefined
  readonly sorting: SortingState
  readonly pageSize: number
  readonly authorPageSize: number
}

/** The narrowest and widest width kept, in pixels. */
const MIN_WIDTH = 40
const MAX_WIDTH = 2000

/** The most columns an order names, and sort levels kept. */
const MAX_COLUMNS = 200
const MAX_SORTS = 10

/** The grouping the reader picked, as kept: `null` for none over a view that groups. */
function groupByOf(input: ArrangementInput): string | null | undefined {
  if (input.grouping === undefined) return undefined
  const { field } = input.grouping
  if (field === undefined) return input.configuredGroup === undefined ? undefined : null
  return field === input.configuredGroup ? undefined : field
}

/** Each field column whose shown state differs from the author's. */
function visibilityOf(input: ArrangementInput): Readonly<Record<string, boolean>> | undefined {
  const changed = [...input.fields].flatMap((field) => {
    const shown = input.visibility[field] ?? true
    return shown === (input.authorVisibility[field] ?? true) ? [] : [[field, shown] as const]
  })
  return changed.length === 0 ? undefined : Object.fromEntries(changed)
}

/** Each field column the reader resized, as a whole number of pixels within the kept bounds. */
function sizingOf(input: ArrangementInput): Readonly<Record<string, number>> | undefined {
  const sized = Object.entries(input.sizing)
    .filter(([field, width]) => input.fields.has(field) && Number.isFinite(width))
    .map(([field, width]) => [field, Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(width)))])
  return sized.length === 0 ? undefined : Object.fromEntries(sized)
}

/** The reader's arrangement now, as kept: only what differs from the author's. */
export function arrangementOf(input: ArrangementInput): ViewState {
  const order = input.order.filter((field) => input.fields.has(field)).slice(0, MAX_COLUMNS)
  const authorOrder = (input.authorOrder ?? []).filter((field) => input.fields.has(field))
  const reordered =
    order.length > 0 &&
    (order.length !== authorOrder.length || order.some((field, at) => field !== authorOrder[at]))
  const sort = input.sorting
    .filter((level) => input.fields.has(level.id))
    .slice(0, MAX_SORTS)
    .map((level) => ({ field: level.id, direction: level.desc ? 'desc' : 'asc' }) as const)
  const members = {
    columnOrder: reordered ? order : undefined,
    columnVisibility: visibilityOf(input),
    columnSizing: sizingOf(input),
    rowHeight: input.rowHeight,
    groupBy: groupByOf(input),
    sort: sort.length === 0 ? undefined : sort,
    pageSize: input.pageSize === input.authorPageSize ? undefined : input.pageSize,
  }
  return Object.fromEntries(
    Object.entries(members).filter(([, value]) => value !== undefined)
  ) as ViewState
}

/** The grouping a kept arrangement starts the grid with. */
export const keptGrouping = (state: ViewState | undefined): SessionGrouping =>
  state?.groupBy === undefined ? undefined : state.groupBy === null ? {} : { field: state.groupBy }

/** The header sort a kept arrangement starts the grid with. */
export const keptSorting = (state: ViewState | undefined): SortingState =>
  (state?.sort ?? []).map((level) => ({ id: level.field, desc: level.direction === 'desc' }))
