/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { ROW_HEIGHT_CLASSES } from '../../../hooks/use-data-table-state'
import type { useInlineEditing } from '../../../hooks/use-inline-editing'
import type { DataTableColumnDef } from '../table-features'
import type { SetupContext } from './setup-params'
import type { EffectiveLayout } from './use-effective-layout'
import type { EffectiveQuery } from './use-effective-query'
import type { GridActions } from './use-grid-actions'
import type { GridInstance, GridRecords } from './use-grid-table'
import type { InlineSaveWiring } from './use-inline-save-wiring'
import type { RecordsQuery } from './use-records-query'
import type { RefreshWiring } from './use-refresh-wiring'
import type { SystemQueryParams } from './use-system-query-params'

export interface SetupResultInput {
  readonly ctx: SetupContext
  readonly layout: EffectiveLayout
  readonly effective: EffectiveQuery
  readonly records: RecordsQuery
  readonly refresh: RefreshWiring
  readonly gridRecords: GridRecords
  readonly allColumns: readonly DataTableColumnDef[]
  readonly grid: GridInstance
  readonly actions: GridActions
  readonly inlineEditing: ReturnType<typeof useInlineEditing>
  readonly inlineSave: InlineSaveWiring
  readonly system: SystemQueryParams
  /** A signed-in reader's Reset view, offered while her arrangement differs from the author's. */
  readonly kept: { readonly onResetView?: () => void }
}

/**
 * Flatten the setup sub-hooks into the single bag the island hands to its view.
 *
 * Kept out of `useDataTableIslandSetup` so that hook reads as what it is — an
 * ordered sequence of hook calls — rather than being buried under the shape of
 * its own return value.
 */
export function buildIslandSetupResult(input: SetupResultInput) {
  const { ctx, layout, records, refresh, gridRecords, grid } = input
  const { query } = records
  const { tableState } = layout

  return {
    ui: ctx.ui,
    table: grid.table,
    records: gridRecords.rows,
    allColumns: input.allColumns,
    totalRecords: gridRecords.totalRecords,
    /**
     * Cursor-feed state: whether the pager must yield to a continuation,
     * whether more rows follow, and the action that fetches them.
     */
    cursorFeed: gridRecords.cursorFeed,
    /**
     * Whole-view aggregates for the summary footer, computed server-side over
     * the filtered table. Undefined until the first records response lands (and
     * always, for a system source, which has no aggregate endpoint).
     */
    summaryAggregations: query.data?.aggregations,
    /** The endpoint's own sentence for the whole result, printed in the pager. */
    resultSummary: query.data?.resultSummary,
    /**
     * Whole-view record count per group value. Undefined until the first grouped
     * response lands (and always for a system source, which has no records API
     * to ask), in which case each header counts its loaded rows instead.
     */
    groupCounts: query.groupCounts,
    /**
     * Whole-view aggregations per group value — the declared `summary` answered
     * for each group. Present only when the grid both groups and summarises.
     */
    groupAggregations: query.groupAggregations,
    // PENDING, not merely fetching: a read that failed and is waiting to be
    // retried has no answer yet either, and the grid must not say "no rows"
    // (or "No results") about rows nobody has read.
    isLoading: query.isPending,
    // A read an interaction started, the previous rows still drawn meanwhile.
    reading: query.isPlaceholderData,
    /** Read the page after the one shown, once its pager is in view. */
    readNextPage: query.readNextPage,
    isError: query.isError,
    error: query.error,
    // The last read failure the operator has not yet acted on. Distinct from
    // `isError` deliberately: a refused sort is reverted, which returns the
    // query to its previous cached key and clears `isError` within a frame, so
    // a banner keyed on the live status would flash past unread.
    readError: refresh.sortRefusal.readError,
    /** The column whose refused sort the read error undid, if it undid one. */
    refusedSortColumn: refresh.sortRefusal.refusedSortColumn,
    /** Withdraw the notice without reading again — the reader changed the question. */
    clearReadError: refresh.sortRefusal.clearReadError,
    inlineEditing: input.inlineEditing,
    inlineAutoSave: input.inlineSave.inlineAutoSave,
    saveIndicator: input.inlineSave.saveIndicator,
    handleRefresh: refresh.handleRefresh,
    /** The notice's Retry: a refused sort asked again, else a re-read. */
    retryRead: refresh.retryRead,
    /** The instance answered busy: the rows stay, marked "Updating paused". */
    paused: refresh.paused,
    /** The grid's own query: where a record created in its new row shows while unanswered. */
    queryKey: refresh.queryKey,
    onBulkExecute: input.actions.onBulkExecute,
    connectionStatus: refresh.connectionStatus,
    globalFilter: tableState.globalFilter,
    /**
     * The term the grid is searched by — a search box's `q` on its channel —
     * which a no-match message echoes as `{query}`.
     */
    searchQuery: input.system.sharedFilterParams['q'] ?? tableState.globalFilter,
    /** A control on the page narrows this grid right now (a non-empty value on its channel). */
    narrowed: Object.values(input.system.sharedFilterParams).some((value) => value !== ''),
    rowSelection: tableState.rowSelection,
    // The reader's row height, else the author's.
    currentRowHeight: ctx.ui.rowHeight ?? tableState.currentRowHeight,
    cellClass: ROW_HEIGHT_CLASSES[ctx.ui.rowHeight ?? tableState.currentRowHeight],
    borderClass: ctx.params.bordered ? 'border border-border' : '',
    /** The grouping the grid draws: the bound view's, or the reader's. */
    effectiveGroupByConfig: records.effectiveGroupByConfig,
    onResetView: input.kept.onResetView,
  }
}
