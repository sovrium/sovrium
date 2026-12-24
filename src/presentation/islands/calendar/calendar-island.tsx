/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useMemo } from 'react'
import { MAX_RECORDS_PER_DAY } from '@/domain/models/app/tables/day-window-service'
import { useRecordSelectionToggle } from '../hooks/use-lazy-shared-filter-publisher'
import { ReadingCue } from '../parts/reading-cue'
import { ViewError, ViewMissing, type ViewStrings } from '../parts/view-states'
import { resolvePageTimezone } from '../runtime/page-timezone'
import { DAY_READ_AHEAD, DAY_SHOWN } from './calendar-options'
import { usePhoneViewport } from './calendar-period'
import { isMonthGrid, useReadWindow, type ReadWindow } from './calendar-read-window'
import { CalendarLoading } from './calendar-skeleton'
import { CalendarViewComponent } from './calendar-view'
import { recordsToCalendarEvents, type CalendarEvent } from './record-to-event'
import { useCalendarRecords } from './use-calendar-records'
import type { SharedFilterPublisherConfig } from '../hooks/use-shared-filter-publisher'
import type { TableRecord } from '../runtime/types'
import type {
  CalendarEventConfig,
  CalendarInteraction,
  CalendarView,
} from '@/domain/models/app/pages/components/component-types/data/calendar/schema'
import type { DataFilter, DataSort } from '@/domain/models/app/pages/components/data-source'
import type { SystemSource } from '@/domain/models/app/pages/components/system-source'
import type { CalendarPartClasses } from '@/presentation/design/calendar-part-classes'
import type { ReactElement } from 'react'

interface CalendarIslandProps {
  /** The calendar's own words in the page language, where they differ from English. */
  readonly uiStrings?: ViewStrings
  readonly dataSource?: {
    /** DB-table binding — ABSENT for a system-source binding. */
    readonly table?: string
    /**
     * System read-endpoint binding (CAP-1). Plots events from a named read
     * endpoint instead of a declared DB table. Mutually exclusive with `table`.
     * A system source is READ-ONLY: `tableName` resolves to `undefined`, so the
     * view's drag-reschedule + create-modal POST (both keyed on a table) are
     * gated off automatically.
     */
    readonly system?: SystemSource
    readonly view?: string
    readonly filter?: readonly DataFilter[]
    readonly sort?: readonly DataSort[]
  }
  readonly dateField?: string
  readonly endDateField?: string
  /** A checkbox that, ticked, draws a date-time event in the all-day row. */
  readonly allDayField?: string
  readonly defaultView?: CalendarView
  readonly labelField?: string
  readonly colorField?: string
  /**
   * `optionValue → #RRGGBB` declared on the field `colorField` names, resolved
   * server-side from `app.tables` (an island receives records, never the field
   * schema). Absent when the field declares no option colours — events then
   * keep the built-in fallback palette.
   */
  readonly colorFieldColors?: Readonly<Record<string, string>>
  /** The fields holding a calendar day, resolved server-side. */
  readonly dateOnlyFields?: readonly string[]
  /** `field → zone` for the date-time fields declaring a `timeZone`, resolved server-side. */
  readonly fieldTimeZones?: Readonly<Record<string, string>>
  readonly maxEventsPerDay?: number
  readonly calendarEvent?: CalendarEventConfig
  readonly calendarInteraction?: CalendarInteraction
  /** The author's classes for the calendar's pieces, resolved server-side. */
  readonly calendarClasses?: CalendarPartClasses
  /** The channel the calendar publishes the event a reader selects on. */
  readonly publishes?: SharedFilterPublisherConfig
}

/**
 * The zone each date-time field reads in: its declared `timeZone`, else the
 * operator zone the server stamped on the page — the grid's rule.
 */
function useZones(fieldTimeZones: Readonly<Record<string, string>> | undefined): {
  readonly pageZone: string | undefined
  readonly zoneOf: (field: string) => string | undefined
} {
  const pageZone = resolvePageTimezone()
  const zoneOf = useMemo(
    () =>
      (field: string): string | undefined =>
        fieldTimeZones?.[field] ?? pageZone,
    [fieldTimeZones, pageZone]
  )
  return { pageZone, zoneOf }
}

/** The calendar's shared view states, and its English for them. */
const WORDS = {
  'calendar.loadFailed': 'Failed to load calendar records: {error}',
  'calendar.missingDateField': 'Calendar is missing required {setting} configuration.',
} as const
const MISSING = {
  sentence: 'calendar.missingDateField',
  setting: 'dateField',
  hint: true,
  words: WORDS,
} as const
const FAILED = { of: 'calendar', words: WORDS } as const

/**
 * How many events of each day the calendar reads: a month grid's first ones
 * and a few more; a week or a day, and a phone's agenda, as many as one answer
 * carries, the rest of a fuller day counted in its "+N more" and read on when
 * it is opened.
 */
function usePerDay(window: ReadWindow, maxEventsPerDay: number | undefined): number {
  const phone = usePhoneViewport()
  if (phone || !isMonthGrid(window)) return MAX_RECORDS_PER_DAY
  return Math.min((maxEventsPerDay ?? DAY_SHOWN) + DAY_READ_AHEAD, MAX_RECORDS_PER_DAY)
}

/** Places records on their days as the calendar draws them: their dates alone, the zones read in. */
function usePlacing(
  props: CalendarIslandProps,
  zoneOf: (field: string) => string | undefined
): (records: readonly TableRecord[]) => readonly CalendarEvent[] {
  const { dateField, endDateField, allDayField, dateOnlyFields } = props
  return useCallback(
    (records) =>
      recordsToCalendarEvents(records, {
        dateField,
        endDateField,
        allDayField,
        dateOnlyFields,
        zoneOf,
      }),
    [dateField, endDateField, allDayField, dateOnlyFields, zoneOf]
  )
}

export default function CalendarIsland(props: CalendarIslandProps): ReactElement {
  const { dataSource, dateField, endDateField, defaultView, fieldTimeZones, maxEventsPerDay } =
    props
  const { calendarEvent, calendarInteraction, calendarClasses, publishes, uiStrings } = props
  const { pageZone, zoneOf } = useZones(fieldTimeZones)
  const { window, onDrawn } = useReadWindow(pageZone, defaultView)
  const perDay = usePerDay(window, maxEventsPerDay)
  const dates = { dateField, endDateField }
  const place = usePlacing(props, zoneOf)
  const read = useCalendarRecords(dataSource, { window, perDay }, dates, place)
  const { query, queryKey } = read
  const { isLoading, isError, error } = query
  const select = useRecordSelectionToggle(publishes)
  if (!dateField) return <ViewMissing {...{ ...MISSING, strings: uiStrings }} />
  if (isLoading) return <CalendarLoading strings={uiStrings} />
  if (isError) return <ViewError {...{ ...FAILED, error, strings: uiStrings }} />

  // The field mappings (date, end, all-day, label, colour, day-only) as declared.
  const events = recordsToCalendarEvents(read.records, { ...props, dateField, zoneOf })

  // A system source is READ-ONLY: no records table to write to, so the write
  // affordances are off (`tableName` is undefined; drag-reschedule and the create
  // modal are keyed on a table) and `calendarInteraction` is dropped so an
  // onDateClick create never fires. Switching month/week/day is a read: it stays.
  return (
    <>
      <ReadingCue reading={query.isPlaceholderData} />
      <CalendarViewComponent
        events={events}
        defaultView={defaultView}
        maxEventsPerDay={maxEventsPerDay}
        calendarEvent={calendarEvent}
        {...(select !== undefined && { select })}
        calendarInteraction={dataSource?.system ? undefined : calendarInteraction}
        tableName={dataSource?.table}
        dateField={dateField}
        endDateField={endDateField}
        pageZone={pageZone}
        zoneOf={zoneOf}
        calendarClasses={calendarClasses}
        openerKey={queryKey}
        onDrawn={onDrawn}
        unreadOn={read.unreadOn}
        openDay={read.openDay}
        closeDay={read.closeDay}
        continuation={read.continuation}
      />
    </>
  )
}
