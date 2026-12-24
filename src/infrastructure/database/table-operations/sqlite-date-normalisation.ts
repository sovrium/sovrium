/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { MAX_DAY_TEXT_LENGTH } from '@/domain/models/app/tables/date-text-service'
import { isPhysicalColumnField } from '../sql/sql-field-predicates'
import type { Table } from '@/domain/models/app/tables'

/**
 * SQLite dates, datetimes, times and durations written before the write path
 * normalised them.
 *
 * SQLite stores the text a value was written as. Until this version a datetime
 * kept its offset or its missing zone (`2026-09-30T16:00:00+02:00`,
 * `2026-09-30 14:00:00`) and a time its spelling (`8:05`); the write path now
 * stores a datetime as its UTC instant and a time as `HH:MM:SS`
 * (`normalizeDateValues`), a date written as an instant as its day, and a
 * duration written as clock text (`1:30`) as its number of seconds
 * (`record-write-values-validation.ts`). A date's legacy instant becomes its
 * UTC day, the day every reader already showed for it. The rows
 * already in a table would otherwise keep
 * their old text until someone rewrote them — read back in a form the docs no
 * longer describe, and sorted and filtered by how they were spelled.
 *
 * The rewrite is the SQL form of the write path's. A datetime is rewritten
 * only when the write rule keeps it (`datetime-text-service.ts`), as the UTC
 * instant the rule reads: SQLite's `julianday` reads an offset, takes a value
 * with no zone as UTC and `24:00` as the next day's first moment, and
 * `strftime('%Y-%m-%dT%H:%M:%fZ', …)` writes the instant cut to the
 * millisecond. Before that, the condition refuses what SQLite would otherwise
 * roll or keep: a day its month does not have (never rolled into the next
 * month), the year zero, an instant outside 0001 to 9999, a clock past
 * `24:00`, and text longer than the rule reads. A value the rule refuses is
 * left exactly as stored, for a person to fix; so is a spelling SQLite cannot
 * read although the rule keeps it (a lowercase `t`, an offset written
 * `+0200`), and a fraction past the millisecond, which SQLite rounds where
 * the rule cuts (`.1235` would become `.124`): no value is ever moved to
 * another moment.
 *
 * The probe below asks the same condition as the rewrite, so a value the
 * rewrite leaves never matches it, and a boot is sent down the migration path
 * only while a value it would rewrite remains. A table whose values are all in
 * the stored form matches no row: the cheap tests (`typeof`, the stored-form
 * `GLOB`) come first and short-circuit, so a clean table costs one scan with
 * no date arithmetic, and only the rows not yet in the stored form are read
 * through `julianday`.
 *
 * Each statement is one `UPDATE … WHERE` per column: SQLite reads the table
 * once, row by row, and rewrites only the rows the condition matches, inside
 * the migration's transaction; no row is loaded into the process. A rewritten
 * value no longer matches (a duration becomes an integer, a datetime takes
 * its stored form), so a second boot finds nothing to rewrite and the probe
 * below answers 0, which keeps that boot off the migration path.
 */

/** A datetime as the write path stores it: `2026-09-30T14:00:00.000Z`. */
const STORED_DATETIME =
  '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'

/** Spaces, tabs and line breaks around a value, which the write rule trims. */
const trimmed = (column: string): string => `trim(${column}, char(32, 9, 10, 13))`

/** The UTC instant a datetime names, `24:00` as the next day's first moment. */
const utcInstant = (column: string): string =>
  `strftime('%Y-%m-%dT%H:%M:%fZ', julianday(${trimmed(column)}))`

/**
 * A datetime the write rule keeps that is not yet in the stored form: a value
 * an earlier version stored as written, or `24:00` written with its hour.
 */
const legacyDatetime = (column: string): string => {
  const value = trimmed(column)
  const instant = utcInstant(column)
  return [
    `typeof(${column}) = 'text'`,
    `NOT (${column} GLOB '${STORED_DATETIME}' AND substr(${column}, 12, 2) < '24')`,
    `length(${value}) <= ${MAX_DAY_TEXT_LENGTH}`,
    `${value} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*'`,
    `(length(${value}) = 10 OR ${value} GLOB '??????????[T ][0-9][0-9]:[0-9][0-9]*')`,
    `${value} NOT GLOB '*.[0-9][0-9][0-9][0-9]*'`,
    `substr(${value}, 1, 4) <> '0000'`,
    `date(substr(${value}, 1, 10)) = substr(${value}, 1, 10)`,
    // `24:00` only with every digit after the hour a zero, read from the text:
    // `strftime('%M', …)` would read the minutes after the offset is applied.
    `(substr(${value}, 12, 2) <> '24' OR ltrim(substr(${value}, 15), '0:.') NOT GLOB '[0-9]*')`,
    `${instant} GLOB '${STORED_DATETIME}'`,
    `substr(${instant}, 1, 4) <> '0000'`,
  ]
    .map((condition) => `(${condition})`)
    .join(' AND ')
}

/** A time as the write path stores it without a fraction: `08:05:30`. */
const STORED_CLOCK = '[0-9][0-9]:[0-5][0-9]:[0-5][0-9]'

/** The longest clock text the time rule reads, `HH:MM:SS` and nine fraction digits. */
const MAX_CLOCK_TEXT_LENGTH = 18

/** The clock text trimmed, its hour written with two digits: `8:05` → `08:05`. */
const paddedClock = (column: string): string => {
  const value = trimmed(column)
  return `(CASE WHEN ${value} GLOB '[0-9]:*' THEN '0' || ${value} ELSE ${value} END)`
}

/** The fraction of a padded clock cut to the millisecond, without trailing zeros. */
const clockMilliseconds = (padded: string): string => {
  const cut = `rtrim(substr(${padded}, 10, 3), '0')`
  return `(CASE WHEN ${cut} = '' THEN '' ELSE '.' || ${cut} END)`
}

/**
 * A time as the write path stores it (`clockTimeOfText`): `8:05` → `08:05:00`,
 * `24:00` → `24:00:00`, `8:05:30.123456` → `08:05:30.123`. Text surgery only:
 * cutting a fraction never carries the value into the next second.
 */
const clockTime = (column: string): string => {
  const padded = paddedClock(column)
  return (
    `(CASE WHEN substr(${padded}, 1, 2) = '24' THEN '24:00:00' ` +
    `WHEN length(${padded}) = 5 THEN ${padded} || ':00' ` +
    `ELSE substr(${padded}, 1, 8) || ${clockMilliseconds(padded)} END)`
  )
}

/**
 * A time the write rule keeps that is not yet stored as the rule stores it:
 * `H:MM`, `HH:MM` or `HH:MM:SS` with up to nine fraction digits, around it
 * only spaces, tabs and line breaks; the hour 00 to 23, or `24:00` with
 * nothing after it but zeros; minutes and seconds 00 to 59. Read from the
 * text, never through SQLite's `time()`, which takes `24:05:00` as a time. A
 * zone, an offset, an hour past 23 and any other text are left as stored, as
 * is a spelling the rule reads that SQLite cannot trim alike (a no-break
 * space around it).
 */
const legacyTime = (column: string): string => {
  const padded = paddedClock(column)
  return [
    `typeof(${column}) = 'text'`,
    `NOT (${column} GLOB '${STORED_CLOCK}' AND substr(${column}, 1, 2) < '24')`,
    `length(${padded}) <= ${MAX_CLOCK_TEXT_LENGTH}`,
    `(${padded} GLOB '[0-9][0-9]:[0-5][0-9]' OR ${padded} GLOB '${STORED_CLOCK}' OR ` +
      `(${padded} GLOB '${STORED_CLOCK}.[0-9]*' AND substr(${padded}, 10) NOT GLOB '*[^0-9]*'))`,
    `(substr(${padded}, 1, 2) < '24' OR (substr(${padded}, 1, 2) = '24' AND ltrim(substr(${padded}, 4), '0:.') = ''))`,
    `${clockTime(column)} <> ${column}`,
  ]
    .map((condition) => `(${condition})`)
    .join(' AND ')
}

/** The hours of clock text whose minutes (and seconds) take its last `tail` characters. */
const clockHours = (column: string, tail: number): string =>
  `substr(${column}, 1, length(${column}) - ${tail})`

/** Hours that are one digit or more, and nothing else. */
const allDigits = (text: string): string => `(${text} <> '' AND ${text} NOT GLOB '*[^0-9]*')`

/** A day as the write path stores it: `YYYY-MM-DD`. */
const STORED_DAY = '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'

/**
 * A date an earlier version stored as an instant (`2026-09-24T22:30:00.000Z`,
 * or with an offset or a clock time and no zone) that the date rule keeps
 * (`date-write-values-validation.ts`). A date column holds a day; the day
 * every reader already showed for such a value is its UTC day, which `date()`
 * gives, whatever the operator zone. Before that, the condition refuses what
 * SQLite would otherwise roll or cut: a day its month does not have (never
 * rolled into the next month), the year zero, an hour past 23 (the date rule
 * refuses `24:00`), a minute or second past 59, and an instant whose UTC day
 * falls outside 0001 to 9999. A spelling SQLite cannot read alike stays as
 * stored too: more than three fraction digits (SQLite rounds where the rule
 * cuts, which can carry a value into the next day), text longer than the rule
 * reads, an offset written `+0200`. Spaces, tabs and line breaks around the
 * value are trimmed, as the rule trims them. The cheap tests come first, so a
 * column of bare days costs one `length` per row, no trim and no date
 * arithmetic.
 */
const legacyDay = (column: string): string => {
  const value = trimmed(column)
  return [
    `typeof(${column}) = 'text'`,
    // A bare day (10 characters) stops here, before the trim.
    `length(${column}) > 10`,
    `${value} GLOB '${STORED_DAY}[T ][0-9][0-9]:[0-9][0-9]*'`,
    `length(${value}) <= ${MAX_DAY_TEXT_LENGTH}`,
    `substr(${value}, 1, 4) <> '0000'`,
    `date(substr(${value}, 1, 10)) = substr(${value}, 1, 10)`,
    `substr(${value}, 12, 2) < '24'`,
    `substr(${value}, 15, 2) < '60'`,
    `(substr(${value}, 17, 1) <> ':' OR substr(${value}, 18, 2) GLOB '[0-5][0-9]')`,
    `${value} NOT GLOB '*.[0-9][0-9][0-9][0-9]*'`,
    `date(${value}) GLOB '${STORED_DAY}'`,
    `substr(date(${value}), 1, 4) <> '0000'`,
  ]
    .map((condition) => `(${condition})`)
    .join(' AND ')
}

/**
 * A duration an earlier version stored as clock text — `h:mm` or `h:mm:ss`,
 * any number of hours, minutes and seconds from 00 to 59 — as the write path
 * now reads it (`secondsOfClockText`). Any other text is left as stored, as the
 * write path refuses it rather than guess.
 */
const legacyDuration = (column: string): string =>
  `(typeof(${column}) = 'text' AND ((${column} GLOB '*:[0-5][0-9]' AND ${allDigits(clockHours(column, 3))}) OR (${column} GLOB '*:[0-5][0-9]:[0-5][0-9]' AND ${allDigits(clockHours(column, 6))})))`

/** `1:30` → 5400, `0:45:30` → 2730: clock text as its number of seconds. */
const durationSeconds = (column: string): string =>
  `(CASE WHEN ${allDigits(clockHours(column, 3))} ` +
  `THEN CAST(${clockHours(column, 3)} AS INTEGER) * 3600 + CAST(substr(${column}, -2) AS INTEGER) * 60 ` +
  `ELSE CAST(${clockHours(column, 6)} AS INTEGER) * 3600 + CAST(substr(${column}, -5, 2) AS INTEGER) * 60 + CAST(substr(${column}, -2) AS INTEGER) END)`

type NormalisedType = 'date' | 'datetime' | 'time' | 'duration'

const NORMALISED_TYPES: ReadonlySet<string> = new Set(['date', 'datetime', 'time', 'duration'])

/** Each physical `date`, `datetime`, `time` and `duration` column of the table, quoted, with its type. */
const dateColumns = (
  table: Table
): readonly { readonly column: string; readonly type: NormalisedType }[] =>
  table.fields.flatMap((field) =>
    NORMALISED_TYPES.has(field.type) && isPhysicalColumnField(field, table.fields)
      ? [{ column: quoteSqlIdentifier(field.name), type: field.type as NormalisedType }]
      : []
  )

/** The condition a row holding a legacy value in `column` meets. */
const LEGACY_VALUE: Readonly<Record<NormalisedType, (column: string) => string>> = {
  date: legacyDay,
  datetime: legacyDatetime,
  time: legacyTime,
  duration: legacyDuration,
}

/** The stored form of a legacy value, per type. */
const STORED_FORM: Readonly<Record<NormalisedType, (column: string) => string>> = {
  date: (column) => `date(${trimmed(column)})`,
  datetime: utcInstant,
  time: clockTime,
  duration: durationSeconds,
}

const legacyValue = (entry: { readonly column: string; readonly type: NormalisedType }) =>
  LEGACY_VALUE[entry.type](entry.column)

/** The stored form of a legacy value in `column`. */
const storedForm = (entry: { readonly column: string; readonly type: NormalisedType }) =>
  STORED_FORM[entry.type](entry.column)

/**
 * The statements that rewrite every legacy date, datetime, time and duration of a SQLite table
 * into its stored form, one per column.
 *
 * The table's `updated_at` trigger is dropped around them and recreated from
 * `updatedAtTriggers` (its own `DROP` + `CREATE`), as the formula backfill does:
 * rewriting how a value is spelled is not an edit of the record, and must not
 * restamp it. The formula triggers still fire, so a formula reading the column
 * follows the rewritten value.
 */
export const generateSqliteDateNormalisation = (
  physicalTableName: string,
  table: Table,
  updatedAtTriggers: readonly string[]
): readonly string[] => {
  const columns = dateColumns(table)
  if (columns.length === 0) return []
  const relation = quoteSqlIdentifier(physicalTableName)
  const updates = columns.map(
    (entry) =>
      `UPDATE ${relation} SET ${entry.column} = ${storedForm(entry)} WHERE ${legacyValue(entry)}`
  )
  return [...updatedAtTriggers.slice(0, 1), ...updates, ...updatedAtTriggers]
}

/**
 * A query answering `exists = 1` when a SQLite table still holds a legacy
 * date, datetime, time or duration — the check that sends a boot whose config did not change
 * down the full migration once, so the rewrite reaches a deployment that
 * upgrades without editing its config. `undefined` for a table with neither.
 */
export const sqliteLegacyDateValuesQuery = (
  physicalTableName: string,
  table: Table
): string | undefined => {
  const columns = dateColumns(table)
  if (columns.length === 0) return undefined
  const condition = columns.map(legacyValue).join(' OR ')
  return `SELECT EXISTS (SELECT 1 FROM ${quoteSqlIdentifier(physicalTableName)} WHERE ${condition}) AS "exists"`
}
