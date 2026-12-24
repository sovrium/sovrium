/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The times a `time-picker` offers in its list, computed on the server.
 *
 * Every `minuteStep` minutes from `minTime` to `maxTime`, both included when
 * the step lands on them: 08:00 to 18:00 every 30 minutes is 21 times. The
 * value is always the 24-hour `HH:mm` the field submits; with `timeFormat:
 * 12h` each time also gets its 12-hour reading (`8:00 AM`, `12:00 PM`), the
 * only thing the format changes.
 *
 * Absent bounds are the day's own (00:00 and 23:59), and an absent or unusable
 * step is the schema's documented default of 15 minutes. Bounds that cross
 * (a `maxTime` before `minTime`) offer nothing rather than a wrapped night.
 */

/** The schema's documented default step, in minutes. */
const DEFAULT_MINUTE_STEP = 15

/** The last minute of the day, the bound an absent `maxTime` stands for. */
const LAST_MINUTE = 24 * 60 - 1

/** What the list is computed from: the `time-picker` fields that shape it. */
export interface TimeListInput {
  readonly minTime?: string | undefined
  readonly maxTime?: string | undefined
  readonly minuteStep?: number | undefined
  readonly timeFormat?: string | undefined
}

/** The times offered: their 24-hour values, and their 12-hour readings when asked. */
export interface TimeList {
  readonly times: readonly string[]
  readonly labels?: readonly string[]
}

/** Minutes since midnight of an `HH:mm` time, or `undefined` when it is not one. */
const minutesOf = (time: string | undefined): number | undefined => {
  const match = /^(\d{2}):(\d{2})$/.exec(time ?? '')
  if (match === null) return undefined
  const hours = Number(match[1])
  const minutes = Number(match[2])
  return hours < 24 && minutes < 60 ? hours * 60 + minutes : undefined
}

const twoDigits = (value: number): string => String(value).padStart(2, '0')

/** The 24-hour `HH:mm` of a minute of the day. */
const hhmm = (minute: number): string =>
  `${twoDigits(Math.floor(minute / 60))}:${twoDigits(minute % 60)}`

/** The 12-hour reading of a minute of the day: `8:00 AM`, `12:30 PM`, `12:00 AM`. */
const twelveHour = (minute: number): string => {
  const hours = Math.floor(minute / 60)
  const shown = hours % 12 === 0 ? 12 : hours % 12
  return `${shown}:${twoDigits(minute % 60)} ${hours < 12 ? 'AM' : 'PM'}`
}

/** The step in minutes: a positive whole number, else the default. */
const stepOf = (minuteStep: number | undefined): number =>
  minuteStep !== undefined && Number.isInteger(minuteStep) && minuteStep > 0
    ? minuteStep
    : DEFAULT_MINUTE_STEP

/** The times a `time-picker` lists, in order. */
export const timeListOf = (input: TimeListInput): TimeList => {
  const start = minutesOf(input.minTime) ?? 0
  const end = minutesOf(input.maxTime) ?? LAST_MINUTE
  const step = stepOf(input.minuteStep)
  const minutes =
    end < start
      ? []
      : Array.from({ length: Math.floor((end - start) / step) + 1 }, (_, i) => start + i * step)
  const times = minutes.map(hhmm)
  return input.timeFormat === '12h' ? { times, labels: minutes.map(twelveHour) } : { times }
}
