/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** What the picker says around the grid: its loading states, the zone, the pick, a refusal. */

import { useEffect, useRef, type ReactElement } from 'react'
import {
  dateLabel,
  durationOf,
  offsetAt,
  say,
  type PickerSlot,
  type Words,
} from './booking-picker-words'

/** What the picker says beside its controls: shadcn's field description. */
export const NOTE_CLASS = 'text-muted-foreground text-sm'

/** Whether two dates fall in the same month. */
const sameMonth = (one: Date, two: Date): boolean =>
  one.getFullYear() === two.getFullYear() && one.getMonth() === two.getMonth()

/**
 * The month's read: loading, failed (with a retry), or empty, with « Go to
 * the next free day » when the picker can look for one. When the page says
 * no time is free in the next three months, the month it opens on says
 * nothing more, and no button is drawn.
 */
export function LoadState(props: {
  readonly words: Words
  readonly lang: string
  readonly load: 'loading' | 'ready' | 'failed'
  readonly slots: readonly PickerSlot[]
  readonly month: Date
  readonly retry: () => void
  readonly next: (() => void) | undefined
  readonly noneSoon: boolean
  readonly opening: Date
}): ReactElement | undefined {
  const { words } = props
  if (props.load === 'loading') return <p className={NOTE_CLASS}>{say(words, 'booking.loading')}</p>
  if (props.load === 'failed')
    return (
      <p className={NOTE_CLASS}>
        {say(words, 'booking.loadFailed')}{' '}
        <ActionButton
          size="sm"
          label={say(words, 'booking.retry')}
          onPress={props.retry}
        />
      </p>
    )
  if (props.slots.length > 0 || (props.noneSoon && sameMonth(props.month, props.opening)))
    return undefined
  const month = props.month.toLocaleDateString(props.lang, { month: 'long', year: 'numeric' })
  return (
    <>
      <p className={NOTE_CLASS}>{say(words, 'booking.noTimeInMonth', { month })}</p>
      {props.next !== undefined && !props.noneSoon && (
        <ActionButton
          label={say(words, 'booking.nextFreeDay')}
          onPress={props.next}
        />
      )}
    </>
  )
}

/**
 * The zone the times are shown in, and its offset at the first slot shown;
 * in a month with no slot, its offset at the month's first date.
 */
export function ZoneLine(props: {
  readonly words: Words
  readonly zone: string
  readonly month: Date
  readonly offset: string | undefined
}): ReactElement {
  const offset = props.offset ?? offsetAt(props.zone, props.month)
  return (
    <p className={NOTE_CLASS}>
      {say(props.words, 'booking.timesShownIn', { zone: props.zone, offset: `UTC${offset}` })}
    </p>
  )
}

/** The select changing the zone the times are shown in. */
export function ZoneChoice(props: {
  readonly words: Words
  readonly zone: string
  readonly zones: readonly string[]
  readonly onZone: (zone: string) => void
}): ReactElement {
  const { words, zone } = props
  return (
    <select
      aria-label={say(words, 'booking.changeZone')}
      value={zone}
      onChange={(event) => props.onZone(event.target.value)}
      className="border-input bg-background h-9 w-full rounded-md border px-2 text-sm"
    >
      {props.zones.map((candidate) => (
        <option
          key={candidate}
          value={candidate}
        >
          {candidate}
        </option>
      ))}
    </select>
  )
}

/** The pick, said politely; and, sent without one, what is missing. */
export function PickSaid(props: {
  readonly words: Words
  readonly lang: string
  readonly picked: PickerSlot | undefined
  readonly missing: boolean
  readonly label: string
}): ReactElement {
  const { words, picked } = props
  return (
    <>
      <div
        aria-live="polite"
        className={NOTE_CLASS}
      >
        {picked === undefined
          ? ''
          : say(words, 'booking.picked', {
              date: dateLabel(picked.date, props.lang),
              time: picked.time,
              duration: durationOf(words, picked),
            })}
      </div>
      {props.missing && (
        <RefusalNotice text={say(words, 'booking.chooseTimeNamed', { label: props.label })} />
      )}
    </>
  )
}

/** What a move answered, said politely: the time was taken meanwhile. */
export function StatusNote(props: { readonly text: string }): ReactElement {
  return (
    <p
      role="status"
      className={NOTE_CLASS}
    >
      {props.text}
    </p>
  )
}

/**
 * shadcn base-nova's button, its classes written here rather than imported:
 * the shared recipe would add a file to the island's lazy closure.
 */
const BUTTON_BASE =
  'group/button inline-flex shrink-0 items-center justify-center rounded-lg border bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50'
const BUTTON_PRIMARY = 'border-transparent bg-primary text-primary-foreground hover:bg-primary/80'
const BUTTON_OUTLINE =
  'border-border bg-background hover:bg-muted hover:text-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50'
const BUTTON_SIZE = {
  default: 'h-8 gap-1.5 px-2.5',
  sm: 'h-7 gap-1 rounded-[min(var(--radius-md),12px)] px-2.5 text-[0.8rem]',
} as const

/** One of the picker's own buttons: open it, post the move, look ahead, or read again. */
export function ActionButton(props: {
  readonly label: string
  readonly primary?: boolean
  readonly size?: keyof typeof BUTTON_SIZE
  readonly onPress: () => void
}): ReactElement {
  const size = props.size ?? 'default'
  return (
    <button
      type="button"
      data-slot="button"
      data-variant={props.primary === true ? 'default' : 'outline'}
      data-size={size}
      className={`${BUTTON_BASE} ${props.primary === true ? BUTTON_PRIMARY : BUTTON_OUTLINE} ${BUTTON_SIZE[size]}`}
      onClick={props.onPress}
    >
      {props.label}
    </button>
  )
}

/** A refusal the picker draws itself (a time taken, or none chosen): given the focus. */
export function RefusalNotice(props: { readonly text: string }): ReactElement {
  const ref = useRef<HTMLParagraphElement>(null)
  // After the form's runtime has put the focus back on its button.
  useEffect(() => {
    const frame = requestAnimationFrame(() => ref.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [])
  return (
    <p
      ref={ref}
      tabIndex={-1}
      role="alert"
      className="text-destructive text-sm font-medium"
    >
      {props.text}
    </p>
  )
}

/** What the picker says above itself: a time taken at submit, or no free time soon. */
export function PickerNotices(props: {
  readonly words: Words
  readonly taken: boolean
  readonly noneSoon: boolean
}): ReactElement {
  return (
    <>
      {props.taken && <RefusalNotice text={say(props.words, 'booking.slotTaken')} />}
      {props.noneSoon && <p className={NOTE_CLASS}>{say(props.words, 'booking.noTimeSoon')}</p>}
    </>
  )
}
