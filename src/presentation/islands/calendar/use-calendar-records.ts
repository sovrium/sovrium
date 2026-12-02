/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useLazySharedFilter } from '../hooks/use-lazy-shared-filter'
import {
  buildFilterParam,
  fetchRecordsPage,
  recordsQueryKey,
  useRecordsQuery,
  type FetchResult,
  type PageRequest,
  type RecordsDataSource,
} from '../hooks/use-records-query'
import { windowConditions, withConditions, type ReadWindow } from './calendar-read-window'
import type { LazySharedRequest } from '../hooks/use-lazy-shared-filter'

/** The fields a calendar places its events by. */
interface CalendarDates {
  readonly dateField: string | undefined
  readonly endDateField: string | undefined
}

/**
 * Every page of the answer, read one after the other until the set is whole:
 * one page would silently drop the rest of a busy period. A system source
 * answers in one page, as before.
 */
const fetchEveryPage = async (
  request: PageRequest,
  pageIndex = 0,
  before: FetchResult['records'] = []
): Promise<FetchResult> => {
  const page = await fetchRecordsPage(request, pageIndex)
  const records = [...before, ...page.records]
  const whole =
    request.system !== undefined ||
    page.records.length < request.pageSize ||
    records.length >= page.total
  return whole ? { ...page, records } : fetchEveryPage(request, pageIndex + 1, records)
}

/** A table binding's request narrowed to the events touching `window`. */
const forWindow = (
  request: LazySharedRequest,
  window: ReadWindow,
  { dateField, endDateField }: CalendarDates
): LazySharedRequest =>
  dateField === undefined
    ? request
    : {
        ...request,
        filterParam: withConditions(
          request.filterParam,
          windowConditions(window, dateField, endDateField)
        ),
      }

/**
 * Reads the events of the days the calendar draws: every record touching its
 * read window (`calendar-read-window.ts`), however many pages that takes, and
 * again when the window moves. A declared `limit` caps nothing: a calendar
 * has no control that could reveal a record left out. With a
 * `dataSource.system` binding the rows come from a named read endpoint, in one
 * answer. The calendar's row→event mapping stays in the calendar components —
 * this hook only owns the fetch.
 */
export function useCalendarRecords(
  dataSource: (RecordsDataSource & { readonly labels?: string }) | undefined,
  window: ReadWindow,
  dates: CalendarDates
) {
  const shared = useLazySharedFilter(
    { bindTo: dataSource?.bindTo, sharedFilter: dataSource?.sharedFilter },
    buildFilterParam(dataSource?.filter)
  )
  // The relationship label the server asks for (`labels`), read under `_display`.
  const labels = dataSource?.labels
  const labelled = labels ? { ...shared, extraParams: { ...shared.extraParams, labels } } : shared
  const request = dataSource?.system === undefined ? forWindow(labelled, window, dates) : labelled
  const query = useRecordsQuery('calendar', dataSource, request, fetchEveryPage)
  // Where an event created by a day click shows while its save is unanswered.
  return { query, queryKey: recordsQueryKey('calendar', dataSource, request) }
}
