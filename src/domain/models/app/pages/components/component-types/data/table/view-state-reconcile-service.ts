/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import type { ViewState } from '@/domain/models/api/tables/view-state'

/**
 * A reader's kept arrangement of a grid, reconciled with the grid as it is
 * configured now and as she may read it.
 *
 * The kept state was stored against the grid as it was then. When the page is
 * drawn, everything in it the grid no longer offers her is dropped without an
 * error: a column the grid does not draw, or whose field she may not read; a
 * sort or a grouping on such a field; a page size the grid does not offer; a
 * row height on a grid whose author fixed one. What remains is where the grid
 * starts, and nothing of it ever names a field she may not read.
 */

/** The rows per page a grid draws when its author declared none. */
const DEFAULT_PAGE_SIZE = 25

/** The sizes every numbered grid offers beside its own. */
const OFFERED_SIZES: readonly number[] = [25, 50, 100]

/** What a kept arrangement is reconciled against: the grid as configured, and its reader. */
export interface GridArrangementFrame {
  /**
   * The fields the grid draws as columns for this reader, in the author's
   * order; `undefined` when the grid's columns are not known before it reads
   * (a system endpoint declaring none), when every name is kept.
   */
  readonly fields: readonly string[] | undefined
  /** The page sizes the grid offers ({@link gridPageSizeOffer}). */
  readonly pageSizes: readonly number[]
  /** The author fixed the grid's `rowHeight`: the reader is offered no other. */
  readonly rowHeightFixed: boolean
}

/**
 * The page sizes a numbered grid offers: its own (25 by default), 25, 50 and
 * 100, each once and in increasing order, none over the binding's `limit`.
 */
export const gridPageSizeOffer = (
  pageSize: number | undefined,
  limit: number | undefined
): readonly number[] =>
  [...new Set([pageSize ?? DEFAULT_PAGE_SIZE, ...OFFERED_SIZES])]
    .filter((size) => limit === undefined || size <= limit)
    .toSorted((a, b) => a - b)

/** The entries of `record` whose key `keeps` holds. */
const keptEntries = <V>(
  record: Readonly<Record<string, V>> | undefined,
  keeps: (field: string) => boolean
): Readonly<Record<string, V>> | undefined => {
  if (record === undefined) return undefined
  const entries = Object.entries(record).filter(([field]) => keeps(field))
  return entries.length === 0 ? undefined : Object.fromEntries(entries)
}

/** A list member, or `undefined` when nothing of it is kept. */
const nonEmpty = <T>(items: readonly T[] | undefined): readonly T[] | undefined =>
  items === undefined || items.length === 0 ? undefined : items

/** `state`, its members left out where `undefined`. */
const defined = (state: Readonly<Record<string, unknown>>): ViewState =>
  Object.fromEntries(Object.entries(state).filter(([, value]) => value !== undefined)) as ViewState

/** The kept arrangement, less everything the grid no longer offers its reader. */
export function reconcileViewState(state: ViewState, frame: GridArrangementFrame): ViewState {
  const drawn = frame.fields === undefined ? undefined : new Set(frame.fields)
  const keeps = (field: string): boolean => drawn === undefined || drawn.has(field)
  const { groupBy, pageSize, rowHeight } = state
  return defined({
    columnOrder: nonEmpty(state.columnOrder?.filter(keeps)),
    columnVisibility: keptEntries(state.columnVisibility, keeps),
    columnSizing: keptEntries(state.columnSizing, keeps),
    rowHeight: frame.rowHeightFixed ? undefined : rowHeight,
    groupBy: groupBy === null || (groupBy !== undefined && keeps(groupBy)) ? groupBy : undefined,
    sort: nonEmpty(state.sort?.filter((level) => keeps(level.field))),
    pageSize: pageSize !== undefined && frame.pageSizes.includes(pageSize) ? pageSize : undefined,
  })
}

/**
 * Whether the kept arrangement changes which rows the grid's first page holds,
 * or how it groups them: a sort, a grouping, or a page size other than the
 * author's. The server then draws no first page for the grid, whose island
 * mounts at once and reads it.
 */
export const reordersFirstPage = (state: ViewState, firstPageSize: number): boolean =>
  (state.sort?.length ?? 0) > 0 ||
  typeof state.groupBy === 'string' ||
  (state.pageSize !== undefined && state.pageSize !== firstPageSize)

/** The field a declared column reads, when it reads one. */
const fieldOf = (column: unknown): string | undefined => {
  const field = isRecord(column) ? column['field'] : undefined
  return typeof field === 'string' ? field : undefined
}

/**
 * The author's columns as the reader arranged them: hers first, in her order,
 * then the others in the author's; each shown or hidden as she left it. A
 * column she left shown that the author declared `visible: 'hidden'` is shown;
 * one she hid is `visible: 'hidden'`. A column the author left out of the grid
 * (`visible: false`) stays out.
 */
export function arrangedColumns(columns: readonly unknown[], state: ViewState): readonly unknown[] {
  const order = state.columnOrder ?? []
  const rank = (column: unknown): number => {
    const at = order.indexOf(fieldOf(column) ?? '')
    return at < 0 ? order.length : at
  }
  const ordered = columns
    .map((column, index) => ({ column, index }))
    .toSorted((a, b) => rank(a.column) - rank(b.column) || a.index - b.index)
    .map(({ column }) => column)
  return ordered.map((column) => {
    const field = fieldOf(column)
    const shown = field === undefined ? undefined : state.columnVisibility?.[field]
    if (shown === undefined || !isRecord(column) || column['visible'] === false) return column
    return { ...column, visible: shown ? true : 'hidden' }
  })
}
