/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What "reads the clock" means in the formula language: ONE definition, read
 * by everything that must agree on it.
 *
 *  - The database's column generators ask {@link CLOCK_READ} whether a formula
 *    reads the clock (`formula-postgres-stability.ts`), and the development
 *    clock replaces each read it can pin (`formula-dev-clock.ts`,
 *    {@link PINNED_CLOCK_READ_SOURCE}).
 *  - The kept answers ask {@link mayReadTheClock}, which is wider on purpose:
 *    beside every read above it counts whatever COULD become one (a day word
 *    inside quotes, a date function called with no moment, a date or time
 *    built by converting something other than a literal or a column known to
 *    hold no text). An answer over such a text is read from the database on
 *    every request.
 *
 * A name added to one of the two lists below reaches all of them.
 */

/** The clock reads spelled as a keyword, with no call. */
export const CLOCK_KEYWORDS = [
  'CURRENT_DATE',
  'CURRENT_TIMESTAMP',
  'CURRENT_TIME',
  'LOCALTIMESTAMP',
  'LOCALTIME',
] as const

/** The clock reads spelled as a function call. `TIMEOFDAY` answers text, so nothing can pin it. */
export const CLOCK_FUNCTIONS = [
  'NOW',
  'TRANSACTION_TIMESTAMP',
  'STATEMENT_TIMESTAMP',
  'CLOCK_TIMESTAMP',
  'TIMEOFDAY',
] as const

/** The clock functions whose value is an instant: the ones a pinned clock can stand in for. */
export const PINNED_CLOCK_FUNCTIONS = CLOCK_FUNCTIONS.filter((name) => name !== 'TIMEOFDAY')

/**
 * Every clock read a pinned clock replaces, as a pattern's source: a keyword
 * (group 1) with the optional precision argument the SQL-standard keywords
 * take (`CURRENT_TIMESTAMP(0)`), or a function (group 2) called with nothing.
 */
export const PINNED_CLOCK_READ_SOURCE = `\\b(${CLOCK_KEYWORDS.join('|')})\\b(?:\\s*\\(\\s*\\d*\\s*\\))?|\\b(${PINNED_CLOCK_FUNCTIONS.join('|')})\\s*\\(\\s*\\)`

const PINNED_CLOCK_READ = new RegExp(`${PINNED_CLOCK_READ_SOURCE}`, 'gi')

/**
 * `text` with each clock read a pinned clock can stand in for replaced by
 * what `pinned` answers for its name (as written, in any case).
 */
export const replacePinnedClockReads = (text: string, pinned: (name: string) => string): string =>
  text.replace(PINNED_CLOCK_READ, (_read, keyword: string | undefined, fn: string | undefined) =>
    pinned(keyword ?? fn ?? '')
  )

/** A read of the clock: one of the keywords, or one of the functions called. */
export const CLOCK_READ = new RegExp(
  `\\b(?:${CLOCK_KEYWORDS.join('|')})\\b|\\b(?:${CLOCK_FUNCTIONS.join('|')})\\s*\\(`,
  'i'
)

/** Whether `text` holds a read of the clock, wherever it stands. */
export const readsClock = (text: string): boolean => CLOCK_READ.test(text)

/** A one-argument `AGE()` counts from today; any `AGE(` is taken as one. */
const AGE_CALL = /\bAGE\s*\(/i

/**
 * A day word anywhere inside quotes: alone a database reads it as a date
 * (`date('now')`, `'today'::date`), and with a time beside it too
 * (`CAST('today 04:05' AS timestamp)`).
 */
const QUOTED_DAY_WORD = /'[^']*\b(?:now|today|tomorrow|yesterday)\b[^']*'/i

/**
 * A date function given no moment, which answers the current one:
 * `date()`, `time()`, `datetime()`, `julianday()`, `unixepoch()`, and
 * `strftime()` given a format alone.
 */
const MOMENTLESS_DATE_CALL =
  /\b(?:DATE|TIME|DATETIME|JULIANDAY|UNIXEPOCH)\s*\(\s*\)|\bSTRFTIME\s*\([^,()]*\)/i

/** The names a date or a time is converted to. */
const DATE_TYPE = String.raw`(?:TIMESTAMPTZ|TIMESTAMP|TIMETZ|DATETIME|DATE|TIME)\b`

/**
 * What a conversion may take without its answer depending on the day it is
 * read: a literal (group 1; one holding a day word is counted apart), or a
 * column, quoted (group 2) or bare (group 3), that holds no text.
 */
const OPERAND = String.raw`(?:('[^']*')|"([^"]+)"|([A-Za-z_][A-Za-z0-9_]*))`

/** The names above, written as the head of a call. */
const DATE_TYPE_CALL = String.raw`\b(?:TIMESTAMPTZ|TIMESTAMP|TIMETZ|DATETIME|DATE|TIME)\s*\(`

/** The date functions that read their argument as a moment, written as the head of a call. */
const MOMENT_CALL = String.raw`\b(?:JULIANDAY|UNIXEPOCH)\s*\(`

/**
 * Every conversion to a date or a time, and every date function reading a
 * moment: `CAST(x AS type)`, `x::type`, `type(x)`, `julianday(x)`,
 * `unixepoch(x)`, `strftime(format, x)`.
 */
const EVERY_CONVERSION: readonly RegExp[] = [
  new RegExp(`\\bAS\\s+${DATE_TYPE}`, 'gi'),
  new RegExp(`::\\s*${DATE_TYPE}`, 'gi'),
  new RegExp(`${DATE_TYPE_CALL}`, 'gi'),
  new RegExp(`${MOMENT_CALL}`, 'gi'),
  /\bSTRFTIME\s*\(/gi,
]

/** The same over one plain operand, in the same spellings. */
const PLAIN_CONVERSION: readonly RegExp[] = [
  new RegExp(`\\bCAST\\s*\\(\\s*${OPERAND}\\s+AS\\s+${DATE_TYPE}`, 'gi'),
  new RegExp(`(?<![)\\]])${OPERAND}\\s*::\\s*${DATE_TYPE}`, 'gi'),
  new RegExp(`${DATE_TYPE_CALL}\\s*${OPERAND}\\s*\\)`, 'gi'),
  new RegExp(`${MOMENT_CALL}\\s*${OPERAND}\\s*\\)`, 'gi'),
  new RegExp(`\\bSTRFTIME\\s*\\(\\s*'[^']*'\\s*,\\s*${OPERAND}\\s*\\)`, 'gi'),
]

/** Whether a column is known to hold no text: a date, a time, a number, a mark. */
export type HoldsNoText = (column: string) => boolean

/** Nothing is known of any column: each may hold text. */
const EVERY_COLUMN_MAY_HOLD_TEXT: HoldsNoText = () => false

/** Whether the operand one match captured is a literal, `NULL`, or a column holding no text. */
const isPlainOperand = (match: Readonly<RegExpMatchArray>, holdsNoText: HoldsNoText): boolean => {
  const [, literal, quoted, bare] = match
  if (literal !== undefined) return true
  const column = quoted ?? bare
  return column !== undefined && (column.toUpperCase() === 'NULL' || holdsNoText(column))
}

/** Each match of a global `pattern` in `text`. */
const matchesOf = (text: string, pattern: Readonly<RegExp>): readonly RegExpMatchArray[] => [
  ...text.matchAll(pattern),
]

/**
 * Whether `text` converts to a date or a time, or reads as a moment,
 * something other than a literal or a column known to hold no text: text it
 * builds (`CAST('no' || 'w' AS timestamptz)`), the result of a call, a value
 * with a modifier, or a column that may hold text (`CAST(title AS
 * timestamptz)`, `date(title)`: a title that reads "now" is the current
 * moment). What such a conversion answers cannot be told from the text, so it
 * is taken as a read of the clock. With no `holdsNoText`, every column may
 * hold text.
 */
export const buildsADateOrTime = (
  text: string,
  holdsNoText: HoldsNoText = EVERY_COLUMN_MAY_HOLD_TEXT
): boolean => {
  const every = EVERY_CONVERSION.reduce(
    (total, source) => total + matchesOf(text, source).length,
    0
  )
  const plain = PLAIN_CONVERSION.reduce(
    (total, source) =>
      total + matchesOf(text, source).filter((match) => isPlainOperand(match, holdsNoText)).length,
    0
  )
  return every !== plain
}

/**
 * Whether `text` reads the clock or could: a clock read, an `AGE()`, a day
 * word inside quotes, a date function given no moment, or a date or time
 * built from anything but a literal or a column known to hold no text. Wider
 * than {@link readsClock} and never narrower.
 */
export const mayReadTheClock = (
  text: string,
  holdsNoText: HoldsNoText = EVERY_COLUMN_MAY_HOLD_TEXT
): boolean =>
  readsClock(text) ||
  AGE_CALL.test(text) ||
  QUOTED_DAY_WORD.test(text) ||
  MOMENTLESS_DATE_CALL.test(text) ||
  buildsADateOrTime(text, holdsNoText)
