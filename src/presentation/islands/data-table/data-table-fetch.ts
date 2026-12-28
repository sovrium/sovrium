/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { fetchBatchedRead } from '@/presentation/islands/runtime/batched-read'
import {
  createRecordsClient,
  createViewRecordsClient,
} from '@/presentation/islands/runtime/rpc-client'
import { failedReadCause, readAppliedQuery } from '../hooks/use-system-source-fetch'
import { toApiConditions } from '../runtime/records-api'
import { withSharedFilter } from '../runtime/shared-filter-param'
import { runSystemFetch } from './system-table-fetch'
import type { FetchResult } from '../hooks/use-system-source-fetch'
import type { JoinedReads } from '../runtime/page-write-state'
import type { TableRecord } from '../runtime/types'
import type { SummaryAggregations } from './summary-aggregate'
import type {
  DataTableSummaryItem,
  DataTableSystemSource,
} from '@/domain/models/app/pages/components/component-types/data/table/schema'
import type { DataFilter } from '@/domain/models/app/pages/components/data-source'
import type { PaginationState } from '@tanstack/react-table'

/**
 * The data-table's record fetch: the records API clients, the filter and
 * sort parameters a grid sends, one page read from a table, a view or a
 * system endpoint, and the whole-view aggregates the summary footer draws.
 */

/**
 * One page of records, plus the WHOLE-VIEW aggregates the summary footer needs.
 *
 * The aggregate rides the records request rather than a second one so the
 * footer's number lands in the same response as the rows it describes. A system
 * source has no aggregate parameter to send, so its block is reduced from the
 * rows that came back instead — same shape, narrower claim.
 *
 * Exported because it reaches the INFERRED return type of `useRecordsQuery`
 * through this hook's own return, and a `.d.ts` cannot reference a name its
 * declaring module keeps to itself. Keep the `export` even though every value
 * that reads it lives in this file: without it the declaration emit of the
 * release build fails (TS4058), while `bun run typecheck` stays green.
 */
export interface DataTableFetchResult extends FetchResult {
  readonly aggregations?: SummaryAggregations
  readonly groups?: readonly GroupCount[]
}

/**
 * One group of the WHOLE VIEW: its value, how many records carry it, and the
 * declared aggregates over those records. `aggregations` is present only when
 * the request also carried `?aggregate=` — i.e. when the grid declares a summary.
 */
export interface GroupCount {
  readonly name: string
  /**
   * The group's values from the outermost level down to its own. Absent only
   * from a response predating the nested-grouping contract, in which case the
   * group's own `name` IS its path (a one-level grid).
   */
  readonly path?: readonly string[]
  readonly count: number
  readonly aggregations?: SummaryAggregations
}

// ---------------------------------------------------------------------------
// API client (singleton, created once per browser context)
// ---------------------------------------------------------------------------

const apiOrigin = typeof window !== 'undefined' ? window.location.origin : ''
const apiClient = createRecordsClient(apiOrigin)
const viewsClient = createViewRecordsClient(apiOrigin)

/**
 * The grid's filter as the records API's `?filter=` param: the shared
 * translation (`toApiConditions`, `gt` → `greaterThan`, a list under `eq` /
 * `neq` → `in` / `notIn`) wrapped in one `and` group.
 */
export function buildFilterParam(filters: readonly DataFilter[] | undefined): string | undefined {
  const conditions = toApiConditions(filters)
  return conditions.length === 0 ? undefined : JSON.stringify({ and: conditions })
}

/** The grid's declared sort as the records API's `field:direction,…` param. */
export { buildSortParam as buildDataSourceSortParam } from '../runtime/records-api'

// ---------------------------------------------------------------------------
// Fetch
// ---------------------------------------------------------------------------

/** Headers a read sends besides its own, as the RPC client takes them. */
type RequestHeaders = Readonly<Record<string, string>>

export interface FetchQuery {
  readonly table: string
  /** Read through this declared view rather than the table's own records route. */
  readonly view?: string
  readonly pagination: PaginationState
  readonly sortParam?: string
  readonly globalFilter: string
  readonly filterParam?: string
  /** Whole-view aggregate request for the summary footer (`?aggregate=` JSON). */
  readonly aggregateParam?: string
  /** Grouped field (`?groupBy=`) — asks for the whole-view per-group counts. */
  readonly groupByParam?: string
  /** Relationship labels the columns name (`?labels=`). */
  readonly labelsParam?: string
  readonly langParam?: string
  /** The fields the grid draws (`?fields=`). */
  readonly fieldsParam?: string
  /** Report whether a further page exists, as a `nextCursor` (load-more grids). */
  readonly loadMore?: boolean
  /** The first row of the page, for a load-more grid's continuation (`?offset=`). */
  readonly offset?: number
  /** Raw cross-component shared-filter params appended to the records URL. */
  readonly sharedFilterParams?: Record<string, string>
}

/** Build the records-API query string for one page fetch. */
function buildRecordsQuery(q: FetchQuery): Record<string, string> {
  // A published `filter` NARROWS the grid's own (author + reader) filter —
  // combined with `and`, as every other subscriber does — and never replaces
  // it. The other published params ride along as raw query params (e.g. a
  // sibling publisher's value forwarded as `?status=`); the records query
  // schema strips unknown keys, so they are inert server-side but observable
  // on the request. They come FIRST so none can displace a key the grid sets.
  const shared = withSharedFilter(q.filterParam, q.sharedFilterParams ?? {})
  return {
    ...shared.extraParams,
    ...(q.offset === undefined
      ? { page: String(q.pagination.pageIndex + 1) }
      : { offset: String(q.offset) }),
    ...(q.pagination.pageSize && { limit: String(q.pagination.pageSize) }),
    ...(q.sortParam && { sort: q.sortParam }),
    ...(q.globalFilter && { q: q.globalFilter }),
    ...(shared.filterParam && { filter: shared.filterParam }),
    // Whole-view aggregates for the summary footer, computed in SQL over the
    // same filtered table the page is drawn from — so the footer describes the
    // view and stays put when the reader turns a page.
    ...(q.aggregateParam && { aggregate: q.aggregateParam }),
    // Whole-view per-group counts for the group headers, over the same filtered
    // table — so a header's count describes the view, not the loaded page.
    ...(q.groupByParam && { groupBy: q.groupByParam }),
    ...readerParams(q),
  }
}

/**
 * Relationship labels (returned under `_display`), the language translatable
 * fields read in, and the fields the grid draws, each row with only its id and
 * the envelope keys those fields name (`envelope=lean`).
 */
const readerParams = (q: FetchQuery): Record<string, string> => ({
  ...(q.labelsParam && { labels: q.labelsParam }),
  ...(q.langParam && { lang: q.langParam }),
  ...(q.fieldsParam && { fields: q.fieldsParam, envelope: 'lean' }),
})

/**
 * The next page a load-more grid may ask for, or `undefined` once every row is
 * loaded. Spelled as the cursor a cursor feed carries, so the grid's one
 * continuation control reads both feeds the same way. A numbered grid gets none.
 */
function nextPageCursor(q: FetchQuery, pageLength: number, total: number): string | undefined {
  if (q.loadMore !== true || pageLength === 0) return undefined
  if (q.offset !== undefined) {
    return q.offset + pageLength < total ? String(q.offset + pageLength) : undefined
  }
  const { pageIndex, pageSize } = q.pagination
  return pageIndex * pageSize + pageLength < total ? String(pageIndex + 1) : undefined
}

/**
 * One page from the table's records route — or, for a view-bound grid, from
 * the view's records route, which takes the same query and answers the same
 * envelope.
 */
function requestRecordsPage(
  fetchQuery: FetchQuery,
  headers: RequestHeaders | undefined,
  signal?: AbortSignal
) {
  const query = buildRecordsQuery(fetchQuery)
  const options = { ...(headers && { headers }), ...(signal && { init: { signal } }) }
  return fetchQuery.view === undefined
    ? apiClient.api.tables[':tableId'].records.$get(
        { param: { tableId: fetchQuery.table }, query },
        options
      )
    : viewsClient.api.tables[':tableId'].views[':viewId'].records.$get(
        { param: { tableId: fetchQuery.table, viewId: fetchQuery.view }, query },
        options
      )
}

/** The address of a records page: its route, then its query. */
function recordsPageAddress(fetchQuery: FetchQuery): string {
  const path =
    fetchQuery.view === undefined
      ? `/api/tables/${fetchQuery.table}/records`
      : `/api/tables/${fetchQuery.table}/views/${fetchQuery.view}/records`
  const search = new URLSearchParams(buildRecordsQuery(fetchQuery)).toString()
  return search === '' ? path : `${path}?${search}`
}

/**
 * A records page's answer as the grid keeps it: each record's fields merged to
 * its top level (TanStack Table resolves columns by key), the total, the
 * continuation, the footer's and the groups' figures, and the route's own word
 * that it already applied `?q=`.
 */
export function tablePageOf(body: unknown, fetchQuery: FetchQuery): DataTableFetchResult {
  const json = body as {
    records?: readonly (TableRecord & { fields?: TableRecord })[]
    total?: number
    pagination?: { total?: number }
    aggregations?: SummaryAggregations
    groups?: readonly GroupCount[]
    appliedQuery?: string | null
    organizations?: Readonly<Record<string, string | null>>
  }
  const { organizations } = json
  // A write-only field has no value to show; its cell reads whether one is set.
  const rawRecords = json.records ?? []
  const flatRecords: readonly TableRecord[] = rawRecords.map((r) => {
    const { fields, ...rest } = r
    const flat = { ...rest, ...(fields ?? {}), ...((rest['_writeOnly'] as TableRecord) ?? {}) }
    // Told whose each record is, a row reads that name in place of the id: none once erased.
    return organizations
      ? { ...flat, organization: organizations[String(flat['organization'])] ?? '' }
      : flat
  })
  const total = json.total ?? json.pagination?.total ?? rawRecords.length
  const nextCursor = nextPageCursor(fetchQuery, rawRecords.length, total)
  return {
    records: flatRecords,
    total,
    ...(nextCursor !== undefined && { nextCursor }),
    ...(json.aggregations ? { aggregations: json.aggregations } : {}),
    ...(json.groups ? { groups: json.groups } : {}),
    // The records route's own declaration that it already applied `?q=`, read by
    // KEY PRESENCE (`readAppliedQuery`): it switches off TanStack's second,
    // page-local narrowing, which would discard a row matched on a field the
    // grid does not show as a column. The trash branch omits the key and keeps
    // filtering here, which is correct: it never searched.
    ...readAppliedQuery(json),
  }
}

async function fetchTableRecords(
  fetchQuery: FetchQuery,
  headers: RequestHeaders | undefined,
  viaBatch: boolean,
  signal?: AbortSignal
): Promise<DataTableFetchResult> {
  // A planned first page the page's data block left out goes in the page's one
  // batch, as does every read of a page reading all it shows again at once (a
  // reconnect); every other read is its own GET. Either gives up on `signal`.
  const res =
    viaBatch || (globalThis as JoinedReads)[Symbol.for('sovrium-join')]
      ? await fetchBatchedRead(recordsPageAddress(fetchQuery), signal)
      : await requestRecordsPage(fetchQuery, headers, signal)

  // The status travels on `cause` and chooses what the grid says; of the body
  // only a 5xx's request id is read (nothing else in it is for the reader).
  if (!res.ok) {
    throw new Error(`Failed to fetch records: ${res.status}`, { cause: await failedReadCause(res) })
  }
  return tablePageOf(await res.json(), fetchQuery)
}

export interface ResolvedQuery {
  readonly table: string
  readonly view?: string
  readonly system?: DataTableSystemSource
  readonly systemQuery?: Record<string, string>
  readonly sourceId?: string
  readonly sharedFilterParams?: Record<string, string>
  readonly cursor?: string
  readonly pagination: PaginationState
  readonly sortParam?: string
  readonly globalFilter: string
  readonly filterParam?: string
  readonly aggregateParam?: string
  readonly summary?: readonly DataTableSummaryItem[]
  readonly groupByParam?: string
  readonly labelsParam?: string
  readonly langParam?: string
  readonly fieldsParam?: string
  readonly loadMore?: boolean
  /** The first row of a load-more grid's next page (`?offset=`). */
  readonly offset?: number
  /** A system grid that numbers no pages, so it sends no `?page=` (see `SystemQueryInput`). */
  readonly unnumbered?: boolean
}

/** The records query of a grid's resolved question. */
export const recordsQueryOf = (q: ResolvedQuery): FetchQuery => ({
  table: q.table,
  view: q.view,
  pagination: q.pagination,
  sortParam: q.sortParam,
  globalFilter: q.globalFilter,
  filterParam: q.filterParam,
  aggregateParam: q.aggregateParam,
  groupByParam: q.groupByParam,
  labelsParam: q.labelsParam,
  langParam: q.langParam,
  fieldsParam: q.fieldsParam,
  loadMore: q.loadMore,
  ...(q.offset !== undefined && { offset: q.offset }),
  sharedFilterParams: q.sharedFilterParams,
})

/** The address a grid's question reads, or `undefined` for a system source. */
export const recordsReadAddress = (q: ResolvedQuery): string | undefined =>
  q.system ? undefined : recordsPageAddress(recordsQueryOf(q))

/**
 * Dispatch one fetch to the system endpoint OR the DB-table records API.
 *
 * Both branches answer with the aggregations block in the same shape — one from
 * SQL, one reduced in the browser — so the footer downstream reads one shape and
 * neither binding needs a special case of its own. `headers` go with a
 * DB-table read only: the one a page is read ahead with (`runtime/read-ahead.ts`).
 * `signal` gives a DB-table read up: its query lost its reader.
 */
export function runDataTableFetch(
  q: ResolvedQuery,
  headers?: RequestHeaders,
  viaBatch = false,
  signal?: AbortSignal
): Promise<DataTableFetchResult> {
  return q.system
    ? runSystemFetch(q, q.system, signal)
    : fetchTableRecords(recordsQueryOf(q), headers, viaBatch, signal)
}
