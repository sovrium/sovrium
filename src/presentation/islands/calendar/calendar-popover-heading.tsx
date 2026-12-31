/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The heading of a month cell's popover, FullCalendar's list of a day, and
 * what it says about the popover around it, as the week's own list does
 * (`calendar-day-list.tsx`): busy, with a quiet line, while a further page of
 * the day is on its way, and never taller than the window below where it
 * opens, its events scrolling inside it.
 */

import { useEffect, useRef, useState, type ReactElement } from 'react'
import { createPortal } from 'react-dom'

/** The room kept between the popover's foot and the window's, and the least height it keeps. */
const WINDOW_GAP = 8
const LEAST_HEIGHT = 160

/** Holds `popover` inside the window below its top, FullCalendar having placed it. */
const fitWindow = (popover: HTMLElement): void => {
  const room = window.innerHeight - popover.getBoundingClientRect().top - WINDOW_GAP
  popover.style.setProperty('max-height', `${Math.max(LEAST_HEIGHT, room)}px`)
}

export function PopoverHeading({
  text,
  reading,
  loadingText,
}: {
  readonly text: string
  /** A further page of the popover's day is on its way. */
  readonly reading: boolean
  readonly loadingText: string
}): ReactElement {
  const ref = useRef<HTMLSpanElement>(null)
  const [popover, setPopover] = useState<HTMLElement | null>(null)
  useEffect(() => {
    const found = ref.current?.closest('[role="dialog"]')
    if (!(found instanceof HTMLElement)) return undefined
    setPopover(found)
    // After FullCalendar's own placement, which runs once the popover is drawn.
    const frame = requestAnimationFrame(() => fitWindow(found))
    const refit = (): void => fitWindow(found)
    window.addEventListener('resize', refit)
    // A page scrolled moves the popover's top, and with it the room below it.
    window.addEventListener('scroll', refit, { passive: true, capture: true })
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', refit)
      window.removeEventListener('scroll', refit, { capture: true })
    }
  }, [])
  useEffect(() => {
    if (popover === null) return
    if (reading) popover.setAttribute('aria-busy', 'true')
    else popover.removeAttribute('aria-busy')
  }, [popover, reading])
  return (
    <>
      <span ref={ref}>{text}</span>
      {popover !== null &&
        reading &&
        createPortal(
          <p className="text-muted-foreground px-3 pb-2 text-xs">{loadingText}</p>,
          popover
        )}
    </>
  )
}
