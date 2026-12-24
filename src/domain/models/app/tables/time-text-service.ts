/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The time of day a clock text names, read the one way both engines store
 * it: `HH:MM:SS`, with a fraction to the millisecond when it has one.
 *
 * Read: `H:MM`, `HH:MM` or `HH:MM:SS`, with an optional fraction, spaces
 * around it trimmed; `24:00` (with nothing after it but zeros) as the end of
 * the day, `24:00:00`, as closing hours write it. A fraction is cut to the
 * millisecond, never rounded into the next second, and written without
 * trailing zeros, as PostgreSQL reads it back.
 *
 * Not read, and never rolled into another minute: an hour past 23 (save
 * `24:00`), a minute or second past 59, a zone or an offset (a time of day has
 * none, and dropping one moves the time), digits alone (`1030`), more than
 * nine fraction digits, and any other text.
 */

/** A clock time as it is typed: `8:05`, `08:05`, `08:05:30`, `08:05:30.5`. */
const CLOCK_TIME_TEXT = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?$/

/** Longer text is never read: no time of day is spelled in more. */
const MAX_TIME_TEXT_LENGTH = 32

const pad2 = (value: number): string => String(value).padStart(2, '0')

/** The fraction cut to the millisecond, without trailing zeros: `.123`, `.5`, or nothing. */
const millisecondsOf = (fraction: string): string => {
  const cut = fraction.slice(0, 3).replace(/0+$/, '')
  return cut === '' ? '' : `.${cut}`
}

/** A clock's parts as written, every missing part read as zero. */
interface WrittenClockTime {
  readonly hours: number
  readonly minutes: number
  readonly seconds: number
  readonly fraction: string
}

/** The end of the day, `24:00:00`, when the clock is exactly `24:00`, else `undefined`. */
const endOfDayOf = (clock: WrittenClockTime): string | undefined =>
  clock.minutes === 0 && clock.seconds === 0 && /^0*$/.test(clock.fraction) ? '24:00:00' : undefined

/** The clock as `HH:MM:SS` when each part names a time of day, else `undefined`. */
const clockTimeOf = (clock: WrittenClockTime): string | undefined => {
  if (clock.minutes > 59 || clock.seconds > 59) return undefined
  if (clock.hours === 24) return endOfDayOf(clock)
  if (clock.hours > 23) return undefined
  return `${pad2(clock.hours)}:${pad2(clock.minutes)}:${pad2(clock.seconds)}${millisecondsOf(clock.fraction)}`
}

/**
 * The time of day `text` names as `HH:MM:SS` (a fraction to the millisecond
 * when it has one), or `undefined` when it names none.
 */
export const clockTimeOfText = (text: string): string | undefined => {
  const trimmed = text.trim()
  if (trimmed.length > MAX_TIME_TEXT_LENGTH) return undefined
  const match = CLOCK_TIME_TEXT.exec(trimmed)
  if (match === null) return undefined
  const [, hours = '', minutes = '', seconds = '00', fraction = ''] = match
  return clockTimeOf({
    hours: Number(hours),
    minutes: Number(minutes),
    seconds: Number(seconds),
    fraction,
  })
}
