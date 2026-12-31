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
  useRecordsQuery,
  type RecordsDataSource,
} from '../hooks/use-records-query'

/**
 * Fetches all records for the kanban board in a single page — narrowed by what
 * the page's controls publish on the board's channel, when it listens to one.
 *
 * Kanban boards display all records up-front (grouped into columns); the shared
 * records query requests a large single page rather than paginating client-side.
 * With a `dataSource.system` binding the rows come from a named read endpoint
 * instead of the DB-table records API. The board's row→card grouping stays in
 * the kanban components — this hook only owns the fetch. A `system` read's
 * `pollIntervalMs` reads the board again on its interval (`useLiveRefresh`); a
 * board over a table follows it over the page's connection.
 */
export function useKanbanRecords(
  dataSource: RecordsDataSource | undefined,
  counts?: Readonly<Record<string, string>>
) {
  const filtered = useLazySharedFilter(
    { bindTo: dataSource?.bindTo, sharedFilter: dataSource?.sharedFilter },
    buildFilterParam(dataSource?.filter)
  )
  // The columns the server counts beside the cards (`?groupBy=`, and `?groupLimit=` over a
  // field with open values), as the page plan asked them.
  const shared =
    counts === undefined
      ? filtered
      : { ...filtered, extraParams: { ...filtered.extraParams, ...counts } }
  const query = useRecordsQuery('kanban', dataSource, shared)
  useLiveRefresh(dataSource, query.refetch)
  // What the board last read, for the buttons that follow it (`hiddenWhenRead`).
  useReadState(dataSource?.bindTo, settledReadState(query.isError, query.data?.records.length))
  return query
}
