/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { hashKey } from '@tanstack/react-query'
import type { PlannedReads } from './planned-query'
import type { Query, QueryClient } from '@tanstack/react-query'

/** How long a page read ahead stays fresh enough for its turn to send no request. */
export const READ_AHEAD_FRESH_MS = 30_000

/**
 * What a read ahead sends besides the read itself: the same mark a link
 * prefetch carries (`navigation/spa-nav-partial.ts`), so a log or a measure can
 * tell a page read for the reader's next turn from one she needs now. The
 * server reads it as nothing: the answer, the permissions and the read budget
 * are those of any read.
 */
export const READ_AHEAD_HEADERS: Readonly<Record<string, string>> = { 'X-Sovrium-Prefetch': '1' }

/**
 * When each page read ahead was asked for, by its query hash. Kept apart from
 * the query's `meta`, which the element's own query replaces as it turns to
 * the page, before it judges whether the page is fresh.
 */
const readAheadAt = new Map<string, number>()

/**
 * Read a page before the reader asks for it (the next page of a paged element,
 * once its pager is in view), declared like any read of the page: a write it
 * concerns drops it while it is still unshown (`apply-write-refresh.ts`), so a
 * turn never draws rows from before the write. A failure is dropped silently:
 * the turn reads the page as usual.
 *
 * `queryFn` is handed {@link READ_AHEAD_HEADERS} to send with its request, and
 * the query's `signal`, which only a cancel of the read ahead itself aborts (a
 * write dropping it): no interaction replaces a read ahead. Only this read
 * carries the headers: a turn served from the answer sends nothing, and a turn
 * after the answer was dropped reads through the element's own query, unmarked.
 */
export function readAhead<TQueryFnData>(
  client: QueryClient,
  options: {
    readonly queryKey: readonly unknown[]
    readonly queryFn: (context: {
      readonly headers: Readonly<Record<string, string>>
      readonly signal: AbortSignal
    }) => Promise<TQueryFnData>
    readonly meta: PlannedReads
  }
): void {
  const now = Date.now()
  readAheadAt.forEach((at, hash) => {
    if (now - at >= READ_AHEAD_FRESH_MS) readAheadAt.delete(hash)
  })
  readAheadAt.set(hashKey(options.queryKey), now)
  void client.prefetchQuery<TQueryFnData>({
    queryKey: options.queryKey,
    queryFn: ({ signal }) => options.queryFn({ headers: READ_AHEAD_HEADERS, signal }),
    meta: { ...options.meta, ahead: true },
    staleTime: READ_AHEAD_FRESH_MS,
    retry: false,
  })
}

/**
 * The `staleTime` of a query whose pages may be read ahead: a page read ahead
 * is fresh for {@link READ_AHEAD_FRESH_MS}, so turning to it reads nothing;
 * any other answer is stale at once, as before.
 */
export const readAheadStaleTime = (query: Pick<Query, 'queryHash'>): number =>
  Date.now() - (readAheadAt.get(query.queryHash) ?? Number.NEGATIVE_INFINITY) < READ_AHEAD_FRESH_MS
    ? READ_AHEAD_FRESH_MS
    : 0
