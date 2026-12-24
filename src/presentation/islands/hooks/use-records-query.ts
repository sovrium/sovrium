/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { keepPreviousData, type UseQueryResult } from '@tanstack/react-query'
import { tableReads, usePlannedQuery, type PlannedReads } from '../runtime/planned-query'
import {
  toApiConditions,
  buildSortParam,
  RECORDS_PAGE_SIZE,
  fetchTableRecords,
  tablePageAddress,
  tablePageOf,
} from '../runtime/records-api'
import { seededQueryOptions } from '../runtime/seed-page-data'
import { fetchSystemEndpoint } from './use-system-source-fetch'
import { fetchWholeEnvelope, readsWholeEnvelope } from './whole-envelope-policy'
import type { SharedRecordsParams } from '../runtime/shared-filter-param'
import type { LazySharedRequest } from './use-lazy-shared-filter'
import type { LiveRefreshSource } from './use-realtime-subscription'
import type { SharedFilterBindingConfig } from './use-shared-filter'
import type { FetchResult } from './use-system-source-fetch'
import type { DataFilter, DataSort } from '@/domain/models/app/pages/components/data-source'
import type { SystemSource } from '@/domain/models/app/pages/components/system-source'

/**
 * Shared single-page records query for the list-family data components
 * (gallery / kanban / calendar / timeline / list).
 *
 * These components all render their rows up-front (a card grid, kanban columns,
 * calendar cells, a time axis, a `<ul>`) rather than paginating client-side, so
 * they share ONE fetch shape: request a large single page and normalize it to
 * `{ records, total }`. Each component used to inline a byte-identical copy of
 * the param-builders + DB-table fetch + the `useQuery` body, differing only in
 * its query-key prefix; this module is the single source of truth they now all
 * consume.
 *
 * Two bindings are supported (mutually exclusive):
 *  - `dataSource.table` → the DB-table records API (`/api/tables/:t/records`),
 *    flattening each record's `fields` onto the top level — or, with
 *    `dataSource.view`, the view's records route (`/api/tables/:t/views/:v/records`),
 *    which applies the view's filter, sort and fields on the server;
 *  - `dataSource.system` → a named system READ endpoint via the shared
 *    `fetchSystemEndpoint` (the CAP-1 runtime root) — read-only, no writes.
 *
 * Each component keeps its OWN row→view mapping local (card / event / column /
 * item builders); this hook only owns the fetch + envelope normalization.
 */

// Re-exported so consumers can type the query result without reaching into the
// system-source fetch module (the canonical home of `FetchResult`).
export type { FetchResult }

/** Translate domain filters to the records-API `{ and: [...] }` JSON param. */
export function buildFilterParam(filters: readonly DataFilter[] | undefined): string | undefined {
  const conditions = toApiConditions(filters)
  return conditions.length === 0 ? undefined : JSON.stringify({ and: conditions })
}

// ---------------------------------------------------------------------------
// Data source shape + page size
// ---------------------------------------------------------------------------

/**
 * The data-source shape shared by the list-family components: a DB-table OR a
 * system read-endpoint binding, with optional schema-driven filter / sort.
 * `view` reads the table through one of its declared views; the view then owns
 * the filter and the sort, so a binding carries `view` OR its own conditions.
 */
export interface RecordsDataSource extends SharedFilterBindingConfig, LiveRefreshSource {
  /** DB-table binding — ABSENT for a system-source binding. */
  readonly table?: string
  /**
   * System read-endpoint binding (CAP-1). When present, rows come from
   * `system.endpoint` (+ `system.query`) via the shared system-source fetch
   * instead of the DB-table records API. Mutually exclusive with `table`.
   */
  readonly system?: SystemSource
  readonly view?: string
  /** The language translatable fields read in, stamped by the server (`?lang=`). */
  readonly lang?: string
  /** The fields it draws, stamped by the server: every read asks them alone (`?fields=`). */
  readonly readFields?: string
  /** The other tables its records show values of, stamped by the server (`page-data-reads.ts`). */
  readonly reads?: readonly string[]
  readonly filter?: readonly DataFilter[]
  readonly sort?: readonly DataSort[]
  /**
   * How many records ONE page holds, for the views that page. Absent means the
   * whole set in one request, which is what a view rendering every row up-front
   * wants.
   *
   * This is the binding's declared `limit`, and it used to reach nothing: the
   * fetch hard-coded the large page size below, so a list asking for two rows
   * received a hundred and any "load more" control had nothing left to load.
   *
   * It is read by {@link useRecordsPagesQuery}, which is the documented
   * contract: "`dataSource.limit` sets how many records the first page holds,
   * and each press of Load More appends another page of that size", and by a
   * single-page view that opts into a bounded fetch: the gallery draws no more
   * cards than its `limit`, the first ones in its sort order. The other
   * single-page views — calendar, kanban, timeline — draw every row they
   * receive and offer no way to ask for more, so honouring a `limit` there
   * would truncate the view with nothing to reveal the rest.
   */
  readonly limit?: number
}

/**
 * The page size a binding actually asks for, bounded by what the server accepts.
 *
 * The records route REFUSES a `?limit=` above its ceiling with a 400 rather than
 * clamping — deliberately, so an API caller walking pages with `offset += limit`
 * is never silently served a narrower page than the arithmetic it is doing (see
 * `routes/tables/validation/pagination-validation.ts`). That reasoning is about
 * a caller doing its own paging. This hook IS the pager, and it walks with the
 * size it asked for, so the bound belongs here, where the request is built: a
 * binding naming more records per page than the server will serve then gets
 * smaller pages, instead of a view that renders its error state. `AppSchema`
 * accepts any positive integer for `limit`, so the value genuinely can exceed
 * the ceiling.
 */
export const resolvePageSize = (dataSource: RecordsDataSource | undefined): number =>
  dataSource?.limit !== undefined && dataSource.limit > 0
    ? Math.min(Math.floor(dataSource.limit), RECORDS_PAGE_SIZE)
    : RECORDS_PAGE_SIZE

// ---------------------------------------------------------------------------
// One page, whichever binding it comes from
// ---------------------------------------------------------------------------

/** A binding reduced to the values one page request depends on. */
export interface PageRequest {
  readonly system: SystemSource | undefined
  readonly table: string | undefined
  readonly view: string | undefined
  readonly sortParam: string | undefined
  readonly filterParam: string | undefined
  /** Params a shared-filter publisher contributes beside the filter. */
  readonly extraParams: Readonly<Record<string, string>>
  readonly pageSize: number
  /**
   * TanStack's signal for the read in progress, aborted when the view no longer
   * wants its answer (a new filter, a write read again): every page it sends
   * is cancelled with it. Never part of the cache key.
   */
  readonly signal?: AbortSignal | undefined
}

/**
 * Reduce a binding to one page request. `pageSize` is passed in rather than read
 * off the binding, because the two hooks below answer that question differently
 * and the difference is the whole contract: only the paging hook spends the
 * declared `limit` (see the field's own note above).
 */
export const buildPageRequest = (
  dataSource: RecordsDataSource | undefined,
  pageSize: number,
  shared: SharedRecordsParams
): PageRequest => ({
  system: dataSource?.system,
  table: dataSource?.table,
  view: dataSource?.view,
  sortParam: buildSortParam(dataSource?.sort),
  filterParam: shared.filterParam,
  extraParams: {
    ...shared.extraParams,
    ...(dataSource?.lang ? { lang: dataSource.lang } : {}),
    // The fields the element draws, each row with only the envelope keys they name.
    ...(dataSource?.readFields ? { fields: dataSource.readFields, envelope: 'lean' } : {}),
  },
  pageSize,
})

/**
 * The request of a view bound to no shared-filter channel: its own filter and
 * nothing else. A view bound to one passes the request its channel builds
 * (`useLazySharedFilter`) — that hook lives apart so the views that never
 * bind (a record drawer, a picker, a single record) do not load it.
 */
export const unboundRequest = (dataSource: RecordsDataSource | undefined): LazySharedRequest => ({
  filterParam: buildFilterParam(dataSource?.filter),
  extraParams: {},
  ready: true,
})

/** A binding is present, so the query has somewhere to fetch from. */
export const isBound = (request: PageRequest): boolean =>
  Boolean(request.system) || Boolean(request.table)

/**
 * The cache key for a binding.
 *
 * A system source is keyed by its endpoint AND its static query, so two
 * components on one endpoint asking different questions never share an answer.
 * `pageSize` is in both shapes because it changes what comes back — two lists
 * on one table asking for different page sizes must not share the smaller one.
 */
export const buildPageQueryKey = (prefix: string, request: PageRequest): readonly unknown[] =>
  request.system
    ? [
        `${prefix}-system`,
        // The whole binding: `rowsKey` / `idKey` / `totalKey` shape the
        // normalised answer, and the page's islands share one cache.
        request.system,
        request.sortParam,
        request.pageSize,
      ]
    : [
        prefix,
        request.table,
        request.view,
        request.filterParam,
        request.sortParam,
        request.pageSize,
        request.extraParams,
      ]

/** Fetch page `pageIndex` from whichever binding the request names, until its `signal` aborts. */
export const fetchRecordsPage = (request: PageRequest, pageIndex: number): Promise<FetchResult> => {
  const { system, table, sortParam, pageSize } = request
  if (system && readsWholeEnvelope({ ...request, system }, pageIndex)) {
    return fetchWholeEnvelope(system)
  }
  // System source: fetch the read endpoint and normalize its rows envelope.
  if (system) {
    return fetchSystemEndpoint(
      { system, pagination: { pageIndex, pageSize }, sortParam },
      request.signal
    )
  }
  if (!table) return Promise.resolve({ records: [], total: 0 })
  // The request whole, its `signal` with it: spelling each field out again costs every island.
  return fetchTableRecords({ ...request, table, pageIndex })
}

/**
 * What a list-family view reads: its table's records, which a write patches by
 * id, and the tables those records show values of; a system source reads what
 * its answer names.
 */
export const recordsReads = (dataSource: RecordsDataSource | undefined): PlannedReads =>
  dataSource?.table === undefined || dataSource.system !== undefined
    ? { reads: 'answer', class: 'rows' }
    : {
        reads: tableReads(dataSource.table, dataSource.reads),
        class: 'rows',
        rows: { table: dataSource.table, opaque: dataSource.view !== undefined },
      }

// ---------------------------------------------------------------------------
// Records query hook
// ---------------------------------------------------------------------------

/**
 * Fetch one page of records for a list-family component.
 *
 * `keyPrefix` namespaces the TanStack query key per component (e.g. `'gallery'`,
 * `'kanban'`) so two components on the same endpoint never share a cache entry.
 * With a `dataSource.system` binding the rows come from the named read endpoint;
 * otherwise from the DB-table records API. The query is disabled until a binding
 * is present.
 */
/**
 * The request a list-family view sends: one page big enough to hold the whole
 * set — these callers render every row they receive and offer no control that
 * could fetch a second page — unless the view is `bounded` by its declared
 * `limit`.
 */
const recordsRequest = (
  dataSource: RecordsDataSource | undefined,
  shared: LazySharedRequest,
  bounded: boolean
): PageRequest =>
  buildPageRequest(dataSource, bounded ? resolvePageSize(dataSource) : RECORDS_PAGE_SIZE, shared)

/** The cache key of {@link useRecordsQuery}: where a record created from the view shows at once. */
export const recordsQueryKey = (
  keyPrefix: string,
  dataSource: RecordsDataSource | undefined,
  shared: LazySharedRequest = unboundRequest(dataSource),
  bounded = false
): readonly unknown[] =>
  buildPageQueryKey(`${keyPrefix}-records`, recordsRequest(dataSource, shared, bounded))

/**
 * A view's own reader of its request, in place of the first page (a timeline's
 * bounded window, a calendar's period). Its request carries the read's
 * `signal`, aborted when the answer is no longer wanted: a new filter moves
 * the view to another question, a write reads it again.
 */
export type PageReader = (request: PageRequest) => Promise<FetchResult>

/**
 * The query function of a records read: the view's own reader, else the first
 * page, its request carrying TanStack's `signal`, so a read the view no longer
 * wants is cancelled rather than finished into a stale answer.
 */
export const recordsQueryFn =
  (request: PageRequest, read: PageReader | undefined) =>
  ({ signal }: { readonly signal?: AbortSignal }): Promise<FetchResult> =>
    (read ?? ((first: PageRequest) => fetchRecordsPage(first, 0)))({ ...request, signal })

export function useRecordsQuery(
  keyPrefix: string,
  dataSource: RecordsDataSource | undefined,
  shared: LazySharedRequest = unboundRequest(dataSource),
  bounded: boolean | PageReader = false
): UseQueryResult<FetchResult> {
  const request = recordsRequest(dataSource, shared, bounded === true)
  const read = typeof bounded === 'function' ? bounded : undefined

  return usePlannedQuery({
    queryKey: buildPageQueryKey(`${keyPrefix}-records`, request),
    meta: recordsReads(dataSource),
    // Held until a bound channel has been read, so the first request is the
    // filtered one rather than everything followed by a re-fetch.
    enabled: isBound(request) && shared.ready,
    queryFn: recordsQueryFn(request, read),
    // The page's data block answers the first page when the plan read it.
    ...(read ? {} : seededQueryOptions(firstPageAddress(request, shared.ready), tablePageOf)),
    // A changed key (a filter, a sort) keeps the rows on screen until the new
    // answer lands, rather than dropping the view back to its skeleton.
    placeholderData: keepPreviousData,
  })
}

/** The address of a table binding's first page, once it knows its question. */
export const firstPageAddress = (request: PageRequest, ready: boolean): string | undefined =>
  ready && request.system === undefined && request.table !== undefined
    ? tablePageAddress({ ...request, table: request.table, pageIndex: 0 })
    : undefined
