/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An iCalendar `RRULE` value (RFC 5545 §3.3.10) read into the parts the
 * expander (`icalendar-recurrence.ts`) reads: `FREQ` daily to yearly,
 * `INTERVAL`, `COUNT`, `UNTIL`, `BYDAY` (ordinals for monthly and yearly
 * rules), `BYMONTHDAY`, `BYMONTH`, `BYSETPOS` (monthly and yearly rules) and
 * `WKST`. A rule carrying any
 * other part, or a list naming more distinct entries than its values allow,
 * is not read: its series is read once.
 */

const DAY_MS = 86_400_000

/** The day number of a UTC date's parts: days since 1970-01-01. */
export const dayNumberOf = (year: number, month: number, day: number): number =>
  Math.floor(Date.UTC(year, month - 1, day) / DAY_MS)

const WEEKDAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const

const FREQUENCIES = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'] as const

/** The rule parts the expander does not read: a series carrying one is read once. */
const UNREAD_PARTS = new Set(['BYYEARDAY', 'BYWEEKNO', 'BYHOUR', 'BYMINUTE'])
const UNREAD_PARTS_MORE = new Set(['BYSECOND', 'RSCALE', 'SKIP'])

export type Frequency = (typeof FREQUENCIES)[number]

/** A weekday of `BYDAY` (0 is Sunday), with its ordinal for a monthly or yearly rule. */
export interface WeekdayRule {
  readonly weekday: number
  readonly ordinal?: number | undefined
}

/** When a series stops: a date, an instant, or a floating wall-clock time. */
export type RuleUntil =
  | { readonly kind: 'day'; readonly day: number }
  | { readonly kind: 'instant'; readonly epochMs: number }
  | { readonly kind: 'wall'; readonly wallMs: number }

/** A rule the expander reads. */
export interface RecurrenceRule {
  readonly freq: Frequency
  readonly interval: number
  readonly count?: number | undefined
  readonly until?: RuleUntil | undefined
  readonly byDay: readonly WeekdayRule[]
  readonly byMonthDay: readonly number[]
  /** Months 1 to 12. */
  readonly byMonth: readonly number[]
  /** Positions within a period's dates, from 1 or from −1 at its end (monthly and yearly rules). */
  readonly bySetPos: readonly number[]
  readonly weekStart: number
}

const UNTIL_DAY = /^(\d{4})(\d{2})(\d{2})$/
const UNTIL_TIME = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/

const parseUntil = (value: string): RuleUntil | undefined => {
  const day = UNTIL_DAY.exec(value)
  if (day !== null) return { kind: 'day', day: dayNumberOf(+day[1]!, +day[2]!, +day[3]!) }
  const time = UNTIL_TIME.exec(value)
  if (time === null) return undefined
  const [, y, mo, d, h, mi, s, z] = time
  const wallMs = Date.UTC(+y!, +mo! - 1, +d!, +h!, +mi!, +s!)
  return z === 'Z' ? { kind: 'instant', epochMs: wallMs } : { kind: 'wall', wallMs }
}

const WEEKDAY_RULE = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/

const parseWeekday = (value: string): WeekdayRule | undefined => {
  const match = WEEKDAY_RULE.exec(value)
  if (match === null) return undefined
  const ordinal = match[1] === undefined ? undefined : Number(match[1])
  if (ordinal !== undefined && (ordinal === 0 || Math.abs(ordinal) > 5)) return undefined
  return { weekday: WEEKDAY_CODES.indexOf(match[2] as (typeof WEEKDAY_CODES)[number]), ordinal }
}

/**
 * The distinct entries of a rule's list, as written. A list naming more
 * distinct entries than its values allow (`1`, `01` and `+1` are three
 * spellings of one day) is written to cost, not to repeat: undefined.
 */
const distinctEntries = (value: string, most: number): readonly string[] | undefined => {
  const texts = [...new Set(value.split(',').map((part) => part.trim().toUpperCase()))]
  return texts.length > most ? undefined : texts
}

/**
 * A list of integers each within `[low, high]` and not zero, deduplicated, or
 * undefined when one is not, or when it names more distinct entries than its
 * values allow.
 */
const parseIntegers = (value: string, low: number, high: number): readonly number[] | undefined => {
  const texts = distinctEntries(value, high - low + 1 - (low <= 0 && high >= 0 ? 1 : 0))
  if (texts === undefined) return undefined
  const numbers = texts.map((part) => (/^[+-]?\d{1,3}$/.test(part) ? Number(part) : NaN))
  return numbers.every((n) => Number.isInteger(n) && n !== 0 && n >= low && n <= high)
    ? [...new Set(numbers)]
    : undefined
}

/** The parts of an `RRULE` value, by upper-cased name. */
const partsOf = (value: string): ReadonlyMap<string, string> =>
  new Map(
    value.split(';').flatMap((part) => {
      const eq = part.indexOf('=')
      return eq <= 0 ? [] : [[part.slice(0, eq).trim().toUpperCase(), part.slice(eq + 1).trim()]]
    })
  )

const isUnread = (parts: ReadonlyMap<string, string>): boolean =>
  [...parts.keys()].some((name) => UNREAD_PARTS.has(name) || UNREAD_PARTS_MORE.has(name))

/** The most distinct `BYDAY` entries: seven weekdays, alone or with an ordinal from −5 to 5. */
const MAX_WEEKDAY_RULES = 77

/**
 * The weekdays of a `BYDAY`, deduplicated, or undefined when one cannot be
 * read or the list names more distinct entries than its values allow.
 */
const weekdaysOf = (value: string | undefined): readonly WeekdayRule[] | undefined => {
  if (value === undefined) return []
  const texts = distinctEntries(value, MAX_WEEKDAY_RULES)
  if (texts === undefined) return undefined
  const days = texts.map((part) => parseWeekday(part))
  if (!days.every((day) => day !== undefined)) return undefined
  const unique = new Map(
    (days as readonly WeekdayRule[]).map((day) => [
      `${String(day.ordinal)}:${String(day.weekday)}`,
      day,
    ])
  )
  return [...unique.values()]
}

const isWhole = (n: number | undefined): boolean =>
  n === undefined || (Number.isInteger(n) && n >= 1)

/** The `COUNT`, `INTERVAL` and `UNTIL` of a rule, or undefined when one cannot be read. */
const boundsOf = (parts: ReadonlyMap<string, string>) => {
  const interval = Number(parts.get('INTERVAL') ?? '1')
  const count = parts.has('COUNT') ? Number(parts.get('COUNT')) : undefined
  const untilText = parts.get('UNTIL')
  const until = untilText === undefined ? undefined : parseUntil(untilText)
  const readable =
    isWhole(interval) && isWhole(count) && (untilText === undefined) === (until === undefined)
  return readable ? { interval, count, until } : undefined
}

/** A list part, `[]` when the rule does not carry it. */
const listOf = (
  text: string | undefined,
  read: (text: string) => readonly number[] | undefined
): readonly number[] | undefined => (text === undefined ? [] : read(text))

/** A rule's lists, or undefined when one cannot be read. */
const listsOf = (parts: ReadonlyMap<string, string>, freq: Frequency) => {
  const byDay = weekdaysOf(parts.get('BYDAY'))
  const byMonthDay = listOf(parts.get('BYMONTHDAY'), (text) => parseIntegers(text, -31, 31))
  const byMonth = listOf(parts.get('BYMONTH'), (text) => parseIntegers(text, 1, 12))
  const bySetPos = listOf(parts.get('BYSETPOS'), (text) => parseIntegers(text, -366, 366))
  if (!byDay || !byMonthDay || !byMonth || !bySetPos) return undefined
  // A position is read within a month or a year only.
  if (bySetPos.length > 0 && freq !== 'MONTHLY' && freq !== 'YEARLY') return undefined
  return { byDay, byMonthDay, byMonth, bySetPos }
}

/**
 * The rule an `RRULE` value states, or `undefined` when it is not one the
 * expander reads (an hourly rule, a part it does not read, a malformed part).
 */
export const parseRecurrenceRule = (value: string): RecurrenceRule | undefined => {
  const parts = partsOf(value)
  const freq = parts.get('FREQ')?.toUpperCase()
  if (!FREQUENCIES.includes(freq as Frequency) || isUnread(parts)) return undefined
  const lists = listsOf(parts, freq as Frequency)
  const bounds = boundsOf(parts)
  const weekStart = parseWeekday(parts.get('WKST')?.toUpperCase() ?? 'MO')
  if (lists === undefined || bounds === undefined) return undefined
  if (weekStart === undefined || weekStart.ordinal !== undefined) return undefined
  return { freq: freq as Frequency, ...bounds, ...lists, weekStart: weekStart.weekday }
}
