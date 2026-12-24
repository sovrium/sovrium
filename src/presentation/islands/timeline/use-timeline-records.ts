/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useLazySharedFilter } from '../hooks/use-lazy-shared-filter'
import {
  buildFilterParam,
  useRecordsQuery,
  type RecordsDataSource,
} from '../hooks/use-records-query'
import { readTimelineWindow } from './timeline-window'

/** The read's order: its start date, ties broken by id so no record falls between two pages. */
const startOrderOf = (
  dataSource: RecordsDataSource | undefined,
  startField: string | undefined
): RecordsDataSource | undefined =>
  startField === undefined || dataSource === undefined
    ? dataSource
    : {
        ...dataSource,
        sort: [
          { field: startField, direction: 'asc' },
          { field: 'id', direction: 'asc' },
        ],
      }

/**
 * Reads the records the timeline draws: its first items in start-date order,
 * up to the engine's bound, with the total the server counted
 * (`timeline-window.ts`). Over a table (not a view, which groups by its own
 * declaration), the first page also asks the server to count the lanes
 * (`groupBy`), so a lane whose items all fall past the bound is still drawn.
 * With a `dataSource.system` binding the rows come from a named read
 * endpoint, in one answer. The timeline's row→bar mapping stays in the
 * timeline components — this hook only owns the fetch.
 */
export function useTimelineRecords(
  dataSource: RecordsDataSource | undefined,
  order: { readonly startField: string | undefined; readonly laneField: string | undefined }
) {
  const filtered = useLazySharedFilter(
    { bindTo: dataSource?.bindTo, sharedFilter: dataSource?.sharedFilter },
    buildFilterParam(dataSource?.filter)
  )
  // Over a table: a system source answers in its own order, a view groups by its own declaration.
  const overTable = dataSource?.table !== undefined && dataSource.system === undefined
  const lanes = overTable && dataSource.view === undefined ? order.laneField : undefined
  const shared =
    lanes === undefined
      ? filtered
      : { ...filtered, extraParams: { ...filtered.extraParams, groupBy: lanes } }
  const ordered = overTable ? startOrderOf(dataSource, order.startField) : dataSource
  return useRecordsQuery('timeline', ordered, shared, readTimelineWindow)
}
