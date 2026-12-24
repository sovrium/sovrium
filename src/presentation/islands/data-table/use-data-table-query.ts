/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'
import { useCallback, useMemo } from 'react'
import { resolveRefetchInterval } from '../hooks/use-realtime-subscription'
import { tableReads, usePlannedQuery, type PlannedReads } from '../runtime/planned-query'
import { readAhead, readAheadStaleTime } from '../runtime/read-ahead'
import { retryFaultsOnly } from '../runtime/read-failure'
import { hasPageData, readKeyOfAddress, seededQueryOptions } from '../runtime/seed-page-data'
import {
  buildFilterParam,
  buildDataSourceSortParam,
  recordsQueryOf,
  recordsReadAddress,
  runDataTableFetch,
  tablePageOf,
} from './data-table-fetch'
import { groupPathKey } from './group-order'
import {
  readModelPageAddress,
  readModelPageOf,
  readsReadModel,
  runReadModelFetch,
} from './read-model-table-fetch'
import type { DataTableFetchResult, GroupCount, ResolvedQuery } from './data-table-fetch'
import type { SummaryAggregations } from './summary-aggregate'
import type {
  DataTableSummaryItem,
  DataTableSystemSource,
} from '@/domain/models/app/pages/components/component-types/data/table/schema'
import type { DataFilter, DataSort } from '@/domain/models/app/pages/components/data-source'
import type { SortingState, PaginationState } from '@tanstack/react-table'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface UseDataTableQueryParams {
  readonly table: string
  /**
   * One of the table's declared views (`dataSource.view`, id or name). When
   * set, the page is read through `GET /api/tables/:t/views/:v/records`, which
   * applies the view's filters, sorts and fields on the server.
   */
  readonly view?: string
  /**
   * System read-endpoint binding.
   * When present, the grid fetches `system.endpoint` (merging `system.query`
   * static params + the table's own sort/search params) instead of the DB-table
   * records API, and normalizes the `{ [rowsKey]: [...] }` envelope to
   * `{ records, total }`. Mutually exclusive with the DB-table `table` binding.
   */
  readonly system?: DataTableSystemSource
  /**
   * Dynamic query params from an EXTERNAL filter bar (system source only),
   * merged on top of the static `system.query`. Drives the page-level
   * automation / status filters of the converted runs directory
   *.
   */
  readonly systemQuery?: Record<string, string>
  /** Grid id (component `id`); a NAMED runs grid opts into status localization. */
  readonly sourceId?: string
  /**
   * Cross-component shared-filter params,
   * merged into the DB-table records request as raw query params (e.g. a sibling
   * publisher's value forwarded as `?status=`). Inert for the system-source path
   * (those merge via `systemQuery`). The records endpoint strips unknown keys, so
   * they ride along harmlessly server-side while staying observable on the request.
   */
  readonly sharedFilterParams?: Record<string, string>
  /**
   * Continuation token for a cursor-paginated system endpoint
   *. Set only after the
   * operator asks for more, and only from a token the previous response
   * actually carried. Part of the query key, so each page is its own cache
   * entry; the pages already shown are remembered by `useSystemCursorPages`.
   * Inert for the DB-table path, which pages by number.
   */
  readonly cursor?: string
  /** A system grid declaring no `pagination`: its request names no `?page=`. */
  readonly unnumbered?: boolean
  readonly pagination: PaginationState
  readonly sorting: SortingState
  readonly globalFilter: string
  /**
   * Whole-view aggregate request for the summary footer (`?aggregate=` JSON),
   * built from the grid's declared `summary`. Absent when the grid declares no
   * summary, in which case no aggregate SQL runs at all — see
   * `../data-table/summary-aggregate.ts`.
   */
  readonly aggregateParam?: string
  /**
   * The grid's declared `summary`, carried for the SYSTEM-SOURCE path only.
   *
   * A read endpoint takes no `?aggregate=` parameter, so the block the DB-table
   * path reads out of the response does not exist there and the footer used to
   * render an em-dash under every label. The declaration therefore travels and
   * the rows are reduced on arrival — see `computeRowAggregations`. The DB-table
   * path ignores this: `aggregateParam` already carries the same declaration in
   * the form its server understands.
   */
  readonly summary?: readonly DataTableSummaryItem[]
  /**
   * Grouped field (`?groupBy=`) — or the comma-separated NESTED levels,
   * outermost first — so the response carries a whole-view record count per
   * group at every level. Rides the records request for the same reason
   * `aggregateParam` does: a group header's number describes the VIEW, and the
   * loaded page cannot witness it once a group spills past the page boundary.
   * Absent when the grid is not grouped, in which case no grouping runs at all.
   */
  readonly groupByParam?: string
  /**
   * Relationship labels the columns name (`?labels=field:relatedField,…`), so
   * a column showing a related record's name reads it from `_display` even when
   * the table declares no `displayField`. Absent when no column names one.
   */
  readonly labelsParam?: string
  /** The language translatable fields read in (`?lang=`): the console's default, a page's own. */
  readonly langParam?: string
  /** The fields the grid draws (`?fields=`), stamped by the server: every read asks them alone. */
  readonly fieldsParam?: string
  /**
   * The grid loads page by page (`pagination.style: loadMore`): each response
   * says whether a further page exists, as the `nextCursor` a cursor feed
   * carries, so the one "Load more" control serves both kinds of feed.
   */
  readonly loadMore?: boolean
  /**
   * The first row a load-more or infinite grid's next page starts at. An offset
   * rather than a page number, so a continuation that finds rows it already holds
   * (a record inserted before them) can step past exactly those rows.
   */
  readonly offset?: number
  /** Optional schema-driven default filter (server-side, applied via ?filter= JSON) */
  readonly dataSourceFilter?: readonly DataFilter[]
  /** Optional schema-driven default sort (server-side, used when user has no sort applied) */
  readonly dataSourceSort?: readonly DataSort[]
  /**
   * A `system` read's poll interval in milliseconds: the query re-reads the
   * endpoint on it. Absent, the grid reads once and follows its table instead.
   */
  readonly pollIntervalMs?: number
  /**
   * `false` holds the read: the grid is waiting on the view it opens on, and a
   * table-wide read now would be one it throws away. Defaults to reading.
   */
  readonly enabled?: boolean
  /** The other tables the grid's rows show values of (linked labels, lookups, rollups). */
  readonly reads?: readonly string[] | undefined
  /** The key of the first read the page data plan answers (`island-props.ts`). */
  readonly plannedRead?: string
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

/**
 * Build the TanStack query key. The system-source key is endpoint-shaped (with
 * the static + dynamic query) so two grids on the same endpoint with different
 * params never share a cache entry; the DB-table key carries its filter +
 * shared-filter params so a publisher change re-keys (and re-reads) the grid.
 */
function buildQueryKey(q: ResolvedQuery, sortParam: string | undefined): readonly unknown[] {
  return q.system
    ? [
        'system-rows',
        // The WHOLE binding, not its endpoint + query: `rowsKey`, `idKey` and
        // `totalKey` each change the normalised answer, and every island on a
        // page reads one shared cache, so two grids on one endpoint that pick a
        // different array out of it must not share an entry.
        q.system,
        q.sourceId,
        q.systemQuery,
        q.pagination,
        sortParam,
        q.globalFilter,
        // A continuation is a DIFFERENT page of the same feed, so it must not
        // resolve from the previous page's entry. Keying on it is also what
        // gives `keepPreviousData` something to keep while the next page loads.
        q.cursor,
        // The cached entry now carries a REDUCTION of the rows as well as the
        // rows, so two grids on one endpoint declaring different summaries are
        // asking different questions and must not share an answer.
        q.summary,
      ]
    : [
        'table-records',
        q.table,
        q.view,
        q.pagination,
        sortParam,
        q.globalFilter,
        q.filterParam,
        q.aggregateParam,
        q.groupByParam,
        q.labelsParam,
        q.langParam,
        // Named, so what reads a key for its question (`asksBy`) leaves the drawn fields out.
        q.fieldsParam === undefined ? undefined : { fields: q.fieldsParam },
        // A load-more grid's answer carries a `nextCursor` a numbered grid's
        // does not, and the page's islands share one cache.
        q.loadMore,
        q.offset,
        q.sharedFilterParams,
      ]
}

/**
 * Key the whole-view group answers by group PATH — the count that names each
 * group, and the declared aggregates over that group's rows.
 *
 * The path rather than the value, because a nested response carries a group per
 * level and a value alone stops identifying one: `["EMEA","Prospect"]` and
 * `["AMER","Prospect"]` are different sets, and keying both as `Prospect` would
 * silently let one overwrite the other's total.
 *
 * Normalised here rather than at the render site: the keyed shape belongs to the
 * response, and memoizing it once keeps the object references stable for the
 * props that carry them down to the group headers. Both maps are derived from
 * the same `groups` array in one place, so they cannot disagree about a group.
 */
function useGroupStats(groups: readonly GroupCount[] | undefined): {
  readonly groupCounts?: Readonly<Record<string, number>>
  readonly groupAggregations?: Readonly<Record<string, SummaryAggregations>>
} {
  return useMemo(() => {
    if (!groups) return {}
    const keyed = groups.map((g) => ({ ...g, key: groupPathKey(g.path ?? [g.name]) }))
    const withAggregations = keyed.flatMap((g) =>
      g.aggregations ? [[g.key, g.aggregations] as const] : []
    )
    return {
      groupCounts: Object.fromEntries(keyed.map((g) => [g.key, g.count])),
      ...(withAggregations.length > 0
        ? { groupAggregations: Object.fromEntries(withAggregations) }
        : {}),
    }
  }, [groups])
}

/**
 * Resolve the hook's parameters into the one request description every fetch
 * branch, and the query key, read from.
 *
 * The user's sort wins over the schema's default sort, which is the fallback
 * only when no header or overlay sort is applied.
 */
function resolveQuery(params: UseDataTableQueryParams): ResolvedQuery {
  const { sorting, dataSourceSort, cursor } = params
  const userSortParam =
    sorting.length > 0
      ? sorting.map((s) => `${s.id}:${s.desc ? 'desc' : 'asc'}`).join(',')
      : undefined
  return {
    table: params.table,
    ...(params.view !== undefined && { view: params.view }),
    system: params.system,
    systemQuery: params.systemQuery,
    sourceId: params.sourceId,
    sharedFilterParams: params.sharedFilterParams,
    ...(cursor !== undefined && { cursor }),
    ...(params.unnumbered === true && { unnumbered: true }),
    pagination: params.pagination,
    sortParam: userSortParam ?? buildDataSourceSortParam(dataSourceSort),
    globalFilter: params.globalFilter,
    filterParam: buildFilterParam(params.dataSourceFilter),
    aggregateParam: params.aggregateParam,
    summary: params.summary,
    groupByParam: params.groupByParam,
    labelsParam: params.labelsParam,
    langParam: params.langParam,
    fieldsParam: params.fieldsParam,
    loadMore: params.loadMore,
    ...(params.offset !== undefined && { offset: params.offset }),
  }
}

/**
 * What a grid's read depends on: its table's rows, by id; a system source what
 * its answer names. A view or a search term asks by fields its key does not name.
 */
const gridReads = (params: UseDataTableQueryParams, resolved: ResolvedQuery): PlannedReads =>
  resolved.system
    ? { reads: 'answer', class: 'rows' }
    : {
        reads: tableReads(params.table, params.reads),
        class: 'rows',
        rows: {
          table: params.table,
          opaque: Boolean(resolved.view ?? resolved.globalFilter),
          // No filter, search, view or shared filter, in the table's own order.
          plain:
            resolved.view === undefined &&
            !resolved.globalFilter &&
            resolved.filterParam === undefined &&
            resolved.sortParam === undefined &&
            Object.keys(resolved.sharedFilterParams ?? {}).length === 0,
        },
      }

/**
 * Whether this read is the grid's planned first page while the page carries a
 * data block: the block left it out (over its ceiling, or failed), so it goes
 * in the page's one batch with the others left out.
 */
const readsPlannedKey = (planned: string | undefined, address: string | undefined): boolean =>
  planned !== undefined &&
  address !== undefined &&
  readKeyOfAddress(address) === planned &&
  hasPageData()

/**
 * Read the page after the one shown, at the same filter, sort and size, once:
 * a numbered DB-table grid with a page left to turn to. Nothing past the last
 * page, nothing for a system source or a grid that loads page by page.
 */
function useReadNextPage(
  params: UseDataTableQueryParams,
  resolved: ResolvedQuery,
  total: number | undefined
): () => void {
  const client = useQueryClient()
  const { pageIndex, pageSize } = params.pagination
  const last = total === undefined || (pageIndex + 1) * pageSize >= total
  const key = JSON.stringify(buildQueryKey(resolved, resolved.sortParam))
  return useCallback(() => {
    if (last || resolved.system || resolved.loadMore === true) return
    const next = { ...resolved, pagination: { pageIndex: pageIndex + 1, pageSize } }
    readAhead(client, {
      queryKey: buildQueryKey(next, next.sortParam),
      queryFn: ({ headers, signal }) => runDataTableFetch(next, headers, false, signal),
      meta: gridReads(params, next),
    })
    // `key` names every input of `resolved`: the page shown and the question asked.
  }, [client, key, last])
}

export function useDataTableQuery(params: UseDataTableQueryParams) {
  const { pollIntervalMs } = params
  const resolved = resolveQuery(params)
  const { sortParam } = resolved
  const queryKey = buildQueryKey(resolved, sortParam)
  const refetchInterval = resolveRefetchInterval(pollIntervalMs)
  const address = recordsReadAddress(resolved)
  // A grid over a read model starts from the page too, under its own read's key.
  const readModelAddress =
    resolved.system && readsReadModel(resolved.system)
      ? readModelPageAddress(resolved, resolved.system)
      : undefined

  const result = usePlannedQuery({
    queryKey,
    meta: gridReads(params, resolved),
    enabled: params.enabled !== false,
    refetchInterval,
    // A page read ahead is fresh for its turn: turning to it sends no request.
    staleTime: readAheadStaleTime,
    // The page's data block answers the grid's first page when the plan did.
    ...seededQueryOptions(
      params.enabled === false ? undefined : (address ?? readModelAddress),
      readModelAddress === undefined
        ? (body: unknown) => tablePageOf(body, recordsQueryOf(resolved))
        : readModelPageOf(resolved, resolved.system!),
      readAheadStaleTime
    ),
    // Sorting, paging and searching all re-key this query, and a new key has no
    // cached entry — so without this the rows the operator was reading are
    // dropped the instant they click, and replaced by skeletons, before the
    // server has said anything at all. Keeping the previous page in place means
    // an interaction only ever ADDS the new answer; it never first takes away
    // the old one. It also makes a refusal survivable: the last good page is
    // still on screen when the failure lands, which is what lets the grid keep
    // showing data instead of an error in place of itself.
    placeholderData: keepPreviousData,
    retry: retryFaultsOnly,
    // The query's signal goes with its read: a question replaced before its answer (a second
    // sort) leaves this query without a reader, TanStack aborts it, and the server stops it.
    queryFn: ({ signal }): Promise<DataTableFetchResult> =>
      readModelAddress === undefined
        ? runDataTableFetch(
            resolved,
            undefined,
            readsPlannedKey(params.plannedRead, address),
            signal
          )
        : runReadModelFetch(resolved, resolved.system!, signal),
  })

  // A placeholder's total is the previous question's: nothing is read ahead on it.
  const total = result.isPlaceholderData ? undefined : result.data?.total
  const readNextPage = useReadNextPage(params, resolved, total)
  return { ...result, queryKey, readNextPage, ...useGroupStats(result.data?.groups) }
}
