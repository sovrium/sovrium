/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The list's paged read: one page at a time, kept and appended. In the list
 * island's own folder, since the list is its one reader, so the islands that
 * share `hooks/use-records-query.ts` do not carry it.
 */

import { useCallback } from 'react'
import {
  buildPageQueryKey,
  buildPageRequest,
  fetchRecordsPage,
  isBound,
  recordsReads,
  resolvePageSize,
  unboundRequest,
  firstPageAddress,
  type FetchResult,
  type RecordsDataSource,
} from '../hooks/use-records-query'
import { usePlannedInfiniteQuery } from '../runtime/planned-query'
import { tablePageOf } from '../runtime/records-api'
import { seededQueryOptions } from '../runtime/seed-page-data'
import type { LazySharedRequest } from '../hooks/use-lazy-shared-filter'
import type { TableRecord } from '../runtime/types'

/**
 * The index of the page after the ones already fetched, or `undefined` when
 * there is nothing left.
 *
 * A page that came back EMPTY ends the walk whatever the reported total claims:
 * an endpoint whose count disagrees with its rows must not spin forever, and
 * no page at all has no next one.
 */
const nextPageIndex = (
  last: FetchResult | undefined,
  all: readonly FetchResult[]
): number | undefined => {
  const loaded = all.reduce((sum, page) => sum + page.records.length, 0)
  if (!last?.records.length || loaded >= last.total) return undefined
  return all.length
}

/** A first page's answer, as the paged query keeps it. */
const firstPages = (body: unknown) => ({ pages: [tablePageOf(body)], pageParams: [0] })

/** What a paged view needs: the rows so far, and whether there are more. */
export interface RecordsPages {
  readonly records: readonly TableRecord[]
  readonly total: number
  /** The FIRST page is in flight, so there is nothing to render yet. */
  readonly isLoading: boolean
  readonly isError: boolean
  readonly error: unknown
  /** The last read's failure, kept while it waits to be asked again (a busy answer). */
  readonly failureReason: unknown
  /** More rows exist beyond the ones already fetched. */
  readonly hasMore: boolean
  /**
   * A LATER page is in flight, with earlier pages already on screen.
   *
   * Distinct from `isLoading`, and a view showing a "load more" control needs
   * exactly this one: by the time that control is on screen the first page has
   * resolved, so `isLoading` is false and can never become true again. Reporting
   * progress from `isLoading` therefore yields a control that is permanently
   * idle no matter how long a page takes.
   *
   * It is also true while the rows on screen are still the page the server
   * drew and the read behind them has not answered: no page is held yet to ask
   * for the next of, so a press or a scroll made then would only read the first
   * page again. Reporting it as loading keeps the control busy, and an infinite
   * list asks again once the read lands.
   */
  readonly isLoadingMore: boolean
  /** Fetch the next page and APPEND it to the rows already rendered. */
  readonly loadMore: () => void
  /** Ask again after a failed read — what a rate-limited view's Retry spends. */
  readonly retry: () => void
  /** The rows are still the first page the server drew: no read has answered yet. */
  readonly showsDrawn: boolean
  /**
   * The rows on screen are the previous answer, kept while a read started by
   * the reader (a filter, a sort) is in flight: what the busy cue says.
   */
  readonly reading: boolean
}

/**
 * A settled first page the server drew (`at`) as the query's first read,
 * fresh from when the server read it; any other only stands in until the
 * first answer (`placeholderData`).
 */
const settledSeed = (drawn: FetchResult | undefined) =>
  drawn?.at
    ? { initialData: { pages: [drawn], pageParams: [0] }, initialDataUpdatedAt: drawn.at }
    : {}

/**
 * What the pages on screen stand for while a placeholder shows: the page the
 * server drew (no read has answered yet), or the previous answer kept while a
 * read the reader started is in flight. `drawn` cannot be `undefined` here
 * while placeholder pages show: those pages are the drawn one or the last
 * key's, never empty.
 */
const placeholderOf = (
  pages: readonly FetchResult[],
  drawn: FetchResult | undefined,
  placeholder: boolean
): { readonly showsDrawn: boolean; readonly reading: boolean } => {
  const showsDrawn = placeholder && pages[0] === drawn
  return { showsDrawn, reading: placeholder && !showsDrawn }
}

/**
 * The accumulating sibling of {@link useRecordsQuery}: fetches ONE page at a
 * time and keeps the pages it has already fetched.
 *
 * `useRecordsQuery` requests a whole set in a single call, which is right for a
 * view that draws every row up-front. A view offering "load more" needs the
 * other shape — an initial page bounded by the binding's `limit`, and a way to
 * ask for the next one WITHOUT re-transferring what is already on screen. That
 * last clause is why this is an infinite query rather than a widening single
 * one: re-requesting page 1 with a bigger limit renders the same thing and
 * costs the whole set again on every click.
 *
 * `hasMore` is derived from the reported total rather than from a full last
 * page, so a set whose size is an exact multiple of the page size does not
 * offer one final click that loads nothing.
 */
// eslint-disable-next-line max-params -- its fifth input is the body the list asks the server to prepare; an options object would cost the list island bytes it has no room for
export function useRecordsPagesQuery(
  keyPrefix: string,
  dataSource: RecordsDataSource | undefined,
  shared: LazySharedRequest = unboundRequest(dataSource),
  drawn?: FetchResult,
  listBody?: string
): RecordsPages {
  const request = buildPageRequest(
    dataSource,
    resolvePageSize(dataSource),
    // A list drawing a body asks for each row's body prepared for display.
    listBody ? { ...shared, extraParams: { ...shared.extraParams, listBody } } : shared
  )

  const query = usePlannedInfiniteQuery({
    queryKey: buildPageQueryKey(`${keyPrefix}-record-pages`, request),
    meta: recordsReads(dataSource),
    enabled: isBound(request) && shared.ready,
    initialPageParam: 0,
    // The query's signal goes with each page: a question replaced before its answer is given up.
    queryFn: ({ pageParam, signal }): Promise<FetchResult> =>
      fetchRecordsPage({ ...request, signal }, pageParam),
    getNextPageParam: nextPageIndex,
    ...settledSeed(drawn),
    // The page's data block answers the first page when the plan read it.
    ...seededQueryOptions(firstPageAddress(request, shared.ready), firstPages),
    placeholderData: (previous) => previous ?? (drawn && { pages: [drawn], pageParams: [0] }),
  })

  // `fetchNextPage` resolves with the whole query result; nothing here awaits
  // it, and an in-flight page is already reported through `query`. The wrapper
  // exists so the caller's `onClick` is a plain void handler rather than a
  // floating promise every call site would have to void separately.
  const { fetchNextPage, refetch } = query
  const loadMore = useCallback(() => {
    void fetchNextPage()
  }, [fetchNextPage])
  const retry = useCallback(() => {
    void refetch()
  }, [refetch])

  const pages = query.data?.pages ?? []
  const last = pages.at(-1)
  const { showsDrawn, reading } = placeholderOf(pages, drawn, query.isPlaceholderData)
  return {
    records: pages.flatMap((page) => page.records),
    total: last?.total ?? 0,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    failureReason: query.failureReason,
    // Read off the pages shown, placeholder ones included: `hasNextPage` reads
    // only the cached pages, so it says "no more" over the page the server drew.
    hasMore: nextPageIndex(last, pages) !== undefined,
    isLoadingMore: query.isFetchingNextPage || showsDrawn,
    loadMore,
    retry,
    showsDrawn,
    reading,
  }
}
