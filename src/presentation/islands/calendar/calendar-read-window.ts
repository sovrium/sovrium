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
 * The period it opens on is known before FullCalendar mounts (today's month
 * grid, week or day in the page's zone), so the first read is the right one,
 * and each move to other days is one read of those days. The server places
 * the records on the days and counts each day (`?dayField=`, `?days=`): a
 * month grid asks each day's first events and the true count of the rest; a
 * week or a day, which draws every timed event, asks them all.
 */

import { useCallback, useState } from 'react'
import { localDay } from './calendar-period'
import { toZonedWallClock } from './calendar-zone'
import type { CalendarView } from '@/domain/models/app/pages/components/component-types/data/calendar/schema'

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

/** The Monday on or before `day`: the calendar's weeks start on Monday. */
const mondayOf = (day: string): string =>
  shiftDay(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7))

/**
 * The days `view` draws around `today`: the day, its week, or the six weeks
 * of its month grid, from the Monday on or before the first.
 */
export const openingWindow = (today: string, view: CalendarView = 'month'): ReadWindow => {
  if (view === 'day') return { start: today, end: shiftDay(today, 1) }
  const start = mondayOf(view === 'week' ? today : `${today.slice(0, 8)}01`)
  return { start, end: shiftDay(start, view === 'week' ? 7 : 42) }
}

/** The days FullCalendar draws, as it reports them on `datesSet` (local-midnight dates). */
export const drawnWindow = (start: Readonly<Date>, end: Readonly<Date>): ReadWindow => ({
  start: localDay(start),
  end: localDay(end),
})

/** Whether `window` is a month grid's, whose days show their first events only. */
export const isMonthGrid = (window: ReadWindow): boolean => shiftDay(window.start, 7) < window.end

/**
 * The records-API params reading `window` by `dateField` (and `endDateField`):
 * with `perDay`, each day's first `perDay` events and every day's count.
 */
export const dayWindowParams = (
  window: ReadWindow,
  dateField: string,
  endDateField: string | undefined,
  perDay: number | undefined
): Readonly<Record<string, string>> => ({
  dayField: endDateField === undefined ? dateField : `${dateField},${endDateField}`,
  days: `${window.start}/${window.end}`,
  ...(perDay === undefined ? {} : { dayLimit: String(perDay) }),
})

/** Today's day in `zone`, the page's (the day FullCalendar opens on), else the browser's. */
const todayIn = (zone: string | undefined): string =>
  (zone === undefined ? undefined : toZonedWallClock(new Date(), zone))?.slice(0, 10) ??
  localDay(new Date())

/**
 * The window a calendar reads, and the handler FullCalendar's `datesSet`
 * reports the days it draws to: it opens on {@link openingWindow} and follows
 * the days drawn, the same window kept while they do not change.
 */
export function useReadWindow(
  pageZone: string | undefined,
  view: CalendarView | undefined
): {
  readonly window: ReadWindow
  readonly onDrawn: (drawn: ReadWindow) => void
} {
  const [window, setWindow] = useState(() => openingWindow(todayIn(pageZone), view))
  const onDrawn = useCallback(
    (drawn: ReadWindow) =>
      setWindow((read) => (read.start === drawn.start && read.end === drawn.end ? read : drawn)),
    []
  )
  return { window, onDrawn }
}
