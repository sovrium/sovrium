/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The pieces of a busy-times read (`icalendar-busy.ts`): its bounds, the
 * wall clocks of the zones a feed names, and one component read as the
 * times it blocks. A component reaches here holding only the properties the
 * walk keeps (times, status, transparency, uid, rule), never its text.
 */

import { DateTime, Option } from 'effect'
import { shiftDay, type IcsTime } from './icalendar'
import { parseIcsDuration, parseTime, type ContentLine } from './icalendar-reader'
import { zoneReading, type ZoneReading } from './icalendar-zones'

/** The bounds of one read, each a count. */
export interface BusyReadBounds {
  /** Content lines once unfolded; more fails the read. */
  readonly maxLines: number
  /** Characters of one content line; a longer line is skipped unread. */
  readonly maxLineLength: number
  /** `VEVENT` and `VFREEBUSY` components, changed occurrences counted; more fails the read. */
  readonly maxComponents: number
  /**
   * Date and time values parsed: each `DTSTART`, `DTEND` and `RECURRENCE-ID`,
   * each value of an `EXDATE` or `RDATE` list, each `FREEBUSY` period; more
   * fails the read.
   */
  readonly maxValues: number
  /**
   * Candidate dates the recurrence expander generates across the feed (a
   * period that yields none counts one); more fails the read.
   */
  readonly maxRuleSteps: number
  /** Candidate dates one series may generate; past it that series is read once. */
  readonly maxSeriesSteps: number
  /** Busy intervals kept; more fails the read. */
  readonly maxIntervals: number
}

export const BUSY_READ_BOUNDS: BusyReadBounds = {
  maxLines: 250_000,
  maxLineLength: 16_384,
  maxComponents: 20_000,
  maxValues: 250_000,
  maxRuleSteps: 200_000,
  maxSeriesSteps: 20_000,
  maxIntervals: 50_000,
}

/** One busy time, in epoch milliseconds, its end exclusive. */
export interface BusyInterval {
  readonly start: number
  readonly end: number
}

/** Why a feed's busy times could not be read. */
export type BusyReadFailure =
  | 'not-a-calendar'
  | 'too-many-lines'
  | 'too-many-components'
  | 'too-many-dates'
  | 'too-many-busy-times'

/** A component as the walk kept it: its kind and its kept properties. */
export interface BusyComponent {
  readonly kind: string
  readonly lines: readonly ContentLine[]
}

// ── Zones ──────────────────────────────────────────────────────────────────

/** A zone's wall clock: the instant a wall time names, and the wall time of an instant. */
export interface ZoneClock {
  readonly toEpoch: (wallMs: number) => number
  readonly toWall: (epochMs: number) => number
}

const UTC_CLOCK: ZoneClock = { toEpoch: (wallMs) => wallMs, toWall: (epochMs) => epochMs }

/**
 * The clock of a named zone, by the compatible rule: a wall time the clocks
 * skip is read one gap later, one they show twice is its first occurrence.
 * An unknown name reads as UTC (the reader never hands one here).
 */
export const clockOf = (name: string): ZoneClock => {
  const zone = Option.getOrUndefined(DateTime.zoneMakeNamed(name))
  if (zone === undefined || name === 'UTC') return UTC_CLOCK
  return {
    toEpoch: (wallMs) =>
      DateTime.toEpochMillis(
        DateTime.makeZonedUnsafe(DateTime.toPartsUtc(DateTime.makeUnsafe(wallMs)), {
          timeZone: zone,
          adjustForTimeZone: true,
          disambiguation: 'compatible',
        })
      ),
    toWall: (epochMs) => {
      const p = DateTime.toParts(DateTime.makeZonedUnsafe(epochMs, { timeZone: zone }))
      return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, p.millisecond)
    },
  }
}

/** The clock of a zone a read meets, each zone's built once. */
export type Clocks = (zone: string) => ZoneClock

export const clocksFor = (zones: readonly string[]): Clocks => {
  const built = new Map([...new Set(zones)].map((zone) => [zone, clockOf(zone)] as const))
  return (zone) => built.get(zone) ?? clockOf(zone)
}

/** The instant a time starts at: a date at midnight in the host's zone. */
export const instantOf = (time: IcsTime, clocks: Clocks, hostZone: string): number =>
  time.kind === 'date-time'
    ? time.epochMs
    : clocks(hostZone).toEpoch(Date.parse(`${time.date}T00:00:00Z`))

// ── Events ─────────────────────────────────────────────────────────────────

/** One `VEVENT` as the busy read needs it. */
export interface BusyEvent {
  readonly uid: string | undefined
  readonly recurrenceId: IcsTime | undefined
  readonly start: IcsTime
  readonly end: IcsTime | undefined
  readonly blocks: boolean
  readonly rule: string | undefined
  readonly exdates: readonly IcsTime[]
  readonly rdates: readonly { readonly start: IcsTime; readonly end?: IcsTime | undefined }[]
}

const firstOf = (lines: readonly ContentLine[], name: string): ContentLine | undefined =>
  lines.find((line) => line.name === name)

/** Whether a component's status, transparency and Outlook status make it busy. */
export const blocksTime = (lines: readonly ContentLine[]): boolean => {
  const word = (name: string) => firstOf(lines, name)?.value.trim().toUpperCase()
  return (
    word('STATUS') !== 'CANCELLED' &&
    word('TRANSP') !== 'TRANSPARENT' &&
    word('X-MICROSOFT-CDO-BUSYSTATUS') !== 'FREE'
  )
}

/** The values of a multi-valued time property, every line of it, read in `zone` when floating. */
const timesOf = (
  lines: readonly ContentLine[],
  name: string,
  zone: string,
  reading: ZoneReading
): readonly IcsTime[] =>
  lines
    .filter((line) => line.name === name)
    .flatMap((line) =>
      line.value.split(',').flatMap((value) => {
        const time = parseTime({ ...line, value }, zone, reading)
        return time === undefined ? [] : [time]
      })
    )

/** A `start/end` or `start/duration` period, or a lone time, of an `RDATE` or a `FREEBUSY`. */
export const periodOf = (
  line: ContentLine,
  value: string,
  zone: string,
  reading: ZoneReading
): { readonly start: IcsTime; readonly end?: IcsTime | undefined } | undefined => {
  const [from, to] = value.split('/')
  const start = parseTime({ ...line, value: from ?? '' }, zone, reading)
  if (start === undefined) return undefined
  if (to === undefined) return { start }
  const seconds = /^[+-]?P/.test(to) ? parseIcsDuration(to) : undefined
  if (seconds !== undefined && start.kind === 'date-time') {
    return { start, end: { ...start, epochMs: start.epochMs + seconds * 1000 } }
  }
  const end = parseTime({ ...line, value: to }, zone, reading)
  return end === undefined ? undefined : { start, end }
}

const periodsOf = (
  lines: readonly ContentLine[],
  name: string,
  zone: string,
  reading: ZoneReading
) =>
  lines
    .filter((line) => line.name === name)
    .flatMap((line) =>
      line.value.split(',').flatMap((value) => {
        const period = periodOf(line, value.trim(), zone, reading)
        return period === undefined ? [] : [period]
      })
    )

/** The end of an event: `DTEND`, else `DTSTART` plus `DURATION`, else a day or none; `false` when unreadable. */
const endOf = (
  lines: readonly ContentLine[],
  start: IcsTime,
  zone: string,
  reading: ZoneReading
) => {
  const endLine = firstOf(lines, 'DTEND')
  if (endLine !== undefined) return parseTime(endLine, zone, reading) ?? false
  const durationLine = firstOf(lines, 'DURATION')
  const seconds = durationLine === undefined ? undefined : parseIcsDuration(durationLine.value)
  if (durationLine !== undefined && seconds === undefined) return false
  if (start.kind === 'date') {
    const days = seconds === undefined ? 1 : Math.max(1, Math.floor(seconds / 86_400))
    return { kind: 'date', date: shiftDay(start.date, days) } satisfies IcsTime
  }
  return seconds === undefined ? undefined : { ...start, epochMs: start.epochMs + seconds * 1000 }
}

/**
 * One `VEVENT`, or `undefined` when its start, end or duration cannot be
 * read. `zone` is the host's, which a floating time is read in.
 */
export const readBusyEvent = (
  lines: readonly ContentLine[],
  zone: string,
  reading: ZoneReading = zoneReading()
): BusyEvent | undefined => {
  const core = readBusyEventCore(lines, zone, reading)
  return core === undefined
    ? undefined
    : {
        ...core,
        exdates: timesOf(lines, 'EXDATE', zone, reading),
        rdates: periodsOf(lines, 'RDATE', zone, reading),
      }
}

/**
 * One `VEVENT`'s own times, status and rule, its `EXDATE` and `RDATE` lists
 * left empty for the caller to read a chunk at a time; `undefined` when its
 * start, end or duration cannot be read.
 */
export const readBusyEventCore = (
  lines: readonly ContentLine[],
  zone: string,
  reading: ZoneReading = zoneReading()
): BusyEvent | undefined => {
  const startLine = firstOf(lines, 'DTSTART')
  const start = startLine === undefined ? undefined : parseTime(startLine, zone, reading)
  if (start === undefined) return undefined
  const end = endOf(lines, start, zone, reading)
  if (end === false) return undefined
  const recurrenceLine = firstOf(lines, 'RECURRENCE-ID')
  return {
    uid: firstOf(lines, 'UID')?.value.trim(),
    recurrenceId:
      recurrenceLine === undefined ? undefined : parseTime(recurrenceLine, zone, reading),
    start,
    end,
    blocks: blocksTime(lines),
    rule: firstOf(lines, 'RRULE')?.value.trim(),
    exdates: [],
    rdates: [],
  }
}

/** The busy periods of one `VFREEBUSY`: each `FREEBUSY` period whose type is not `FREE`. */
export const freeBusyPeriods = (
  lines: readonly ContentLine[],
  zone: string,
  reading: ZoneReading = zoneReading()
): readonly { readonly start: IcsTime; readonly end: IcsTime }[] =>
  lines
    .filter(
      (line) =>
        line.name === 'FREEBUSY' && (line.params['FBTYPE'] ?? 'BUSY').toUpperCase() !== 'FREE'
    )
    .flatMap((line) =>
      line.value.split(',').flatMap((value) => {
        const period = periodOf(line, value.trim(), zone, reading)
        return period?.end === undefined ? [] : [{ start: period.start, end: period.end }]
      })
    )
