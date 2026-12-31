/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The list a time grid's "+N more" opens (`calendar-day-more.tsx`): the day's
 * events in the server's order, each opening its record as a chip does.
 *
 * It is a non-modal popover, like the month view's own: a dialog named by its
 * heading, the focus moved into it on opening but never trapped there. Escape,
 * a press outside it, or the focus leaving it closes it.
 */

import { useEffect, useRef, type CSSProperties, type ReactElement, type RefObject } from 'react'
import { eventsOnDay } from './calendar-day-events'
import type { OpenedList } from './calendar-day-more'
import type { CalendarEvent } from './record-to-event'

const ITEM_CLASS =
  'fc-event border-border w-full rounded border px-2 py-1 text-left text-xs break-words whitespace-normal'

/** The time an event of the list starts at (`09:00`), empty for a whole day. */
const timeOf = (event: CalendarEvent): string =>
  event.allDay === true || event.start.length <= 10 ? '' : event.start.slice(11, 16)

/** An event's own colours, as its chip carries them. */
const colourOf = (event: CalendarEvent): CSSProperties | undefined =>
  event.color ? { backgroundColor: event.color, color: event.contrastColor } : undefined

/**
 * The day's "+N more" to give the focus back to: the one that opened the list,
 * else the day's current one in this calendar (`frame`, the list's own; its
 * header may have been drawn again meanwhile).
 */
const openerOf = (opener: Element | null, frame: ParentNode, day: string): HTMLElement | null => {
  if (opener instanceof HTMLElement && opener.isConnected) return opener
  const current = frame.querySelector(`[data-date="${day}"] [data-calendar-day-more]`)
  return current instanceof HTMLElement ? current : null
}

/**
 * The day itself in this calendar, once its "+N more" is gone (the day read in
 * full): its column header, given a focus stop of its own when it has none.
 */
const dayOf = (frame: ParentNode, day: string): HTMLElement | null => {
  const header =
    frame.querySelector(`[role="columnheader"][data-date="${day}"]`) ??
    frame.querySelector(`[data-date="${day}"]`)
  if (!(header instanceof HTMLElement)) return null
  if (!header.hasAttribute('tabindex')) header.tabIndex = -1
  return header
}

/**
 * Focuses the list, and closes it on Escape, giving the focus back to its
 * "+N more" (or to the day, once read in full), on a press outside it and its
 * "+N more", or when the focus leaves it. A press on a "+N more" is left to
 * that "+N more", which toggles the list.
 */
function useDismiss(ref: RefObject<HTMLDivElement | null>, day: string, onClose: () => void): void {
  useEffect(() => {
    const list = ref.current
    // The calendar the list belongs to: the frame it is drawn in, beside the grid.
    const frame = list?.parentElement ?? document
    const opener = document.activeElement
    list?.focus()
    // Closed once, whichever way: Escape's focus move must not close it twice.
    let closed = false
    let pressedMore = false
    const close = (): void => {
      if (!closed) onClose()
      closed = true
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      close()
      const back = openerOf(opener, frame, day) ?? dayOf(frame, day)
      back?.focus()
    }
    const onPress = (event: MouseEvent): void => {
      const target = event.target instanceof Element ? event.target : null
      pressedMore = target?.closest('[data-calendar-day-more]') != null
      if (list?.contains(target) !== true && !pressedMore) close()
    }
    const onFocusOut = (event: FocusEvent): void => {
      const next = event.relatedTarget
      if (!pressedMore && !(next instanceof Node && list?.contains(next) === true)) close()
      pressedMore = false
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onPress)
    list?.addEventListener('focusout', onFocusOut)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onPress)
      list?.removeEventListener('focusout', onFocusOut)
    }
  }, [ref, day, onClose])
}

/** One event of the list. */
function DayListItem({
  event,
  onPick,
}: {
  readonly event: CalendarEvent
  readonly onPick: ((event: CalendarEvent) => void) | undefined
}): ReactElement {
  const time = timeOf(event)
  return (
    <li>
      <button
        type="button"
        className={ITEM_CLASS}
        style={colourOf(event)}
        disabled={onPick === undefined}
        onClick={() => onPick?.(event)}
      >
        {time === '' ? event.title : `${time} ${event.title}`}
      </button>
    </li>
  )
}

/** What a day's list shows and says, the open day aside. */
interface DayListProps {
  readonly id: string
  readonly events: readonly CalendarEvent[]
  readonly onPick: ((event: CalendarEvent) => void) | undefined
  readonly onClose: () => void
  /** A further page of the day is on its way: the list is busy and says so. */
  readonly reading: boolean
  readonly loadingText: string
}

/** The day's list, while one is open. Escape, a press outside it, or the focus leaving it, closes it. */
export function CalendarDayList({
  list,
  ...rest
}: DayListProps & { readonly list: OpenedList | undefined }): ReactElement | null {
  return list === undefined ? null : (
    <OpenedDayList
      list={list}
      {...rest}
    />
  )
}

function OpenedDayList({
  list,
  id,
  events,
  onPick,
  onClose,
  reading,
  loadingText,
}: DayListProps & { readonly list: OpenedList }): ReactElement {
  const ref = useRef<HTMLDivElement>(null)
  useDismiss(ref, list.day, onClose)
  return (
    <div
      ref={ref}
      id={id}
      role="dialog"
      aria-labelledby={`${id}-heading`}
      aria-busy={reading || undefined}
      tabIndex={-1}
      className="fc-popover bg-popover text-popover-foreground border-border absolute z-20 flex w-64 flex-col rounded-md border shadow-md outline-none"
      style={list.at}
    >
      <p
        id={`${id}-heading`}
        className="border-border border-b px-3 py-2 text-sm font-medium"
      >
        {list.label}
      </p>
      <ul className="flex max-h-80 flex-col gap-1 overflow-y-auto p-2">
        {eventsOnDay(events, list.day).map((event) => (
          <DayListItem
            key={event.id}
            event={event}
            onPick={onPick}
          />
        ))}
      </ul>
      {reading && <p className="text-muted-foreground px-3 pb-2 text-xs">{loadingText}</p>}
    </div>
  )
}
