/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import {
  CLOSING_ZEROS,
  MOMENT_TEXT,
  NUMBER_TEXT,
  type ReadAs,
} from '@/domain/models/app/tables/worked-out-comparison-service'
import type { DialectSqlStrategy } from '../sql/dialect-sql-strategy'

type Column = Readonly<ReturnType<typeof sql.identifier>>

/** The PostgreSQL types the driver hands the server as numbers, not as texts. */
const NUMBERS = sql`('smallint'::regtype, 'integer'::regtype, 'real'::regtype, 'double precision'::regtype)`
/** The types it hands as the text itself. */
const TEXTS = sql`('text'::regtype, 'varchar'::regtype, 'numeric'::regtype)`
/** The types it hands as a moment. */
const MOMENTS = sql`('date'::regtype, 'timestamp'::regtype, 'timestamptz'::regtype)`
const DOCUMENTS = sql`('json'::regtype, 'jsonb'::regtype)`

/**
 * What marks a value that is no text among texts: the number `1` is not the text
 * `'1'`. Alone, it is a list, a document or a day no text of a rule names. A text
 * that holds it holds it twice.
 */
const MARK = String.fromCharCode(31)

/** A number among texts, written by the database however it was written before. */
const numberText = (double: Readonly<SQL>) =>
  sql`chr(31) || CAST(CAST(${double} AS double precision) + 0 AS TEXT)`

const marked = (value: unknown): unknown => {
  if (typeof value === 'number') return numberText(sql`${value}`)
  return typeof value === 'string' ? value.replaceAll(MARK, MARK + MARK) : value
}

/** The value as PostgreSQL's text, and as the driver gives it: a document that is one text is that text. */
const textOf = (column: Column) =>
  sql`CASE WHEN pg_typeof(${column}) IN ${TEXTS} THEN CAST(${column} AS TEXT) ELSE to_jsonb(${column}) #>> '{}' END`

const shapeOf = (column: Column) => sql`jsonb_typeof(to_jsonb(${column}))`

/** Whether the value is a document that is one number. */
const isDocumentNumber = (column: Column) =>
  sql`pg_typeof(${column}) IN ${DOCUMENTS} AND ${shapeOf(column)} = 'number'`

/**
 * The value as a number when PostgreSQL's driver hands it as one, widened as the
 * driver widens it, else no value: none for a number without end or that is
 * none. A document may hold one too great or too small for the type.
 */
const doubleOf = (column: Column) => {
  const type = sql`pg_typeof(${column})`
  const text = sql`CAST(${column} AS TEXT)`
  const isFinite = sql`${text} ~ '[0-9]$'`
  const single = sql`CAST(CAST(CASE WHEN ${type} = 'real'::regtype AND ${isFinite} THEN ${text} END AS real) AS double precision)`
  const kept = sql`COALESCE(${single}, CAST(CASE WHEN ${type} IN ${NUMBERS} AND ${isFinite} THEN ${text} END AS double precision))`
  const digits = sql`CAST(CASE WHEN ${isDocumentNumber(column)} THEN ${textOf(column)} END AS numeric)`
  const read = sql`CASE WHEN abs(${digits}) BETWEEN 5e-324 AND 1.7976931348623157e308 THEN CAST(${digits} AS double precision) WHEN abs(${digits}) < 1 THEN 0 END`
  return sql`CASE WHEN ${type} IN ${DOCUMENTS} THEN ${read} ELSE ${kept} END`
}

/** A PostgreSQL day or instant without end: no reader is given one, so no rule finds it. */
const isWithoutEnd = (column: Column) =>
  sql`pg_typeof(${column}) IN ${MOMENTS} AND CAST(${column} AS TEXT) ~ 'infinity$'`

/** The same of a number, which a formula may give SQLite. */
const isEndlessNumber = (column: Column) =>
  sql`typeof(${column}) = 'real' AND ${column} IN (9e999, -9e999)`

/**
 * A word starts with a letter, ends with no space and names no number, so no
 * value the engine writes another way is one: alone, it is compared with the
 * value as it is kept.
 */
const isWord = (value: unknown): value is string =>
  typeof value === 'string' && /^(?!nan$|infinity$)\p{L}(.*\S)?$/isu.test(value)

const asWord = (column: Column) => ({
  postgres: sql`(CASE WHEN pg_typeof(${column}) IN ${NUMBERS} OR (${isDocumentNumber(column)}) THEN CAST(${doubleOf(column)} AS TEXT) WHEN ${isWithoutEnd(column)} THEN NULL ELSE ${textOf(column)} END)`,
  sqlite: sql`(CASE WHEN ${isEndlessNumber(column)} THEN NULL ELSE ${column} END)`,
})

/** The SQLite text `column` when it is digits, with a sign and a decimal part or not. */
const isDigits = (column: Column): Readonly<SQL> =>
  sql`typeof(${column}) = 'text' AND (${column} GLOB '[0-9]*' OR ${column} GLOB '-[0-9]*') AND ${column} GLOB '*[0-9]' AND substr(${column}, 2) NOT GLOB '*[^0-9.]*' AND ${column} NOT GLOB '*.*.*'`

const DAY = '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'

/** The value as a number; SQLite has no regular expression, so its pattern is spelled in parts. */
const asNumber = (column: Column) => {
  const text = sql`(${textOf(column)})`
  return {
    postgres: sql`COALESCE(${doubleOf(column)}, CAST(CASE WHEN ${text} ~ ${NUMBER_TEXT.source} THEN ${text} END AS double precision))`,
    sqlite: sql`(CASE WHEN ${isEndlessNumber(column)} THEN NULL WHEN typeof(${column}) IN ('integer', 'real') THEN ${column} WHEN ${isDigits(column)} AND length(${column}) <= 255 THEN CAST(${column} AS REAL) END)`,
  }
}

/**
 * A PostgreSQL day or instant as the instant it is at UTC, whatever the zone of
 * the server. PostgreSQL holds days it casts to no instant: one after the last
 * instant JavaScript names is read as the day after it.
 */
const instantOf = (column: Column) => {
  const as = (type: Readonly<SQL>) =>
    sql`CAST(CASE WHEN pg_typeof(${column}) = pg_typeof(CAST(NULL AS ${type})) THEN CAST(${column} AS TEXT) END AS ${type})`
  return sql`COALESCE(${as(sql`timestamptz`)} AT TIME ZONE 'UTC', ${as(sql`timestamp`)}, CAST(LEAST(${as(sql`date`)}, '275760-09-14') AS timestamp))`
}

/**
 * A day or an instant as the engine writes it, a day without its midnight: a
 * year outside 0 to 9999 has a sign and six digits, and then a day keeps its
 * midnight. One JavaScript cannot name is no text at all. The limit is not the
 * last instant it names but a millisecond after: the driver cuts what is under a
 * millisecond, so a moment between the two is given as that last instant.
 */
const momentText = (column: Column) => {
  const instant = instantOf(column)
  const clock = sql`"T"HH24:MI:SS.MS"Z"`
  const written = sql`'YYYY-MM-DD${clock}'`
  const usual = sql`CASE WHEN pg_typeof(${column}) = 'date'::regtype THEN 'YYYY-MM-DD' ELSE ${written} END`
  // PostgreSQL has no year 0: the year before the first is -1.
  const year = sql`CASE WHEN ${instant} < '0001-01-01 BC' THEN to_char(extract(year FROM ${instant}) + 1, 'FMS000000') ELSE '0000' END`
  return sql`CASE WHEN ${instant} < '0001-01-01' THEN ${year} || to_char(${instant}, '-MM-DD${clock}') WHEN ${instant} < '10000-01-01' THEN to_char(${instant}, ${usual}) WHEN ${instant} < '275760-09-13 00:00:00.001' THEN '+' || lpad(to_char(${instant}, ${written}), 26, '0') WHEN ${column} IS NOT NULL THEN chr(31) END`
}

/**
 * The value as the text one record's is compared by. A yes or no is 1 or 0, as
 * SQLite keeps it, a number of a document is a number, and a list, a document,
 * bytes or a day JavaScript cannot name are no text at all.
 */
const asText = (column: Column) => {
  const type = sql`pg_typeof(${column})`
  const shape = shapeOf(column)
  const isNoText = sql`${shape} IN ('object', 'array') OR (${type} = 'bytea'::regtype AND ${column} IS NOT NULL)`
  const text = sql`replace(${textOf(column)}, chr(31), chr(31) || chr(31))`
  const written = sql`CASE WHEN ${type} IN ${TEXTS} THEN ${text} WHEN ${type} IN ${NUMBERS} OR (${isDocumentNumber(column)}) THEN ${numberText(doubleOf(column))} WHEN ${isWithoutEnd(column)} THEN NULL WHEN ${type} IN ${MOMENTS} THEN ${momentText(column)} WHEN ${isNoText} THEN chr(31) WHEN ${shape} = 'boolean' THEN chr(31) || CASE ${textOf(column)} WHEN 'true' THEN '1' ELSE '0' END ELSE ${text} END`
  return {
    postgres: sql`regexp_replace(${written}, ${CLOSING_ZEROS.source}, ${'\\1\\2\\3'})`,
    sqlite: sql`(CASE WHEN ${isEndlessNumber(column)} THEN NULL WHEN ${isDigits(column)} AND ${column} GLOB '*.*' THEN rtrim(rtrim(${column}, '0'), '.') WHEN ${column} GLOB ${`${DAY}T00:00:00.000Z`} THEN substr(${column}, 1, 10) ELSE ${column} END)`,
  }
}

/** The value as the text of an instant: one that writes a day, with a time or not. */
const asInstant = (column: Column) => {
  const text = asText(column)
  return {
    postgres: sql`(CASE WHEN ${text.postgres} ~ ${MOMENT_TEXT.source} THEN ${text.postgres} END)`,
    sqlite: sql`(CASE WHEN ${column} GLOB '0000*' THEN NULL WHEN ${column} GLOB ${DAY} OR ${column} GLOB ${`${DAY}[T ][0-9]*`} THEN ${text.sqlite} END)`,
  }
}

/** The value as the day an instant is on. */
const asDay = (column: Column) => {
  const instant = asInstant(column)
  return {
    postgres: sql`substr(${instant.postgres}, 1, 10)`,
    sqlite: sql`substr(${instant.sqlite}, 1, 10)`,
  }
}

const READINGS = { text: asText, day: asDay, instant: asInstant }

/** What a rule's values are compared with, and the values as they are compared with it. */
interface ReadBeforeCompared {
  readonly read: Readonly<SQL>
  readonly value: unknown
  /** What each row the values find holds as it is kept, so that an index still serves. */
  readonly found?: Readonly<SQL> | undefined
}

/**
 * The words as a column holds them, so that an index serves: PostgreSQL's text of
 * it holds one alone, or as the text of a document.
 */
const foundByWord = (column: Column, words: readonly string[]) => {
  const texts = words.flatMap((word) => [sql`${word}`, sql`${JSON.stringify(word)}`])
  return {
    postgres: sql`CAST(${column} AS TEXT) IN (${sql.join(texts, sql`, `)})`,
    sqlite: sql`${column} IN (${sql.join(
      words.map((word) => sql`${word}`),
      sql`, `
    )})`,
  }
}

/**
 * The value of `column` read before it is compared, no value when it does not
 * read as `readAs`, and the rule's values as they are compared with it. One
 * record's value is read the same way (`readStored`). It holds for a column of
 * any type and never raises: PostgreSQL casts only what its type, or the
 * pattern, let through, in any plan.
 */
export const readBeforeCompared = (
  engine: Readonly<DialectSqlStrategy>,
  column: Column,
  { readAs, value }: { readonly readAs: ReadAs; readonly value: unknown }
): ReadBeforeCompared => {
  const values: readonly unknown[] = [value].flat()
  if (readAs === 'number') return { read: engine.byEngine(asNumber(column)), value }
  if (readAs === 'text' && values.length > 0 && values.every(isWord)) {
    const found = engine.byEngine(foundByWord(column, values))
    return { read: engine.byEngine(asWord(column)), value, found }
  }
  const postgres = Array.isArray(value) ? value.map(marked) : marked(value)
  return {
    read: engine.byEngine(READINGS[readAs](column)),
    value: engine.byEngine({ postgres, sqlite: value }),
  }
}
