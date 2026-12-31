/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Cron, Result } from 'effect'

/**
 * A schedule in plain English, translated into the cron expression it means.
 *
 * A cron trigger's `expression` takes a cron expression or a phrase from a
 * fixed English grammar, read without regard to case or spacing:
 *
 * | Phrase                                       | Cron              |
 * | -------------------------------------------- | ----------------- |
 * | `every 30 seconds`, `every second`           | `*\/30 * * * * *` |
 * | `every 15 minutes`, `every minute`           | `*\/15 * * * *`   |
 * | `every 2 hours`, `every hour`                | `0 *\/2 * * *`    |
 * | `every day at 18:00`                         | `0 18 * * *`      |
 * | `every weekday at 9:30am`                    | `30 9 * * 1-5`    |
 * | `every weekend day at 10:00`                 | `0 10 * * 0,6`    |
 * | `every monday, wednesday and friday at 8:00` | `0 8 * * 1,3,5`   |
 * | `on the 1st of every month at 07:00`         | `0 7 1 * *`       |
 *
 * A count must divide its unit, because cron restarts a count at the top of
 * its unit (`every 7 minutes` would run at :56 and again at :00): 1, 2, 3, 4,
 * 5, 6, 10, 12, 15, 20 or 30 seconds or minutes, and 1, 2, 3, 4, 6, 8 or 12
 * hours. Any other count is refused, naming the nearest counts that work. A
 * time is `H:MM` on the 24-hour
 * clock, or `H[:MM]am` / `pm`. Anything else is refused, never guessed: no
 * other language, no "every other day", no "last day of the month".
 *
 * The phrase is read word by word, once, after a length check that refuses
 * anything over {@link MAX_PHRASE_LENGTH} characters before reading it: the
 * cost is linear in the phrase, and no pattern here repeats a repetition.
 * Pure.
 */

/** The longest phrase read; a longer text is refused before it is read. */
export const MAX_PHRASE_LENGTH = 200

/** Two phrases the grammar takes, quoted in every refusal. */
const EXAMPLES = '"every 15 minutes" or "every weekday at 9:30am"'

/** The answer of the translator: the cron expression, or why the phrase is refused. */
export type SchedulePhrase =
  { readonly ok: true; readonly cron: string } | { readonly ok: false; readonly reason: string }

const refused = (phrase: string, why: string): SchedulePhrase => ({
  ok: false,
  reason: `"${phrase}" ${why}. Write a schedule such as ${EXAMPLES}, or a cron expression such as "0 9 * * 1-5".`,
})

/** The hour offered beside days said with no time. */
const USUAL_TIME = 'at 9:00'

const NOT_A_SCHEDULE = 'is neither a cron expression nor a schedule in words'

const DAYS: Readonly<Record<string, number>> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
}

/** A whole number written with one or two digits, or `undefined`. */
const smallNumber = (word: string | undefined): number | undefined =>
  word !== undefined && /^\d{1,2}$/.test(word) ? Number(word) : undefined

/** The counts that divide a minute or an hour: 60's divisors below 60. */
const SIXTIETHS: readonly number[] = [1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30]

/** The units a count may step, the counts that divide them, and their cron. */
const UNITS: Readonly<
  Record<
    string,
    {
      readonly counts: readonly number[]
      readonly whole: string
      readonly cron: (n: number) => string
    }
  >
> = {
  second: {
    counts: SIXTIETHS,
    whole: 'a minute',
    cron: (n) => (n === 1 ? '* * * * * *' : `*/${String(n)} * * * * *`),
  },
  minute: {
    counts: SIXTIETHS,
    whole: 'an hour',
    cron: (n) => (n === 1 ? '* * * * *' : `*/${String(n)} * * * *`),
  },
  hour: {
    counts: [1, 2, 3, 4, 6, 8, 12],
    whole: 'a day',
    cron: (n) => (n === 1 ? '0 * * * *' : `0 */${String(n)} * * *`),
  },
}

/** `every <n> <units>`, or `every <unit>` for one. */
const countPhrase = (count: number, unit: string): string =>
  count === 1 ? `every ${unit}` : `every ${String(count)} ${unit}s`

/** The counts that work nearest `count`: the one below and the one above, when they exist. */
const nearestCounts = (count: number, counts: readonly number[]): readonly number[] => {
  const below = counts.filter((candidate) => candidate < count).at(-1)
  const above = counts.find((candidate) => candidate > count)
  return [below, above].filter((candidate): candidate is number => candidate !== undefined)
}

/** Why a count that does not divide its unit is refused, naming the nearest counts that work. */
const countRefusal = (count: number, unit: string, spec: (typeof UNITS)[string]): string => {
  const nearest = nearestCounts(count, spec.counts)
    .map((candidate) => `"${countPhrase(candidate, unit)}"`)
    .join(' or ')
  return `does not divide ${spec.whole}, and cron restarts a count at the top of its unit: ${unit}s count by ${spec.counts.join(', ')}; the nearest that work are ${nearest}`
}

/** The unit a word names, singular or plural (`minute`, `minutes`), or `undefined`. */
const unitOf = (word: string | undefined): string | undefined => {
  if (word === undefined) return undefined
  const singular = word.endsWith('s') ? word.slice(0, -1) : word
  return Object.hasOwn(UNITS, singular) ? singular : undefined
}

/** The count and the unit of `every <unit>` or `every <n> <units>`, or `undefined`. */
const countAndUnit = (
  words: readonly string[]
): { readonly count: number | undefined; readonly unit: string | undefined } | undefined => {
  if (words.length === 1) return { count: 1, unit: unitOf(words[0]) }
  return words.length === 2 ? { count: smallNumber(words[0]), unit: unitOf(words[1]) } : undefined
}

/** `every <unit>` or `every <n> <units>`: the cron, or why the count is refused. */
const everyCount = (phrase: string, words: readonly string[]): SchedulePhrase | undefined => {
  const parsed = countAndUnit(words)
  const spec = parsed?.unit === undefined ? undefined : UNITS[parsed.unit]
  if (parsed?.count === undefined || spec === undefined) return undefined
  if (!spec.counts.includes(parsed.count)) {
    return refused(phrase, countRefusal(parsed.count, parsed.unit ?? '', spec))
  }
  return { ok: true, cron: spec.cron(parsed.count) }
}

/** Two digits of a minute, 00 to 59, or `undefined`. */
const minuteOf = (text: string): number | undefined =>
  /^\d\d$/.test(text) && Number(text) <= 59 ? Number(text) : undefined

/** A time word without its meridiem: the hour, the minute, and whether the minute was written. */
const clockOf = (
  clock: string
): { readonly hour: number; readonly minute: number; readonly withMinute: boolean } | undefined => {
  const parts = clock.split(':')
  if (parts.length > 2) return undefined
  const hour = smallNumber(parts[0])
  const minute = parts[1] === undefined ? 0 : minuteOf(parts[1])
  return hour === undefined || minute === undefined
    ? undefined
    : { hour, minute, withMinute: parts[1] !== undefined }
}

type Clock = { readonly hour: number; readonly minute: number }

/** A 24-hour time: its minutes written, its hour 0 to 23. */
const twentyFourHour = (read: Clock & { readonly withMinute: boolean }): Clock | undefined =>
  read.withMinute && read.hour <= 23 ? { hour: read.hour, minute: read.minute } : undefined

/** A 12-hour time: its hour 1 to 12, `12am` midnight and `12pm` noon. */
const twelveHour = (read: Clock, meridiem: string): Clock | undefined =>
  read.hour < 1 || read.hour > 12
    ? undefined
    : { hour: (read.hour % 12) + (meridiem === 'pm' ? 12 : 0), minute: read.minute }

/** The hour and minute of a time word (`9:30`, `18:00`, `9:30am`, `6pm`), or `undefined`. */
const timeOf = (text: string): { readonly hour: number; readonly minute: number } | undefined => {
  const meridiem = text.endsWith('am') || text.endsWith('pm') ? text.slice(-2) : undefined
  const read = clockOf(meridiem === undefined ? text : text.slice(0, -2))
  if (read === undefined) return undefined
  return meridiem === undefined ? twentyFourHour(read) : twelveHour(read, meridiem)
}

/** The words after `at`: one time, the meridiem written apart or not (`9:30 am`). */
const atTime = (words: readonly string[]) =>
  words[0] === 'at' && words.length >= 2 && words.length <= 3
    ? timeOf(words.slice(1).join(''))
    : undefined

/** The days a list names (`monday, wednesday and friday`), sorted, or `undefined`. */
const daysOf = (words: readonly string[]): readonly number[] | undefined => {
  const names = words
    .flatMap((word) => word.split(','))
    .filter((word) => word !== '' && word !== 'and')
  const days = names.map((name) => (Object.hasOwn(DAYS, name) ? DAYS[name] : undefined))
  if (days.length === 0 || days.some((day) => day === undefined)) return undefined
  return [...new Set(days as readonly number[])].toSorted((a, b) => a - b)
}

/** `every <days> at <time>`: every day, weekday, weekend day or named days. */
const everyDays = (words: readonly string[]): string | undefined => {
  const at = words.indexOf('at')
  if (at < 1) return undefined
  const time = atTime(words.slice(at))
  if (time === undefined) return undefined
  const head = words.slice(0, at).join(' ')
  const clock = `${String(time.minute)} ${String(time.hour)}`
  if (head === 'day') return `${clock} * * *`
  if (head === 'weekday') return `${clock} * * 1-5`
  if (head === 'weekend day') return `${clock} * * 0,6`
  const days = daysOf(words.slice(0, at))
  return days === undefined ? undefined : `${clock} * * ${days.join(',')}`
}

/** The suffix English writes after a day of the month (`1st`, `2nd`, `11th`, `23rd`). */
const ordinalSuffix = (day: number): string => {
  const ones = day % 10
  if (Math.floor(day / 10) === 1 || ones === 0 || ones > 3) return 'th'
  return ones === 1 ? 'st' : ones === 2 ? 'nd' : 'rd'
}

/** The day of the month an ordinal names (`1st`, `22nd`, `31st`), or `undefined`. */
const ordinalOf = (word: string | undefined): number | undefined => {
  if (word === undefined || word.length < 3) return undefined
  const day = smallNumber(word.slice(0, -2))
  if (day === undefined || day < 1 || day > 31) return undefined
  return word.endsWith(ordinalSuffix(day)) ? day : undefined
}

/** `on the <nth> of every month at <time>`. */
const monthly = (words: readonly string[]): string | undefined => {
  const [the, nth, of, every, month, ...rest] = words
  if (the !== 'the' || of !== 'of' || every !== 'every' || month !== 'month') return undefined
  const day = ordinalOf(nth)
  const time = atTime(rest)
  return day === undefined || time === undefined
    ? undefined
    : `${String(time.minute)} ${String(time.hour)} ${String(day)} * *`
}

/** The cron of days and a time: `every <days> at <time>`, or `on the <nth> of every month at <time>`. */
const cronOfDays = (words: readonly string[]): string | undefined => {
  const [lead, ...rest] = words
  if (lead === 'on') return monthly(rest)
  return lead === 'every' ? everyDays(rest) : undefined
}

/** The days a phrase names with no time, with the usual time after them, or `undefined`. */
const withUsualTime = (words: readonly string[]): string | undefined => {
  const timed = `${words.join(' ')} ${USUAL_TIME}`
  return cronOfDays(timed.split(' ')) === undefined ? undefined : timed
}

/**
 * The cron expression a phrase means, or why it is refused. A refusal names
 * the phrase. Days said with no time are answered with the same days and a
 * time; anything else with two phrases the grammar takes and a cron
 * expression, the alternative.
 */
export const translateSchedulePhrase = (phrase: string): SchedulePhrase => {
  if (phrase.length > MAX_PHRASE_LENGTH) {
    return refused(phrase.slice(0, 40), `is longer than ${String(MAX_PHRASE_LENGTH)} characters`)
  }
  const words = phrase.toLowerCase().trim().split(/\s+/)
  const counted = words[0] === 'every' ? everyCount(phrase, words.slice(1)) : undefined
  if (counted !== undefined) return counted
  const cron = cronOfDays(words)
  if (cron !== undefined) return { ok: true, cron }
  const timed = withUsualTime(words)
  return timed === undefined
    ? refused(phrase, NOT_A_SCHEDULE)
    : { ok: false, reason: `"${phrase}" says no time. Write the time too, as in "${timed}".` }
}

/**
 * The cron expression a schedule stands for, written as one or in words, or
 * why it is refused: what a cron trigger takes.
 */
export const readSchedule = (said: string): SchedulePhrase =>
  Result.isSuccess(Cron.parse(said.trim()))
    ? { ok: true, cron: said.trim() }
    : translateSchedulePhrase(said)

/** `said` when it is a schedule, else the nearest one that is: its days at the usual time, or weekdays. */
export const nearestSchedule = (said: string): string => {
  if (readSchedule(said).ok) return said
  return withUsualTime(said.toLowerCase().trim().split(/\s+/)) ?? `every weekday ${USUAL_TIME}`
}

/**
 * Whether `expression` reads as a schedule in words rather than cron syntax:
 * it starts with `every` or `on`. A refusal then names the grammar; any other
 * string is refused as a cron expression.
 */
export const isWordedSchedule = (expression: string): boolean => {
  const lead = expression.trim().slice(0, 6).toLowerCase()
  return lead.startsWith('every') || lead.startsWith('on ')
}

/**
 * The cron expression a trigger's `expression` stands for: itself when it is
 * not a phrase of the grammar, else its translation. Read once, when the
 * config loads, so every reader of a cron trigger reads cron.
 */
export const cronExpressionOf = (expression: string): string => {
  const translated = translateSchedulePhrase(expression)
  return translated.ok ? translated.cron : expression
}
