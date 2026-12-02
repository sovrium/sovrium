/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The days a calendar reads its events for: the period it draws, never the
 * first records of its table.
 *
 * A calendar reads every event that touches the days on screen, and reads
 * again when its reader moves to days it has not read. The window it opens on
 * is known before FullCalendar mounts (the month around today, with the days
 * of the neighbouring months a month grid shows), so the first read is the
 * right one; a period inside the window read so far reads nothing new.
 */

import { useCallback, useState } from 'react'
import { localDay } from './calendar-period'
import { toZonedWallClock } from './calendar-zone'

/** A run of days, as `YYYY-MM-DD`, `end` excluded. */
export interface ReadWindow {
  readonly start: string
  readonly end: string
}

/** `day` moved by `days` (`YYYY-MM-DD`). */
const shiftDay = (day: string, days: number): string => {
  const moved = new Date(`${day}T00:00:00Z`)
  moved.setUTCDate(moved.getUTCDate() + days)
  return moved.toISOString().slice(0, 10)
}

/**
 * The window a calendar opens on, from today's day in the page's zone: the
 * month around it, from the week before its first day to six weeks after it,
 * which holds a month grid, the week and the day of today alike.
 */
export const openingWindow = (today: string): ReadWindow => {
  const first = `${today.slice(0, 8)}01`
  return { start: shiftDay(first, -7), end: shiftDay(first, 42) }
}

/** The days FullCalendar draws, as it reports them on `datesSet` (local-midnight dates). */
export const drawnWindow = (start: Readonly<Date>, end: Readonly<Date>): ReadWindow => ({
  start: localDay(start),
  end: localDay(end),
})

/** The window to read once `drawn` is on screen: the one read so far when it holds `drawn`. */
export const nextWindow = (read: ReadWindow, drawn: ReadWindow): ReadWindow =>
  read.start <= drawn.start && drawn.end <= read.end ? read : drawn

/**
 * The records-API conditions of the events touching `window`: starting before
 * its end, and starting in it or ending in it. A day either side is read too,
 * so an instant stored in another zone than the reader's is never missed.
 */
export const windowConditions = (
  window: ReadWindow,
  dateField: string,
  endDateField: string | undefined
): Readonly<Record<string, unknown>> => {
  const from = shiftDay(window.start, -1)
  const until = shiftDay(window.end, 1)
  const startsIn = { field: dateField, operator: 'greaterThanOrEqual', value: from }
  return {
    and: [
      { field: dateField, operator: 'lessThan', value: until },
      endDateField === undefined
        ? startsIn
        : {
            or: [startsIn, { field: endDateField, operator: 'greaterThanOrEqual', value: from }],
          },
    ],
  }
}

/** A records-API `filter` param with `conditions` added to what it already asks. */
export const withConditions = (
  filterParam: string | undefined,
  conditions: Readonly<Record<string, unknown>>
): string =>
  JSON.stringify(
    filterParam === undefined ? conditions : { and: [JSON.parse(filterParam), conditions] }
  )

/** Today's day in `zone`, the page's (the day FullCalendar opens on), else the browser's. */
const todayIn = (zone: string | undefined): string =>
  (zone === undefined ? undefined : toZonedWallClock(new Date(), zone))?.slice(0, 10) ??
  localDay(new Date())

/**
 * The window a calendar reads, and the handler FullCalendar's `datesSet`
 * reports the days it draws to: it opens on {@link openingWindow} and moves
 * only when the reader reaches days it has not read.
 */
export function useReadWindow(pageZone: string | undefined): {
  readonly window: ReadWindow
  readonly onDrawn: (drawn: ReadWindow) => void
} {
  const [window, setWindow] = useState(() => openingWindow(todayIn(pageZone)))
  const onDrawn = useCallback(
    (drawn: ReadWindow) => setWindow((read) => nextWindow(read, drawn)),
    []
  )
  return { window, onDrawn }
}
