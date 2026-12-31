/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A day's "+N more" in a week or a day view, and the continuation of its list.
 *
 * A time grid draws every event it holds in its slot, but one answer carries
 * at most a bounded number of events per day: a day holding more shows, under
 * its column's date, a "+N more" counting the events not drawn, which opens
 * the day's list (`calendar-day-list.tsx`). The list reads the rest a page at
 * a time as the reader scrolls to its end; the same continuation follows a
 * month cell's popover.
 */

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
  type CSSProperties,
  type ReactElement,
  type RefObject,
} from 'react'
import { fullDay, localDay } from './calendar-period'
import { PopoverHeading } from './calendar-popover-heading'
import { dayMoreCount } from './calendar-unread-days'
import type { AgendaMore } from './calendar-agenda'
import type { DayContinuation } from './use-calendar-records'
import type { CalendarRef, DayHeaderInfo } from '@fullcalendar/react'

/** The day whose list is open: its label (the full day), and where under the header it opens. */
export interface OpenedList {
  readonly day: string
  readonly label: string
  readonly at: CSSProperties
}

/** The words a "+N more" is named with, in the page's language (`calendar-captions.ts`). */
export interface MoreWords {
  readonly locale: string
  readonly moreEvents: (count: number, day: string) => string
}

/** A "+N more"'s name: `140 more events on Friday, December 11`. */
export const moreName = (words: MoreWords, count: number, day: string): string =>
  words.moreEvents(count, fullDay(day, words.locale))

/** "+N more" in the words of FullCalendar's locale (`moreLinkText`: `more`, `en plus`). */
export const moreText = (word: unknown, count: number): string =>
  typeof word === 'function'
    ? String((word as (n: number) => unknown)(count))
    : `+${count} ${typeof word === 'string' ? word : 'more'}`

/** Where the list opens: under the header cell holding `trigger`, inside `frame`. */
const placeUnder = (trigger: HTMLElement, frame: HTMLElement | null): CSSProperties => {
  const cell = (trigger.closest('[data-date]') ?? trigger).getBoundingClientRect()
  const box = frame?.getBoundingClientRect()
  const left = Math.max(0, cell.left - (box?.left ?? 0))
  return {
    top: cell.bottom - (box?.top ?? 0),
    left: Math.min(left, Math.max(0, (box?.width ?? 0) - 256)),
  }
}

/**
 * FullCalendar hides a header's drawn date from assistive technology, its
 * column header already naming the day; the "+N more" drawn beside it must
 * not be hidden with it, so only the date stays hidden. Only a wrapper inside
 * the header cell is unhidden (never an ancestor a modal hid), and it is hidden
 * again when the "+N more" leaves, FullCalendar's own date then drawn in it.
 */
const unhideHeader = (content: HTMLElement | null): (() => void) | undefined => {
  const hidden = content?.parentElement?.closest('[aria-hidden="true"]')
  const cell = content?.closest('[role="columnheader"]')
  if (hidden == null || cell == null || !cell.contains(hidden)) return undefined
  hidden.removeAttribute('aria-hidden')
  return () => hidden.setAttribute('aria-hidden', 'true')
}

/** What a time grid's "+N more" opens, and what it says about it. */
export interface DayMoreHeader {
  readonly open: (list: OpenedList) => void
  readonly frame: { readonly current: HTMLElement | null }
  /** The list open now, if any: its own day's "+N more" is the expanded one. */
  readonly opened: OpenedList | undefined
  readonly listId: string
  readonly words: MoreWords
  /** The day a further page is on its way for, if any: a month popover of it is busy. */
  readonly reading: string | undefined
  readonly loadingText: string
}

/** A "+N more"'s visible words: its count, then the words a narrow header leaves out. */
const moreWordsShown = (text: string): ReactElement => {
  const [, figure = text, rest = ''] = /^(\+\d+)(.*)$/su.exec(text) ?? []
  return (
    <>
      {figure}
      {rest !== '' && <span data-calendar-day-more-words="">{rest}</span>}
    </>
  )
}

/**
 * The `dayHeaderContent` of a time grid counting days it has not read whole:
 * the date, then the day's "+N more" when it holds more than it draws, named
 * with its count and its full day, and expanded while its own list is open.
 */
export const dayMoreHeader = (
  unreadOn: ((day: string) => number) | undefined,
  { open, frame, opened, listId, words, reading, loadingText }: DayMoreHeader
): { readonly dayHeaderContent?: (info: DayHeaderInfo) => ReactElement | true } =>
  unreadOn === undefined
    ? {}
    : {
        dayHeaderContent: (info) => {
          const day = localDay(info.date)
          if (info.inPopover)
            return (
              <PopoverHeading
                text={info.text}
                reading={reading === day}
                loadingText={loadingText}
              />
            )
          const count = dayMoreCount(unreadOn(day), info.view.type)
          if (count === 0) return true
          const expanded = opened?.day === day
          return (
            <span
              ref={unhideHeader}
              className="flex flex-col items-center gap-0.5"
            >
              <span aria-hidden="true">{info.text}</span>
              <button
                type="button"
                data-calendar-day-more=""
                aria-haspopup="dialog"
                aria-expanded={expanded}
                aria-controls={expanded ? listId : undefined}
                aria-label={moreName(words, count, day)}
                className="fc-more-link text-primary text-xs underline-offset-2 hover:underline"
                onClick={(event) =>
                  open({
                    day,
                    label: fullDay(day, words.locale),
                    at: placeUnder(event.currentTarget, frame.current),
                  })
                }
              >
                {moreWordsShown(moreText(info.view.getOption('moreLinkText'), count))}
              </button>
            </span>
          )
        },
      }

/**
 * Reads an opened day's next page when the reader has scrolled its list, ours
 * or a month cell's popover, to its last event.
 */
export function useListContinuation(continuation: DayContinuation | undefined): void {
  const hasMore = continuation?.hasMore === true
  const loadMore = continuation?.loadMore
  useEffect(() => {
    if (!hasMore || loadMore === undefined) return undefined
    const onScroll = (): void => {
      const listed = document.querySelectorAll('.fc-popover .fc-event')
      const last = listed[listed.length - 1]
      const popover = last?.closest('.fc-popover')
      if (last === undefined || popover === null || popover === undefined) return
      const bottom = Math.min(window.innerHeight, popover.getBoundingClientRect().bottom)
      if (last.getBoundingClientRect().top < bottom) loadMore()
    }
    document.addEventListener('scroll', onScroll, { capture: true, passive: true })
    return () => document.removeEventListener('scroll', onScroll, { capture: true })
  }, [hasMore, loadMore])
}

/** The days a calendar has not read whole: the list one opened, and the agenda's "+N more". */
export interface DayLists {
  readonly list: OpenedList | undefined
  /** What a time grid's "+N more" opens and says (`dayMoreHeader`), the frame aside. */
  readonly more: Omit<DayMoreHeader, 'frame'>
  /** The open list's own: its id, whether a page of its day is on its way, its words. */
  readonly listProps: {
    readonly id: string
    readonly reading: boolean
    readonly loadingText: string
    readonly onClose: () => void
  }
  readonly closeList: () => void
  readonly agendaMore: AgendaMore
}

/**
 * Holds the day list a time grid's "+N more" opened (pressing it again closes
 * it), reads that day on as it scrolls and stops when it closes, and gives a
 * phone's agenda its "+N more", which reads a day on a page per press.
 */
export function useDayLists(
  source: {
    readonly openDay?: ((day: string) => void) | undefined
    readonly closeDay?: ((day?: string) => void) | undefined
    readonly unreadOn?: ((day: string) => number) | undefined
    readonly continuation?: DayContinuation | undefined
  },
  calendarRef: RefObject<CalendarRef | null>,
  { locale, moreEvents, loadingMore }: MoreWords & { readonly loadingMore: string }
): DayLists {
  const { openDay, closeDay, unreadOn, continuation } = source
  const [list, setList] = useState<OpenedList>()
  const listId = useId()
  const closeList = useCallback(() => {
    setList(undefined)
    closeDay?.()
  }, [closeDay])
  const openList = useCallback(
    (opened: OpenedList) => {
      if (list?.day === opened.day) return closeList()
      setList(opened)
      return openDay?.(opened.day)
    },
    [list, openDay, closeList]
  )
  useListContinuation(continuation)
  const words = useMemo<MoreWords>(() => ({ locale, moreEvents }), [locale, moreEvents])
  const readingDay = continuation?.reading === true ? continuation.day : undefined
  const more = useMemo(
    () => ({
      open: openList,
      opened: list,
      listId,
      words,
      reading: readingDay,
      loadingText: loadingMore,
    }),
    [openList, list, listId, words, readingDay, loadingMore]
  )
  const reading = readingDay !== undefined && readingDay === list?.day
  const listProps = { id: listId, reading, loadingText: loadingMore, onClose: closeList }
  const agendaMore = useMemo<AgendaMore>(
    () => ({
      unreadOn,
      read: (day) => (continuation?.day === day ? continuation.loadMore() : openDay?.(day)),
      text: (count) =>
        moreText(calendarRef.current?.getApi().view.getOption('moreLinkText'), count),
    }),
    [unreadOn, continuation, openDay, calendarRef]
  )
  return { list, more, listProps, closeList, agendaMore }
}
