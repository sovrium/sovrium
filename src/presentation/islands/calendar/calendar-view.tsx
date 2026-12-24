/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import FullCalendar from '@fullcalendar/react'
import { useInsertionEffect, useMemo, useRef } from 'react'
import { writeWord } from '../runtime/apply-write-words'
import { PENDING_ID_PREFIX } from '../runtime/planned-query'
import { CalendarAgenda } from './calendar-agenda'
import { CalendarCreateModal } from './calendar-create-modal'
import { answerOrder } from './calendar-day-events'
import { CalendarDayList } from './calendar-day-list'
import { dayMoreHeader, useDayLists, type DayMoreHeader } from './calendar-day-more'
import { calendarPartOptions } from './calendar-dom-classes'
import { buildEventDropHandler, resolveCreateTable } from './calendar-interactions'
import { moreLinkOptions } from './calendar-more-link'
import {
  CALENDAR_LOCALES,
  DAY_SHOWN,
  EVENT_STACK,
  CALENDAR_PLUGINS,
  CALENDAR_VIEWS,
  GRID_GEOMETRY,
  NO_EVENTS,
  SLOT_HEADER_FORMAT,
  VIEW_TO_FULLCALENDAR,
  nowProp,
  slotDurationProp,
} from './calendar-options'
import { drawnWindow, type ReadWindow } from './calendar-read-window'
import { ensureCalendarStylesheet } from './calendar-stylesheet'
import { CalendarToolbar } from './calendar-toolbar'
import {
  useCalendarToolbar,
  useDateClickModal,
  useEventClicks,
  usePhoneAgenda,
} from './use-calendar-state'
import type { ZoneOf } from './calendar-interactions'
import type { CalendarEvent } from './record-to-event'
import type { DayContinuation } from './use-calendar-records'
import type {
  CalendarEventConfig,
  CalendarInteraction,
  CalendarView,
} from '@/domain/models/app/pages/components/component-types/data/calendar/schema'
import type { CalendarPartClasses } from '@/presentation/design/calendar-part-classes'
import type {
  CalendarRef,
  DateClickInfo,
  DatesSetInfo,
  EventClickInfo,
  EventDisplayInfo,
  MountInfo,
} from '@fullcalendar/react'
import type { ReactElement, ReactNode, RefObject } from 'react'

/**
 * A month chip's content: FullCalendar's own (`true`) except where it dropped
 * the time. Below 60px a day cell is "micro" and FullCalendar forces an empty
 * time, so a narrow month read titles with no hour at all. A timed event's
 * first segment keeps its `HH:mm` there, and only the title gives way (the
 * title ellipsizes; the time never shrinks — `calendar-styles.ts`). The time
 * is marked `sv-chip-micro`, which tightens that chip so the title keeps room
 * for at least a whole ellipsis.
 */
function chipContent(arg: EventDisplayInfo): ReactElement | true {
  const { event } = arg
  if (arg.timeText !== '' || event.allDay || event.start === null || !arg.isStart) return true
  return (
    <>
      <div className={`${arg.timeClass} sv-chip-micro`}>
        {arg.view.calendar.formatDate(event.start, SLOT_HEADER_FORMAT)}
      </div>
      <div className={arg.titleClass}>{event.title || '\u00A0'}</div>
    </>
  )
}

/**
 * Every chip names its event on hover, whatever its width: a chip too narrow
 * to show its title still says which event it is. The chip's text is left as
 * it is, so what an assistive technology reads does not change.
 */
function nameChip({ el, event }: MountInfo<EventDisplayInfo>): void {
  if (event.title !== '') el.setAttribute('title', event.title)
  // An event whose save is unanswered: busy for assistive technology, and saying so.
  if (!event.id.startsWith(PENDING_ID_PREFIX)) return
  el.setAttribute('aria-busy', 'true')
  el.setAttribute('data-pending', 'true')
  const word = document.createElement('span')
  word.className = 'ms-1 text-xs opacity-75'
  word.textContent = writeWord('write.saving')
  el.append(word)
}

interface CalendarViewProps {
  readonly events: readonly CalendarEvent[]
  readonly defaultView?: CalendarView
  /**
   * Maximum number of events visible per day cell (month view) before a
   * "+N more" link counts the rest; {@link DAY_SHOWN} when absent. Maps to
   * FullCalendar's `dayMaxEvents` option.
   */
  readonly maxEventsPerDay?: number
  readonly calendarEvent?: CalendarEventConfig
  /** Publishes the event a reader selects, on a calendar that declares `publishes`. */
  readonly select?: (recordId: unknown) => void
  readonly calendarInteraction?: CalendarInteraction
  /** Records' source table — required for drag-persist + create-modal POST. */
  readonly tableName?: string
  /** Date field name — used to pre-fill the create modal on date-click. */
  readonly dateField?: string
  /** End-date field name — used by drag-persist when set. */
  readonly endDateField?: string
  /** The operator zone stamped on the page — what "now" reads in. */
  readonly pageZone?: string | undefined
  /** The zone each date-time field reads in; drops and clicks are written back through it. */
  readonly zoneOf?: ZoneOf
  /** The author's classes for the calendar's pieces (`calendarPartOptions`). */
  readonly calendarClasses?: CalendarPartClasses
  /** The calendar's own query: where an event created by a day click shows while unanswered. */
  readonly openerKey?: readonly unknown[]
  /** Told the days FullCalendar draws, on mount and on every move: what the calendar reads. */
  readonly onDrawn?: (drawn: ReadWindow) => void
  /** How many events of a day the server counted that the calendar has not read. */
  readonly unreadOn?: (day: string) => number
  /** Reads a day on, when its "+N more" opens on events not read yet. */
  readonly openDay?: (day: string) => void
  /** Stops reading the open day on (only `day`, when named): its list or popover closed. */
  readonly closeDay?: (day?: string) => void
  /** The rest of the opened day, read a page at a time as its list scrolls. */
  readonly continuation?: DayContinuation
}

/**
 * Renders the shadcn/ui toolbar above the FullCalendar shell (month/week/day
 * plugins).
 *
 * The calendar is NAMED by the element around it — the island host — which
 * also carries the view it opens on (`data-view`), so one element answers `[data-component="calendar"]`.
 *
 * FullCalendar's own toolbar stays off (`headerToolbar` is `false` by default
 * in version 7) in favour of {@link CalendarToolbar}, whose title carries the
 * `sv-calendar-title` hook the heading spec locator resolves through. See
 * `presentation/design/calendar-default-classes.ts`.
 */
export function CalendarViewComponent(props: CalendarViewProps): ReactElement {
  const { events, defaultView = 'month', calendarEvent, calendarInteraction } = props
  const { onEventClick, onAgendaPick } = useEventClicks(calendarEvent, props.select)
  const { open, clickedDate, handleDateClick, closeModal } = useDateClickModal(
    calendarInteraction,
    props.dateField === undefined ? undefined : props.zoneOf?.(props.dateField)
  )
  const { calendarRef, handleDatesSet, toolbar, pageLocale, period } =
    useCalendarToolbar(defaultView)
  const { agenda, phoneToolbar } = usePhoneAgenda(toolbar)
  const lists = useDayLists(props, calendarRef, { locale: pageLocale, ...toolbar.captions })
  const onDatesSet = (arg: DatesSetInfo): void => {
    handleDatesSet(arg)
    lists.closeList()
    props.onDrawn?.(drawnWindow(arg.view.activeStart, arg.view.activeEnd))
  }

  return (
    <div className="w-full">
      <CalendarToolbar
        {...phoneToolbar}
        classes={props.calendarClasses}
      />
      {agenda && (
        <CalendarAgenda
          events={events}
          period={period}
          locale={pageLocale}
          onPick={onAgendaPick}
          more={lists.agendaMore}
        />
      )}
      <CalendarGrid
        view={props}
        calendarRef={calendarRef}
        agenda={agenda}
        pageLocale={pageLocale}
        onDatesSet={onDatesSet}
        onEventClick={onEventClick}
        onDateClick={handleDateClick}
        more={lists.more}
      >
        <CalendarDayList
          list={agenda ? undefined : lists.list}
          {...lists.listProps}
          events={events}
          onPick={onAgendaPick}
        />
      </CalendarGrid>
      <CalendarCreateModal
        open={open}
        tableName={resolveCreateTable(calendarInteraction, props.tableName) ?? ''}
        clickedDate={clickedDate}
        dateField={props.dateField}
        onClose={closeModal}
        openerKey={props.openerKey}
      />
    </div>
  )
}

/**
 * The grid's options read from the calendar's own settings: its classes, the
 * "+N more" of a month cell and of a time grid's day, the order of a day's
 * events, and the drop that saves a moved event.
 */
function useGridOptions(
  view: CalendarViewProps,
  more: Omit<DayMoreHeader, 'frame'>,
  frame: RefObject<HTMLDivElement | null>
) {
  const { tableName, dateField, endDateField, zoneOf, unreadOn, openDay, closeDay, events } = view
  const domClasses = useMemo(
    () => calendarPartOptions(view.calendarClasses),
    [view.calendarClasses]
  )
  const { open, opened, listId, words, reading, loadingText } = more
  const moreLinks = useMemo(
    () => moreLinkOptions(unreadOn, { openDay, closeDay }, words),
    [unreadOn, openDay, closeDay, words]
  )
  // Drawn again when the open list changes: its "+N more" is the expanded one.
  const dayHeader = useMemo(
    () => dayMoreHeader(unreadOn, { open, frame, opened, listId, words, reading, loadingText }),
    [unreadOn, open, frame, opened, listId, words, reading, loadingText]
  )
  // At an equal start and length, the order the server answered: never the title.
  const eventOrder = useMemo(() => answerOrder(events), [events])
  const eventDrop = buildEventDropHandler({ tableName, dateField, endDateField, zoneOf })
  return {
    ...domClasses,
    ...moreLinks,
    ...dayHeader,
    eventOrder,
    editable: Boolean(eventDrop),
    eventDrop,
  }
}

/**
 * The FullCalendar shell. Hidden, and holding no events, while a phone's
 * agenda draws the month: it stays mounted so the toolbar keeps paging the
 * period the agenda lists.
 */
function CalendarGrid({
  view,
  calendarRef,
  agenda,
  pageLocale,
  onDatesSet,
  onEventClick,
  onDateClick,
  more,
  children,
}: {
  readonly view: CalendarViewProps
  readonly calendarRef: RefObject<CalendarRef | null>
  readonly agenda: boolean
  readonly pageLocale: string
  readonly onDatesSet: (arg: DatesSetInfo) => void
  readonly onEventClick: ((info: EventClickInfo) => void) | undefined
  readonly onDateClick: (info: DateClickInfo) => void
  readonly more: Omit<DayMoreHeader, 'frame'>
  readonly children: ReactNode
}): ReactElement {
  // The shell's stylesheet, inserted before it draws; the shell stays mounted under an agenda.
  useInsertionEffect(ensureCalendarStylesheet, [])
  const frame = useRef<HTMLDivElement>(null)
  const options = useGridOptions(view, more, frame)
  return (
    <div
      ref={frame}
      className={agenda ? 'hidden' : 'relative'}
    >
      <FullCalendar
        ref={calendarRef}
        plugins={CALENDAR_PLUGINS}
        {...GRID_GEOMETRY}
        views={CALENDAR_VIEWS}
        initialView={VIEW_TO_FULLCALENDAR[view.defaultView ?? 'month']}
        headerToolbar={false}
        locales={CALENDAR_LOCALES}
        locale={pageLocale}
        datesSet={onDatesSet}
        events={agenda ? NO_EVENTS : (view.events as CalendarEvent[])}
        height="auto"
        firstDay={1}
        nowIndicator={view.calendarInteraction?.showCurrentTimeIndicator !== false}
        {...nowProp(view.pageZone)}
        dayMaxEvents={view.maxEventsPerDay ?? DAY_SHOWN}
        eventMaxStack={EVENT_STACK}
        {...options}
        eventClick={onEventClick}
        dateClick={onDateClick}
        {...slotDurationProp(view.calendarInteraction?.timeSlotInterval)}
        slotHeaderFormat={SLOT_HEADER_FORMAT}
        eventTimeFormat={SLOT_HEADER_FORMAT}
        eventContent={chipContent}
        eventDidMount={nameChip}
      />
      {children}
    </div>
  )
}
