/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { hashKey, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useReducer, useState } from 'react'
import { useLazySharedFilter } from '../hooks/use-lazy-shared-filter'
import {
  buildFilterParam,
  buildPageQueryKey,
  buildPageRequest,
  fetchRecordsPage,
  recordsQueryKey,
  recordsReads,
  useRecordsQuery,
  type FetchResult,
  type PageReader,
  type PageRequest,
  type RecordsDataSource,
} from '../hooks/use-records-query'
import { usePlannedInfiniteQuery } from '../runtime/planned-query'
import { RECORDS_PAGE_SIZE } from '../runtime/records-api'
import { eventsOnDay, type PlacedEvent } from './calendar-day-events'
import {
  closeDayIn,
  keptDaysIn,
  keptPages,
  openDayIn,
  openedIn,
  type OpenedDays,
} from './calendar-opened-days'
import { dayWindowParams, type ReadWindow } from './calendar-read-window'
import { nextDayOffset, unreadByDay, type CountedDay } from './calendar-unread-days'
import type { LazySharedRequest } from '../hooks/use-lazy-shared-filter'
import type { TableRecord } from '../runtime/types'

/** The fields a calendar places its events by. */
interface CalendarDates {
  readonly dateField: string | undefined
  readonly endDateField: string | undefined
}

/** What a calendar reads: the days drawn, each day's first `perDay` events. */
interface CalendarRead {
  readonly window: ReadWindow
  readonly perDay: number
}

/** The opened days' reads, one per day of the period. */
const DAY_RECORDS = 'calendar-day-records'

/** One request: the server answers the whole period in it. */
const readOnce: PageReader = (request) => fetchRecordsPage(request, 0)

/** A table binding's request narrowed to the days of `read`, or to its one `day`. */
const forWindow = (
  request: LazySharedRequest,
  read: { readonly window: ReadWindow; readonly perDay?: number; readonly day?: string },
  { dateField, endDateField }: CalendarDates
): LazySharedRequest =>
  dateField === undefined
    ? request
    : {
        ...request,
        extraParams: {
          ...request.extraParams,
          ...dayWindowParams(read.window, dateField, endDateField, read.perDay),
          ...(read.day === undefined ? {} : { day: read.day }),
        },
      }

/** The days an answer counted (`?days=`), as the records API reads them back. */
const countedDaysOf = (answer: FetchResult | undefined): readonly CountedDay[] | undefined =>
  answer?.countedDays as readonly CountedDay[] | undefined

/** The period's records, an opened day's pages added by id, in the order they were answered. */
const withDay = (period: FetchResult | undefined, pages: readonly FetchResult[]) => {
  const records = period?.records ?? []
  const held = new Set(records.map((record) => String(record['id'])))
  const added = pages
    .flatMap((page) => page.records)
    .filter((record) => {
      const id = String(record['id'])
      return held.has(id) ? false : (held.add(id), true)
    })
  return added.length === 0 ? records : [...records, ...added]
}

/** The rest of an opened day, read a page at a time as its list asks. */
export interface DayContinuation {
  readonly day: string | undefined
  readonly hasMore: boolean
  readonly loadMore: () => void
  /** A page of the day is on its way: the first on opening, or a further one. */
  readonly reading: boolean
}

const NO_PAGES: readonly FetchResult[] = []

/** The pages each kept day's read holds in the cache, followed until a write stales it. */
function useKeptPages(keys: readonly (readonly unknown[])[]): readonly FetchResult[] {
  const client = useQueryClient()
  // The reads by their cache hash: a key's objects are new each render, its hash is not.
  const watched = keys.map((key) => hashKey(key)).join('\n')
  // Moved by every cache change of a kept read, so the pages are read again.
  const [moved, bump] = useReducer((count: number) => count + 1, 0)
  useEffect(() => {
    if (watched === '') return undefined
    const hashes = new Set(watched.split('\n'))
    return client.getQueryCache().subscribe(({ query }) => {
      if (hashes.has(query.queryHash)) bump()
    })
  }, [client, watched])
  return useMemo(
    () =>
      watched === '' || moved < 0
        ? NO_PAGES
        : watched
            .split('\n')
            .flatMap((hash) => keptPages<FetchResult>(client.getQueryCache().get(hash)?.state)),
    [client, watched, moved]
  )
}

/** The open day's read: its records past the period's first `perDay`, a page at a time. */
function useOpenDayQuery(
  dataSource: RecordsDataSource | undefined,
  read: CalendarRead & { readonly ready: boolean },
  open: { readonly day: string | undefined; readonly request: PageRequest }
) {
  const { day, request } = open
  return usePlannedInfiniteQuery({
    queryKey: buildPageQueryKey(DAY_RECORDS, request),
    meta: recordsReads(dataSource),
    enabled: dataSource?.system === undefined && read.ready && day !== undefined,
    initialPageParam: read.perDay,
    queryFn: ({ pageParam, signal }): Promise<FetchResult> =>
      fetchRecordsPage(
        { ...request, extraParams: { ...request.extraParams, offset: String(pageParam) }, signal },
        0
      ),
    getNextPageParam: (last, _all, offset) =>
      nextDayOffset(countedDaysOf(last), day, offset, last.records.length),
  })
}

/**
 * The days whose "+N more" a reader opened, for the period they were opened
 * in (`calendar-opened-days.ts`). The open day's records past the first
 * `perDay` the period's answer holds are read a page at a time (`day=`,
 * `offset=`), the first page on opening, each next one as its list asks
 * (`continuation`). Closed, or left for another day, its read is no longer
 * observed: a page in flight is aborted, and what it read stays, until a write.
 */
function useOpenedDay(
  dataSource: RecordsDataSource | undefined,
  request: { readonly labelled: LazySharedRequest; readonly read: CalendarRead },
  dates: CalendarDates
) {
  const { labelled, read } = request
  const [opened, setOpened] = useState<OpenedDays<ReadWindow>>()
  const day = openedIn(opened, read.window).open
  const requestOf = (date: string | undefined): PageRequest =>
    buildPageRequest(
      dataSource,
      RECORDS_PAGE_SIZE,
      forWindow(labelled, { window: read.window, ...(date && { day: date }) }, dates)
    )
  const query = useOpenDayQuery(
    dataSource,
    { ...read, ready: labelled.ready },
    { day, request: requestOf(day) }
  )
  const kept = useKeptPages(
    keptDaysIn(opened, read.window).map((date) => buildPageQueryKey(DAY_RECORDS, requestOf(date)))
  )
  const openDay = useCallback(
    (date: string) => setOpened((state) => openDayIn(state, read.window, date)),
    [read.window]
  )
  const closeDay = useCallback((date?: string) => setOpened((state) => closeDayIn(state, date)), [])
  const { fetchNextPage, hasNextPage, isFetching, isFetchingNextPage, isLoading } = query
  const loadMore = useCallback(() => {
    if (!isFetching) void fetchNextPage()
  }, [fetchNextPage, isFetching])
  const open = day === undefined ? NO_PAGES : (query.data?.pages ?? NO_PAGES)
  const pages = useMemo(() => (kept.length === 0 ? open : [...kept, ...open]), [kept, open])
  const reading = day !== undefined && (isFetchingNextPage || isLoading)
  const continuation: DayContinuation = { day, hasMore: hasNextPage, loadMore, reading }
  return { pages, openDay, closeDay, continuation }
}

/**
 * Reads the events of the days the calendar draws, in one request per period
 * (`calendar-read-window.ts`): the server answers each day's first `perDay`
 * events and counts every day, so a busy month reads what its grid draws, not
 * the month. Opening a day's "+N more" reads that day alone, only when the
 * period's answer did not already hold all of it. A declared `limit` caps
 * nothing. With a `dataSource.system` binding the rows come from a named read
 * endpoint, in one answer. `place` places records as the calendar draws them
 * (stable across renders), so an opened day's records count as held on every
 * day they cover.
 */
export function useCalendarRecords(
  dataSource: (RecordsDataSource & { readonly labels?: string }) | undefined,
  read: CalendarRead,
  dates: CalendarDates,
  place: (records: readonly TableRecord[]) => readonly PlacedEvent[]
) {
  const shared = useLazySharedFilter(
    { bindTo: dataSource?.bindTo, sharedFilter: dataSource?.sharedFilter },
    buildFilterParam(dataSource?.filter)
  )
  // The relationship label the server asks for (`labels`), read under `_display`.
  const labels = dataSource?.labels
  const labelled = labels ? { ...shared, extraParams: { ...shared.extraParams, labels } } : shared
  const request = dataSource?.system === undefined ? forWindow(labelled, read, dates) : labelled
  const query = useRecordsQuery('calendar', dataSource, request, readOnce)
  const { pages, openDay, closeDay, continuation } = useOpenedDay(
    dataSource,
    { labelled, read },
    dates
  )
  const records = useMemo(() => withDay(query.data, pages), [query.data, pages])
  // An opened day's page names its records on that day alone: placed, they are held on the others.
  const placedPages = useMemo(() => place(pages.flatMap((page) => page.records)), [place, pages])
  const unread = useMemo(
    () =>
      unreadByDay([countedDaysOf(query.data), ...pages.map(countedDaysOf)], (day) =>
        eventsOnDay(placedPages, day).map((event) => event.id)
      ),
    [query.data, pages, placedPages]
  )
  const unreadOn = useCallback((date: string): number => unread.get(date) ?? 0, [unread])
  // Where an event created by a day click shows while its save is unanswered.
  const queryKey = recordsQueryKey('calendar', dataSource, request)
  return { query, records, unreadOn, openDay, closeDay, continuation, queryKey }
}
