/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The answers of a form's time, duration and date-range questions, as the
 * server reads, checks and stores them.
 *
 * - A **time** is `HH:MM`, from `00:00` to `23:59`. A table field bound to a
 *   `time` column also takes `HH:MM:SS`, the column's own reading, stored as
 *   given; a standalone time takes `HH:MM:00` too, stored `HH:MM`.
 * - A **duration** is the whole number of seconds, a multiple of 60 from 0 to
 *   35,999,940 (9999 hours and 59 minutes). A page posts its two boxes as
 *   `name[hours]` and `name[minutes]`, folded here into the seconds; a box left
 *   empty beside a filled one counts as 0, and both left empty is no answer. A
 *   starting value that is not whole minutes rides in a hidden `name[kept]`
 *   part: while the boxes still say its hours and minutes the answer is that
 *   value, but only when it is the starting value the server itself offers
 *   (`starting`), never on the client's word alone.
 * - A **date range** is `{ start, end }`, each `YYYY-MM-DD`, the end on or
 *   after the start. A page posts `name[start]` and `name[end]`; a client
 *   posting JSON to a table field with `rangeEnd` may also send the two dates
 *   under the two columns, folded here into the one answer. The answer is
 *   written into the two columns only when the record is written
 *   ({@link withRangeColumns}).
 *
 * Nothing here trusts the control: whatever the client sends is checked.
 */

/** A question answered by a time, a duration or a range of dates, posted under `name`. */
export type DateTimeQuestion =
  | { readonly kind: 'time'; readonly name: string; readonly bound?: true }
  | { readonly kind: 'duration'; readonly name: string }
  | { readonly kind: 'range'; readonly name: string; readonly rangeEnd?: string }

/** The parts of a form field this reading needs. */
export interface DateTimeField {
  readonly kind: string
  readonly name?: string
  readonly column?: string
  readonly inputType?: string
  readonly rangeEnd?: string
}

/** A column of the table a form writes, as far as its type goes. */
export interface DateTimeColumn {
  readonly name: string
  readonly type?: string
}

/** The longest duration a question takes, in seconds: 9999 hours and 59 minutes. */
export const MAX_DURATION_SECONDS = 9999 * 3600 + 59 * 60

/** The catalogue sentence a refused answer is worded with, naming its question by `{label}`. */
export type DateTimeRefusalKey =
  | 'form.invalidTimeNamed'
  | 'form.invalidDurationNamed'
  | 'form.invalidDateRangeNamed'
  | 'form.rangeEndBeforeStartNamed'

/** One refused answer: its question's name, and the sentence it is refused with. */
export interface DateTimeRefusal {
  readonly name: string
  readonly key: DateTimeRefusalKey
}

/** The question a table field asks, from its `rangeEnd` or its column's type. */
const tableQuestionOf = (
  field: DateTimeField,
  columns: ReadonlyArray<DateTimeColumn>
): DateTimeQuestion | undefined => {
  const name = field.column
  if (name === undefined) return undefined
  if (field.rangeEnd !== undefined) return { kind: 'range', name, rangeEnd: field.rangeEnd }
  const type = columns.find((column) => column.name === name)?.type
  if (type === 'time') return { kind: 'time', name, bound: true }
  if (type === 'duration') return { kind: 'duration', name }
  return undefined
}

/** The question a standalone field asks, from its `inputType`. */
const standaloneQuestionOf = (field: DateTimeField): DateTimeQuestion | undefined => {
  const { name } = field
  if (name === undefined) return undefined
  if (field.inputType === 'time') return { kind: 'time', name }
  if (field.inputType === 'duration') return { kind: 'duration', name }
  if (field.inputType === 'date-range') return { kind: 'range', name }
  return undefined
}

/** The time, duration or date-range question a field asks, if it asks one. */
export const dateTimeQuestionOf = (
  field: DateTimeField,
  columns: ReadonlyArray<DateTimeColumn> = []
): DateTimeQuestion | undefined => {
  if (field.kind === 'table-field') return tableQuestionOf(field, columns)
  if (field.kind === 'standalone') return standaloneQuestionOf(field)
  return undefined
}

/** Every time, duration and date-range question of a form, in its order. */
export const dateTimeQuestionsOf = (
  fields: ReadonlyArray<DateTimeField>,
  columns: ReadonlyArray<DateTimeColumn> = []
): ReadonlyArray<DateTimeQuestion> =>
  fields.flatMap((field) => {
    const question = dateTimeQuestionOf(field, columns)
    return question === undefined ? [] : [question]
  })

/** The key a page posts one part of a question under (`name[hours]`, `name[start]`). */
export const datePartKey = (name: string, part: string): string => `${name}[${part}]`

/** True when a posted value holds nothing. */
const isBlank = (value: unknown): boolean =>
  value === undefined || value === null || (typeof value === 'string' && value.trim() === '')

/** `body` without `keys`. */
const without = (
  body: Readonly<Record<string, unknown>>,
  keys: ReadonlyArray<string>
): Readonly<Record<string, unknown>> =>
  Object.fromEntries(Object.entries(body).filter(([key]) => !keys.includes(key)))

/** A box's whole number, written as the page writes one; `undefined` for anything else. */
const wholeNumber = (value: unknown): number | undefined => {
  if (typeof value === 'number') return Number.isInteger(value) ? value : undefined
  return typeof value === 'string' && /^\d{1,4}$/.test(value.trim())
    ? Number(value.trim())
    : undefined
}

/**
 * The seconds a page's Hours and Minutes boxes say, or the boxes as posted when
 * they say no duration (refused by {@link dateTimeRefusalsOf}).
 */
const durationOfParts = (hours: unknown, minutes: unknown): unknown => {
  const h = isBlank(hours) ? 0 : wholeNumber(hours)
  const m = isBlank(minutes) ? 0 : wholeNumber(minutes)
  if (h === undefined || m === undefined || h > 9999 || m > 59) return { hours, minutes }
  return h * 3600 + m * 60
}

/** The most seconds a kept starting value may hold: 9999 hours, 59 minutes and 59 seconds. */
export const MAX_KEPT_SECONDS = MAX_DURATION_SECONDS + 59

/** A starting value's whole seconds, from 0 to {@link MAX_KEPT_SECONDS}; nothing else. */
export const keptSecondsOf = (value: unknown): number | undefined => {
  const seconds = typeof value === 'string' && /^\d{1,8}$/.test(value) ? Number(value) : value
  return typeof seconds === 'number' &&
    Number.isInteger(seconds) &&
    seconds >= 0 &&
    seconds <= MAX_KEPT_SECONDS
    ? seconds
    : undefined
}

/**
 * The seconds a posted `name[kept]` part holds when they are the starting
 * value the server offers this respondent; nothing otherwise.
 */
const trustedKept = (posted: unknown, starting: unknown): number | undefined => {
  const kept = keptSecondsOf(posted)
  return kept !== undefined && kept === keptSecondsOf(starting) ? kept : undefined
}

/**
 * The body with a duration posted as the text of its seconds (a hidden input,
 * a script's post) read as them, when they are the starting value the server
 * vouches for: the app's own value, kept whatever its minute alignment.
 */
const vouchedSeconds = (
  name: string,
  body: Readonly<Record<string, unknown>>,
  starting: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const posted = body[name]
  const seconds = typeof posted === 'string' ? keptSecondsOf(posted) : undefined
  return seconds !== undefined && seconds === keptSecondsOf(starting[name])
    ? { ...body, [name]: seconds }
    : body
}

/**
 * The body with a page's Hours and Minutes boxes folded into the seconds: the
 * kept starting value while the boxes still say its whole hours and minutes.
 */
const foldDuration = (
  name: string,
  body: Readonly<Record<string, unknown>>,
  starting: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const keys = [datePartKey(name, 'hours'), datePartKey(name, 'minutes')]
  const keptKey = datePartKey(name, 'kept')
  if (!keys.some((key) => Object.hasOwn(body, key))) {
    return vouchedSeconds(name, without(body, [keptKey]), starting)
  }
  const [hours, minutes] = keys.map((key) => body[key])
  // The boxes are the answer: a value posted beside them under the name stands for nothing.
  const rest = without(body, [...keys, keptKey, name])
  if (isBlank(hours) && isBlank(minutes)) return rest
  const typed = durationOfParts(hours, minutes)
  const kept = trustedKept(body[keptKey], starting[name])
  const untouched = kept !== undefined && typed === kept - (kept % 60)
  return { ...rest, [name]: untouched ? kept : typed }
}

/** `HH:MM:00`, a standalone time written the way a `time` column reads it. */
const ON_THE_MINUTE = /^((?:[01]\d|2[0-3]):[0-5]\d):00$/

/** The body with a standalone time written `HH:MM:00` kept to its minute (`HH:MM`). */
const foldTime = (
  question: Extract<DateTimeQuestion, { readonly kind: 'time' }>,
  body: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const value = body[question.name]
  if (question.bound === true || typeof value !== 'string') return body
  const minute = ON_THE_MINUTE.exec(value)?.[1]
  return minute === undefined ? body : { ...body, [question.name]: minute }
}

/** A range's two dates as posted, each kept only when it holds something. */
const rangeOf = (start: unknown, end: unknown): Readonly<Record<string, unknown>> => ({
  ...(isBlank(start) ? {} : { start }),
  ...(isBlank(end) ? {} : { end }),
})

/**
 * The body with a range's two dates folded into one answer: a page's
 * `name[start]` and `name[end]`, or a JSON client's two columns.
 */
const foldRange = (
  question: Extract<DateTimeQuestion, { readonly kind: 'range' }>,
  body: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const { name, rangeEnd } = question
  const parts = [datePartKey(name, 'start'), datePartKey(name, 'end')]
  if (parts.some((key) => Object.hasOwn(body, key))) {
    const [start, end] = parts.map((key) => body[key])
    const rest = without(body, parts)
    return isBlank(start) && isBlank(end) ? rest : { ...rest, [name]: rangeOf(start, end) }
  }
  return rangeEnd === undefined ? body : foldRangeColumns(name, rangeEnd, body)
}

/** A JSON client's table range, written as its two columns, folded into one answer. */
const foldRangeColumns = (
  name: string,
  rangeEnd: string,
  body: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const posted = Object.hasOwn(body, name) && typeof body[name] !== 'object'
  if (!posted && !Object.hasOwn(body, rangeEnd)) return body
  const start = posted ? body[name] : undefined
  const rest = without(body, [rangeEnd])
  if (isBlank(start) && isBlank(body[rangeEnd])) return without(rest, [name])
  return { ...rest, [name]: rangeOf(start, body[rangeEnd]) }
}

/**
 * The body with each question's posted parts folded into its one answer.
 * `starting` holds the values the server itself offered this respondent (her
 * prefetched record, the submission an edit link opens): a kept duration is
 * honoured only against it.
 */
export const foldDateTimeAnswer = (
  question: DateTimeQuestion,
  body: Readonly<Record<string, unknown>>,
  starting: Readonly<Record<string, unknown>> = {}
): Readonly<Record<string, unknown>> => {
  if (question.kind === 'duration') return foldDuration(question.name, body, starting)
  if (question.kind === 'range') return foldRange(question, body)
  return foldTime(question, body)
}

/** `HH:MM`, from `00:00` to `23:59`. */
const TIME_OF_DAY = /^(?:[01]\d|2[0-3]):[0-5]\d$/

/** `HH:MM` or `HH:MM:SS`, seconds `00` to `59`, no fraction: a `time` column's reading. */
const COLUMN_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/

/** True when `value` is a time of day written `HH:MM`. */
export const isTimeOfDay = (value: unknown): boolean =>
  typeof value === 'string' && TIME_OF_DAY.test(value)

/** True when `value` is a time a `time` column holds: `HH:MM` or `HH:MM:SS`. */
export const isColumnTime = (value: unknown): boolean =>
  typeof value === 'string' && COLUMN_TIME.test(value)

/**
 * The value a time control starts from: a stored `HH:MM:SS` on the minute
 * (`08:15:00`) as `HH:MM`, one with seconds (`08:15:30`) as `HH:MM:SS`, a
 * fraction dropped; any other value as it is.
 */
export const timeStartingValue = (value: string): string => {
  const parts = /^(\d{2}:\d{2}):(\d{2})(?:\.\d+)?$/.exec(value)
  if (parts === null) return value
  return parts[2] === '00' ? (parts[1] as string) : value.slice(0, 8)
}

/** True when `value` is a duration in whole minutes, from 0 to {@link MAX_DURATION_SECONDS}. */
export const isDurationSeconds = (value: unknown): boolean =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= 0 &&
  value <= MAX_DURATION_SECONDS &&
  value % 60 === 0

/** The days of a month of a year, February counting the leap day. */
const daysInMonth = (year: number, month: number): number => {
  if (month === 2) return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28
  return [4, 6, 9, 11].includes(month) ? 30 : 31
}

/** True when `value` is a calendar date written `YYYY-MM-DD`. */
export const isCalendarDate = (value: unknown): value is string => {
  if (typeof value !== 'string') return false
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (parts === null) return false
  const [year, month, day] = parts.slice(1).map(Number) as [number, number, number]
  // Dates run from 0001-01-01: there is no year 0.
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month)
}

/** Why a range answer is refused, if it is: not two dates, else an end before its start. */
const rangeFault = (value: unknown): DateTimeRefusalKey | undefined => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return 'form.invalidDateRangeNamed'
  }
  const { start, end } = value as { readonly start?: unknown; readonly end?: unknown }
  if (!isCalendarDate(start) || !isCalendarDate(end)) return 'form.invalidDateRangeNamed'
  return end < start ? 'form.rangeEndBeforeStartNamed' : undefined
}

/** True when a duration answer is whole minutes, or the starting value kept untouched. */
const isAcceptedDuration = (value: unknown, starting: unknown): boolean =>
  isDurationSeconds(value) || (value !== undefined && value === keptSecondsOf(starting))

/**
 * Why a question's answer is refused, if it is; an empty answer is left to the
 * required check. `starting` is the value the server offered for it, if any.
 */
export const dateTimeFault = (
  question: DateTimeQuestion,
  value: unknown,
  starting?: unknown
): DateTimeRefusalKey | undefined => {
  if (isBlank(value)) return undefined
  if (question.kind === 'time') {
    const valid = question.bound === true ? isColumnTime(value) : isTimeOfDay(value)
    return valid ? undefined : 'form.invalidTimeNamed'
  }
  if (question.kind === 'duration') {
    return isAcceptedDuration(value, starting) ? undefined : 'form.invalidDurationNamed'
  }
  return rangeFault(value)
}

/** Every answered question whose answer is refused, in the form's order. */
export const dateTimeRefusalsOf = (
  questions: ReadonlyArray<DateTimeQuestion>,
  body: Readonly<Record<string, unknown>>,
  starting: Readonly<Record<string, unknown>> = {}
): ReadonlyArray<DateTimeRefusal> =>
  questions.flatMap((question) => {
    if (!Object.hasOwn(body, question.name)) return []
    const key = dateTimeFault(question, body[question.name], starting[question.name])
    return key === undefined ? [] : [{ name: question.name, key }]
  })

/** A range answer's two dates, or nothing for any other value. */
export const rangeParts = (
  value: unknown
): { readonly start: string; readonly end: string } | undefined => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const { start, end } = value as { readonly start?: unknown; readonly end?: unknown }
  return typeof start === 'string' && typeof end === 'string' ? { start, end } : undefined
}

/**
 * Starting values with each table range's two columns (its `column` and its
 * `rangeEnd`, each filled from a record) joined into the one `{ start, end }`
 * answer its two boxes start from. A range holding only one date is left as it is.
 */
export const joinRangeStartingValues = <V>(
  questions: ReadonlyArray<DateTimeQuestion>,
  values: Readonly<Record<string, V>>
): Readonly<Record<string, V | { readonly start: string; readonly end: string }>> =>
  questions.reduce<Readonly<Record<string, V | { readonly start: string; readonly end: string }>>>(
    (joined, question) => {
      if (question.kind !== 'range' || question.rangeEnd === undefined) return joined
      const start = values[question.name]
      const end = values[question.rangeEnd]
      return typeof start === 'string' && typeof end === 'string'
        ? { ...joined, [question.name]: { start, end } }
        : joined
    },
    values
  )

/**
 * The record a form writes with each table range spread over its two columns:
 * the start into the field's column, the end into its `rangeEnd`. Both are
 * written together, or neither.
 */
export const withRangeColumns = (
  questions: ReadonlyArray<DateTimeQuestion>,
  record: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> =>
  questions.reduce<Readonly<Record<string, unknown>>>((row, question) => {
    if (question.kind !== 'range' || question.rangeEnd === undefined) return row
    if (!Object.hasOwn(row, question.name)) return row
    const parts = rangeParts(row[question.name])
    const rest = without(row, [question.name, question.rangeEnd])
    return parts === undefined
      ? rest
      : { ...rest, [question.name]: parts.start, [question.rangeEnd]: parts.end }
  }, record)

/** A duration's hours and minutes, for its boxes and its reading. */
export const durationParts = (
  seconds: number
): { readonly hours: number; readonly minutes: number } => ({
  hours: Math.floor(seconds / 3600),
  minutes: Math.floor((seconds % 3600) / 60),
})

/** `template` with each `{key}` replaced by its value. */
const fill = (template: string, values: Readonly<Record<string, string | number>>): string =>
  Object.entries(values).reduce(
    (text, [key, value]) => text.split(`{${key}}`).join(String(value)),
    template
  )

/** A duration read as words (`{hours} h {minutes} min`); `undefined` for any other value. */
export const durationText = (value: unknown, template: string): string | undefined =>
  isDurationSeconds(value) ? fill(template, durationParts(value as number)) : undefined

/** A range read as words (`{start} to {end}`); `undefined` for any other value. */
export const rangeText = (value: unknown, template: string): string | undefined => {
  const parts = rangeParts(value)
  return parts === undefined ? undefined : fill(template, parts)
}
