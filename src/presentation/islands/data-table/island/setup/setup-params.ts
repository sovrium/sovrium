/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { FieldMetaMap } from '../../../hooks/use-inline-editing'
import type { RowActionsDisplay } from '../../row-actions/row-action-types'
import type { KeptGridArrangement } from '../island-props'
import type { useDataTableUiState } from '../use-ui-state'
import type { AutoSaveConfig } from '@/domain/models/app/pages/components/auto-save'
import type {
  DataTableColumn,
  DataTablePagination,
  DataTableSelection,
  DataTableSummaryItem,
  DataTableSystemSource,
  RowHeight,
} from '@/domain/models/app/pages/components/component-types/data/table/schema'
import type { DataFilter, DataSort } from '@/domain/models/app/pages/components/data-source'
import type { ViewGroupBy } from '@/domain/models/app/tables/views/group-by'
import type { QueryClient } from '@tanstack/react-query'

export interface IslandSetupParams {
  /**
   * The grid reads through one of its table's views (`dataSource.view`): the
   * records come from the view's route, and it subscribes to no live refresh —
   * see `SetupContext.isViewBound`.
   */
  readonly isViewBound?: boolean
  /** The grid draws a view switcher: its table declares views (`viewSwitcher`). */
  readonly hasViewSwitcher?: boolean
  /**
   * The default view the server found the reader may open (`null`: none), so
   * the first read needs no views list; `undefined` when it could not tell.
   */
  readonly listedDefaultView?: string | null
  /** The key of the first read the page data plan answers (`island-props.ts`). */
  readonly plannedRead?: string
  readonly dataSource: {
    /** Bound DB table name — ABSENT for a system-source binding. */
    readonly table?: string
    readonly view?: string
    /** The language its translatable fields read in, stamped by the server. */
    readonly lang?: string
    /** The fields it draws, stamped by the server (`?fields=`). */
    readonly readFields?: string
    /** The other tables its rows show values of, stamped by the server (`page-data-reads.ts`). */
    readonly reads?: readonly string[]
    readonly filter?: readonly DataFilter[]
    readonly sort?: readonly DataSort[]
    /** How many rows the grid shows in all: its page size and pager total stay under it. */
    readonly limit?: number
    /**
     * Cross-component shared-filter binding ([internal ref],
     * DB-table case). `bindTo` references a sibling publisher; when `sharedFilter`
     * is also present, the publisher's value is merged into the records request as
     * the named param(s). Inert without both.
     */
    readonly bindTo?: string
    readonly sharedFilter?: { readonly params?: readonly string[] }
    /**
     * System read-endpoint binding.
     * When present the grid is read-only: rows come from the endpoint, and
     * DB-table-only features (following the table, inline edit, crud-success refresh) are
     * skipped. The system source carries its own
     * `bindTo` + `sharedFilter` (the dynamic counterpart to the static `query`).
     */
    readonly system?: DataTableSystemSource
  }
  readonly columnConfig?: readonly DataTableColumn[]
  readonly paginationConfig?: DataTablePagination
  readonly selectionConfig?: DataTableSelection
  /**
   * The grid publishes the row a reader selects (`publishes`). With no
   * `selection` declared, a row click then selects one row — no checkbox
   * column — and clicking it again clears it.
   */
  readonly publishesSelection: boolean
  readonly initialRowHeight: RowHeight
  readonly searchSourceId: string | undefined
  readonly tableFields: readonly string[] | undefined
  /** The bound table tracks reading: its rows' read state is drawn, never a column. */
  readonly tracksReading?: boolean
  readonly fieldMeta: FieldMetaMap | undefined
  /** The bound view's grouping — a grid groups only through a view. */
  readonly groupByConfig: ViewGroupBy | undefined
  /**
   * Declared footer summary. Drives the whole-view `?aggregate=` request that
   * rides the records fetch — the footer used to reduce over the CURRENT PAGE's
   * records, so every aggregate reported the page rather than the view.
   */
  readonly summaryConfig: readonly DataTableSummaryItem[] | undefined
  /**
   * Whether the grid draws a leading row-number column. Inert until now:
   * declared on the schema, copied by the props builder, copied again into the
   * island's prop type, and then never read.
   */
  readonly showRowNumbers: boolean | undefined
  /** Rows open their record under themselves: each carries a leading toggle. */
  readonly inlineExpand?: boolean
  readonly bordered: boolean
  readonly autoSaveConfig: AutoSaveConfig | undefined
  /**
   * Interpreter-provided commit / dismiss labels, resolved server-side against
   * the app language. Reach the action column's inline select-editor and its
   * confirm gate (an `editSelect.saveLabel` still wins for the commit button).
   */
  readonly saveLabel: string
  readonly cancelLabel: string
  /** How the action column draws its actions: inline buttons, or a `…` menu per row. */
  readonly rowActionsDisplay: RowActionsDisplay
  /** The page-language strings the server resolved (`rateLimit.*` among them). */
  readonly uiStrings?: Readonly<Record<string, string>> | undefined
  /** A signed-in reader's kept arrangement and its key; absent for a visitor. */
  readonly viewState?: KeptGridArrangement | undefined
}

/**
 * What every setup sub-hook needs before it can do anything: the island's own
 * parameters, the shared UI state, the query client, and the two values that
 * decide whether this grid is backed by a DB table at all.
 *
 * Passing one context rather than a widening parameter list is what keeps each
 * sub-hook inside the four-parameter limit, and keeps `isSystemSource` computed
 * once instead of re-derived at every site that branches on it.
 */
export interface SetupContext {
  readonly params: IslandSetupParams
  readonly ui: ReturnType<typeof useDataTableUiState>
  readonly queryClient: QueryClient
  /**
   * A system-source grid reads from an endpoint, not a DB table, so it is
   * read-only: following the table, crud-refresh and inline editing are all skipped for it.
   */
  readonly isSystemSource: boolean
  /**
   * The grid reads through a view: it pages, sorts and filters through the
   * view's records route, and writes — for a reader the table lets write — go
   * to the table's records.
   */
  readonly isViewBound: boolean
  /** The bound DB table, or the empty string for a system source. */
  readonly tableKey: string
}
