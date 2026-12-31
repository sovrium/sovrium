/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { fetchRecordsPage, type FetchResult, type PageRequest } from '../hooks/use-records-query'

/**
 * The most items a timeline reads: an engine constant, never a key. Past it
 * the timeline draws its first items by start date and says how many there
 * are (`timeline-bound-line.tsx`). A whole number of the API's pages, so the
 * server answers the window exactly and nothing here cuts an answer.
 */
export const TIMELINE_ITEM_BOUND = 500

/**
 * A timeline's window: its first {@link TIMELINE_ITEM_BOUND} records in the
 * order its request names (its start date, `useTimelineRecords`), and the
 * total the server counted. The first page also carries the lanes the server
 * counts over every record (`groupBy`); once its total is known, the rest of
 * the window is read at once, each page without the grouping. A system source
 * answers in one page. The request's `signal` cancels every page of a read no
 * longer wanted.
 */
export const readTimelineWindow = async (request: PageRequest): Promise<FetchResult> => {
  const first = await fetchRecordsPage(request, 0)
  if (request.system !== undefined) return first
  const { groupBy: _lanes, ...extraParams } = request.extraParams
  const windowed = Math.min(first.total, TIMELINE_ITEM_BOUND)
  const rest = await Promise.all(
    Array.from({ length: Math.max(Math.ceil(windowed / request.pageSize) - 1, 0) }, (_, index) =>
      fetchRecordsPage({ ...request, extraParams }, index + 1)
    )
  )
  return { ...first, records: [first, ...rest].flatMap((page) => page.records) }
}

/**
 * The lanes the server counted over every record (`groupBy` on the first
 * page), in its order, each with its title when the server labelled it (a
 * linked record's label, a person's name): drawn even when the bound leaves
 * them no item. Nothing when the read counted none (a view, a system source,
 * no `groupBy`).
 */
export const countedLanesOf = (
  read: FetchResult | undefined
): ReadonlyMap<string, string | undefined> | undefined => {
  const groups = read?.countedGroups
  return Array.isArray(groups)
    ? new Map(
        groups.map(
          (group: { readonly name?: unknown; readonly label?: unknown }) =>
            [
              String(group.name ?? ''),
              typeof group.label === 'string' ? group.label : undefined,
            ] as const
        )
      )
    : undefined
}
