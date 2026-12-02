/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { settledReadState } from '@/domain/models/app/pages/read-state-gate-service'
import { useLazySharedFilter } from '../hooks/use-lazy-shared-filter'
import { useReadState } from '../hooks/use-read-state'
import { useLiveRefresh } from '../hooks/use-realtime-subscription'
import {
  buildFilterParam,
  type FetchResult,
  type RecordsDataSource,
} from '../hooks/use-records-query'
import { useRecordsPagesQuery, type RecordsPages } from './use-records-pages-query'

/**
 * Data-source shape accepted by the list island. A type alias of the shared
 * `RecordsDataSource` — re-exported under the list-specific name the island
 * imports for its `dataSource` prop type.
 */
export type ListRecordsDataSource = RecordsDataSource

/**
 * Fetches the list's items, one page at a time.
 *
 * A list declaring no `dataSource.limit` asks for a page big enough to hold the
 * whole set, so it renders every item up-front and has nothing left to load —
 * the behaviour every list had before paging existed. A list that DOES declare
 * a limit receives exactly that many items and can ask for the next page, which
 * is what `listDisplay.loadMore` spends.
 *
 * With a `dataSource.system` binding the rows come from a named read endpoint
 * instead of the DB-table records API, paged the same way. The list's row→item
 * mapping stays in the list/search renderers — this hook only owns the fetch.
 *
 * `drawn` is the first page the server drew for this reader: it stands in
 * until the first answer lands, so mounting wipes nothing the page showed.
 * When the server stamped it settled (`at`), it IS the first answer, fresh
 * for the client's stale time from when the server read it.
 *
 * `listBody` names the field the list draws as each row's body: every read
 * asks the server to answer each row with it prepared for display.
 *
 * A `system` read's `pollIntervalMs` reads the pages again on its interval
 * (`useLiveRefresh`); a list over a table follows it over the page's
 * connection.
 */
export function useListRecords(
  dataSource: ListRecordsDataSource | undefined,
  drawn?: FetchResult,
  listBody?: string
): RecordsPages {
  const pages = useRecordsPagesQuery(
    'list',
    dataSource,
    useLazySharedFilter(
      { bindTo: dataSource?.bindTo, sharedFilter: dataSource?.sharedFilter },
      buildFilterParam(dataSource?.filter)
    ),
    drawn,
    listBody
  )
  useLiveRefresh(dataSource, pages.retry)
  // What the list last read, for the buttons that follow it (`hiddenWhenRead`).
  useReadState(
    dataSource?.bindTo,
    settledReadState(pages.isError, pages.isLoading ? undefined : pages.records.length)
  )
  return pages
}
