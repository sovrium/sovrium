/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { buildSystemQueryString, fetchSystemEndpoint } from '../hooks/use-system-source-fetch'
import { computeRowAggregations } from './summary-aggregate'
import type { FetchResult, SystemFetchQuery } from '../hooks/use-system-source-fetch'
import type { DataTableFetchResult, ResolvedQuery } from './data-table-fetch'
import type { SummaryAggregations } from './summary-aggregate'
import type { DataTableSystemSource } from '@/domain/models/app/pages/components/component-types/data/table/schema'

/**
 * A grid fed from a system endpoint: one page of the endpoint, and its summary
 * footer's figures, reduced in the browser since a read endpoint takes no
 * `?aggregate=`.
 */

/**
 * The whole-view aggregates a system-bound grid's summary footer describes.
 *
 * ## It describes the view, like every other summary
 *
 * A summary answers a question about the GRID, not about the page that happens
 * to be open — which is why the DB-table path computes it in SQL over the whole
 * filtered table, and why it holds invariant under paging. A read endpoint takes no `?aggregate=`, so its rows have to be
 * reduced in the browser; reducing the PAGE would have reinstated that exact
 * defect on this binding, with the total moving on every page turn.
 *
 * So the reduction runs over the rows the endpoint serves for this binding with
 * the page window removed — same endpoint, same static and dynamic params, same
 * sort and the same search term, so the figure follows the rows rather than
 * describing a different set, and no `page`, `limit` or `cursor`. The chart
 * island's system binding already reads its series this way
 * (`use-chart-system-records.ts`): an aggregate-shaped consumer asks for the
 * set, not for a page of it.
 *
 * ## The grid can only remove ITS OWN window
 *
 * The window that can be dropped is the one the GRID adds — the `page` and
 * `limit` it derives from its pagination state. Two others cannot be, and both
 * leave the reduction with the rows in hand:
 *
 *  - a `limit` the BINDING declares (`system.query.limit`, or a dynamic param)
 *    is the author naming this endpoint's page size, and it survives into every
 *    request by design. Re-asking would return the same page of it.
 *  - a CURSOR names a position in a feed that can only be walked. Dropping it
 *    asks for the first page rather than for the feed, so the figure would
 *    describe page one while the reader looks at page four.
 *
 * ## And it only asks when that is a different question
 *
 * Whether the grid narrowed anything is read off the REQUEST, by comparing the
 * two query strings, and NOT off the response's `total`. `total` cannot answer
 * it: an envelope declaring no `totalKey` has its total set to the page length
 * by `parseSystemEnvelope`, so a 25-row window onto 30 rows and a complete
 * 25-row feed are the same two numbers.
 *
 * An endpoint whose own page size is smaller than its collection answers the
 * unwindowed request with one page anyway, and the figure then covers what it
 * served — stated rather than hidden.
 */
async function readSystemAggregations(
  page: FetchResult,
  request: SystemFetchQuery,
  q: ResolvedQuery,
  signal: AbortSignal | undefined
): Promise<SummaryAggregations | undefined> {
  const { summary } = q
  if (!summary || summary.length === 0) return undefined
  const unwindowed: SystemFetchQuery = { ...request, pagination: { pageIndex: 0 } }
  const unwindowedQuery = buildSystemQueryString(unwindowed)
  const windowBelongsToTheBinding =
    q.cursor !== undefined || new URLSearchParams(unwindowedQuery).has('limit')
  if (windowBelongsToTheBinding || unwindowedQuery === buildSystemQueryString(request)) {
    return computeRowAggregations(page.records, summary)
  }
  // A refused aggregate read must not take the rows down with it. The page is
  // already fetched and correct, so a failure here falls back to the narrower
  // figure that page supports rather than failing the grid over its footer.
  const whole = await fetchSystemEndpoint(unwindowed, signal).catch(() => page)
  return computeRowAggregations(whole.records, summary)
}

/**
 * Fetch one page from a system read endpoint, plus the figure its footer
 * describes — see {@link readSystemAggregations} for the scope that figure has.
 *
 * The cursor is spread onto the PAGE request only: it names a position, and the
 * aggregate request is the one that deliberately has none.
 */
export async function runSystemFetch(
  q: ResolvedQuery,
  system: DataTableSystemSource,
  signal: AbortSignal | undefined
): Promise<DataTableFetchResult> {
  const request: SystemFetchQuery = {
    system,
    systemQuery: q.systemQuery,
    sourceId: q.sourceId,
    pagination: q.pagination,
    sortParam: q.sortParam,
    globalFilter: q.globalFilter,
    ...(q.unnumbered === true && { unnumbered: true }),
  }
  const page = await fetchSystemEndpoint(
    { ...request, ...(q.cursor !== undefined && { cursor: q.cursor }) },
    signal
  )
  const aggregations = await readSystemAggregations(page, request, q, signal)
  return aggregations === undefined ? page : { ...page, aggregations }
}
