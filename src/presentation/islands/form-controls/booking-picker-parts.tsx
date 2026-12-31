/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the slot picker draws: the month grid of days, and the times of the
 * day picked as a radio group. The grid's days are buttons named by their
 * full date; a day with no free time is announced unavailable
 * (`aria-disabled`) and stays readable, at 3:1 or more.
 */

import { useEffect, useMemo, useRef, type ComponentProps, type ReactElement } from 'react'
import { Calendar } from '../parts/day-picker'
import {
  dateLabel,
  dateOf,
  isoOf,
  localeOf,
  say,
  zoneDateOf,
  type PickerSlot,
  type Words,
} from './booking-picker-words'
import type { DayButtonProps } from 'react-day-picker'

const DAY_CLASS =
  'relative flex size-10 min-w-10 items-center justify-center rounded-md text-sm outline-none ' +
  'focus-visible:ring-3 focus-visible:ring-ring aria-disabled:text-muted-foreground ' +
  'aria-disabled:cursor-not-allowed aria-[disabled=true]:hover:bg-transparent hover:bg-muted ' +
  'data-[selected-single=true]:bg-primary data-[selected-single=true]:text-primary-foreground'

/** A day: focusable even when it has no free time, said unavailable rather than removed. */
function DayButton({ day, modifiers, disabled, ...props }: DayButtonProps): ReactElement {
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (modifiers.focused) ref.current?.focus()
  }, [modifiers.focused])
  const unavailable = disabled === true || modifiers.disabled === true
  return (
    <button
      ref={ref}
      {...props}
      data-day={day.isoDate}
      data-selected-single={modifiers.selected === true}
      aria-disabled={unavailable ? true : undefined}
      className={DAY_CLASS}
    />
  )
}

/**
 * The month's name, not a live region: the picker's one polite region is the
 * pick, and a month turned is said by the grid it names.
 */
function CaptionLabel({ children, className }: ComponentProps<'span'>): ReactElement {
  return <span className={className}>{children}</span>
}

const COMPONENTS = { DayButton, CaptionLabel }

/**
 * Seven 40-pixel columns, which fit the 343 pixels a phone leaves between its
 * gutters. An unavailable day is not faded: its muted number alone reads at
 * 3:1 or more, where the shared grid's half opacity would not.
 */
const GRID_CLASSES = {
  root: 'w-full max-w-[343px]',
  month_grid: 'w-full border-collapse',
  weekdays: 'flex justify-between',
  weekday: 'w-10 text-center text-[0.8rem] font-normal text-muted-foreground',
  week: 'mt-1 flex w-full justify-between',
  day: 'size-10 p-0 text-center',
  disabled: 'text-muted-foreground',
}

/** The grid's caption, weekday names and button names, in the page's language. */
const gridText = (words: Words, lang: string) => {
  const caption = new Intl.DateTimeFormat(localeOf(lang), { month: 'long', year: 'numeric' })
  const weekday = new Intl.DateTimeFormat(localeOf(lang), { weekday: 'short' })
  return {
    formatters: {
      formatCaption: (date: Date) => caption.format(date),
      formatWeekdayName: (date: Date) => weekday.format(date),
    },
    labels: {
      labelDayButton: (date: Date) => dateLabel(isoOf(date), lang),
      labelPrevious: () => words['booking.previousMonth'] ?? 'Previous month',
      labelNext: () => words['booking.nextMonth'] ?? 'Next month',
    },
  }
}

/** The month grid: free days pressable, the picked day selected. */
export function MonthGrid(props: {
  readonly words: Words
  readonly lang: string
  readonly month: Date
  readonly zone: string
  /** The server's now, an instant: its date in the zone shown is marked as today. */
  readonly now: string | undefined
  readonly freeDates: ReadonlySet<string>
  /** Whether the month's free times are read: until then no day is said unavailable. */
  readonly ready: boolean
  readonly picked: string | undefined
  readonly onMonth: (month: Date) => void
  readonly onDay: (date: string) => void
}): ReactElement {
  const { words, lang } = props
  const text = useMemo(() => gridText(words, lang), [words, lang])
  const today = useMemo(
    () => (props.now === undefined ? undefined : dateOf(zoneDateOf(props.now, props.zone))),
    [props.now, props.zone]
  )
  return (
    <Calendar
      mode="single"
      month={props.month}
      onMonthChange={props.onMonth}
      {...(today === undefined ? {} : { today })}
      selected={props.picked === undefined ? undefined : dateOf(props.picked)}
      onSelect={(_next: Date | undefined, pressed: Date) => {
        if (!props.ready || props.freeDates.has(isoOf(pressed))) props.onDay(isoOf(pressed))
      }}
      disabled={(date: Date) => props.ready && !props.freeDates.has(isoOf(date))}
      weekStartsOn={1}
      showOutsideDays={false}
      components={COMPONENTS}
      className="w-full max-w-[343px] [--cell-size:2.5rem]"
      classNames={GRID_CLASSES}
      formatters={text.formatters}
      labels={text.labels}
    />
  )
}

const TIME_CLASS =
  'flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-md border border-input ' +
  'bg-background px-3 text-sm text-foreground has-[:checked]:border-primary has-[:checked]:bg-primary ' +
  'has-[:checked]:text-primary-foreground has-[:focus-visible]:outline-2 ' +
  'has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring ' +
  'has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring'

/** The times of one day, a radio group: arrows move between them, the pick is the checked one. */
export function DayTimes(props: {
  readonly words: Words
  readonly lang: string
  /** The day picked, once its month is read; nothing is drawn before. */
  readonly date: string | undefined
  readonly slots: ReadonlyArray<PickerSlot>
  readonly name: string
  readonly zone: string
  readonly picked: string | undefined
  readonly onPick: (slot: PickerSlot) => void
}): ReactElement | undefined {
  const { words, slots } = props
  if (props.date === undefined) return undefined
  const date = dateLabel(props.date, props.lang)
  const twice = (slot: PickerSlot) => slots.filter((other) => other.time === slot.time).length > 1
  if (slots.length === 0)
    return <p className="text-muted-foreground text-sm">{say(words, 'booking.noTimeOnDay')}</p>
  return (
    <div
      role="radiogroup"
      aria-label={say(words, 'booking.timesOn', { date })}
      className="flex flex-col gap-2"
    >
      {slots.map((slot) => (
        <label
          key={slot.start}
          className={TIME_CLASS}
        >
          <input
            type="radio"
            className="accent-current"
            name={props.name}
            value={JSON.stringify({ start: slot.start, timezone: props.zone })}
            checked={props.picked === slot.start}
            onChange={() => props.onPick(slot)}
            aria-label={
              twice(slot)
                ? say(words, 'booking.timeNameWithOffset', {
                    date,
                    time: slot.time,
                    offset: `UTC${slot.offset}`,
                  })
                : say(words, 'booking.timeName', { date, time: slot.time })
            }
          />
          {slot.time}
        </label>
      ))}
    </div>
  )
}
