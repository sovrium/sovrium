/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useLayoutEffect, useRef, useState } from 'react'
import { moreName, type MoreWords } from './calendar-day-more'
import { cellDayOf } from './calendar-period'
import { moreCount } from './calendar-unread-days'
import type { MoreLinkInfo } from '@fullcalendar/react'
import type { ReactElement } from 'react'

/**
 * FullCalendar's own "+N more" is a `div` playing a button. In a time grid,
 * where it counts the overlapping events not drawn side by side, it holds a
 * real button instead: the `div` keeps the press (a click on the button
 * reaches it) and gives up its role and its tab stop, so the button is the
 * one control a keyboard and a screen reader meet.
 */
const yieldToButton = (button: HTMLElement | null): void => {
  const link = button?.parentElement?.closest('[aria-haspopup]')
  if (link == null) return
  link.setAttribute('role', 'none')
  link.removeAttribute('tabindex')
  link.removeAttribute('title')
}

/**
 * A month cell's "+N more" in FullCalendar's words (`+3 more`, `+3 de plus`),
 * N counting every event of the day it does not draw: those FullCalendar
 * holds and hides, plus those the server counted and the calendar has not read.
 * Once it knows its day, it names its link with that count and the full day.
 * In a time grid it counts the overlapping events not drawn, as a button.
 */
export function MoreCount({
  info,
  unreadOn,
  words,
}: {
  readonly info: MoreLinkInfo
  readonly unreadOn: (day: string) => number
  readonly words: MoreWords
}): ReactElement {
  const ref = useRef<HTMLElement | null>(null)
  const [day, setDay] = useState<string>()
  const timeGrid = info.view.type.startsWith('timeGrid')
  // The link is told no day: its cell names it.
  useLayoutEffect(() => {
    setDay(cellDayOf(ref.current))
    if (timeGrid) yieldToButton(ref.current)
  }, [timeGrid])
  const count = moreCount(info.num, day === undefined ? 0 : unreadOn(day), info.view.type)
  useLayoutEffect(() => {
    const link = timeGrid ? ref.current : ref.current?.closest('[aria-haspopup]')
    if (day !== undefined) link?.setAttribute('aria-label', moreName(words, count, day))
  }, [day, count, words, timeGrid])
  const text = info.text.replace(/^\+\d+/, `+${count}`)
  const hold = (element: HTMLElement | null): void => {
    ref.current = element
  }
  return timeGrid ? (
    <button
      ref={hold}
      type="button"
      aria-haspopup="dialog"
      className="w-full"
    >
      {text}
    </button>
  ) : (
    <span ref={hold}>{text}</span>
  )
}
