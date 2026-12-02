/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  claimsRelativeDate,
  parseRelativeDateToken,
  type RelativeDateToken,
} from '@/domain/models/app/pages/components/relative-date-filter'
import { MOMENT_FIELD_TYPES } from '@/domain/models/app/tables/fields/field-types/date-time/moment-field-types-service'
import { formatSqlValue } from '../sql/sql-utils'
import { generateSqlCondition } from '../table-queries/filter-ddl-text'
import { SQL_OPERATOR_MAP } from '../table-queries/filter-operators'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/**
 * A relative date (`$today`, `$today+7d`, `$startOfMonth`, `$now-1h`) in the
 * database's stored copy of a view, compiled to the database's OWN clock.
 *
 * The copy is created once, at boot, and read by SQL clients long after: a
 * token resolved at boot would freeze the day the server started, and the
 * token kept as text compares as text (on SQLite `$` sorts before every date,
 * on PostgreSQL a date column refuses the text and the boot fails). So each
 * token becomes an expression on the database's current date or timestamp,
 * read when the copy is queried, shifted by the token's offset. On PostgreSQL
 * the day is the instance zone's (`SOVRIUM_TIMEZONE`, else UTC), and a day
 * compared with a moment is that day's midnight in the zone: the same day and
 * instant the records API reads for the same token, a request being a query.
 * SQLite has no named-zone date function, so its copy keeps the UTC day (an
 * offset frozen at boot would be wrong across a daylight-saving change).
 *
 * Only the right-hand side changes. The comparison keeps the operator a
 * literal would have; a `date` column compares with a date, a `datetime`
 * column (or a formula, or a lookup through a link to one record, computing
 * one) with an instant, and any other column,
 * as text, with the token's
 * ISO text (on PostgreSQL the column is cast to text first, so no type can
 * refuse the comparison and fail the boot).
 *
 * A value that claims to be a relative date and is not one (`$today+1m`), or a
 * token under an operator other than a comparison or `between`, matches no
 * row: never the text compared, which on SQLite admits every row.
 *
 * Every number written into the SQL comes from the token's own grammar (a
 * whole number of at most four digits), never from free text.
 */

/** A condition no row satisfies. */
const NO_ROW_CONDITION = '1 = 0'

/** The field types whose PostgreSQL column is a `DATE`. */
const DAY_COLUMN_TYPES: ReadonlySet<string> = new Set(['date'])

/** How the column a token is compared with reads: as a day, an instant, or text. */
type ColumnReading = 'day' | 'instant' | 'text'

/** The field a token is compared with, as far as its column's reading goes. */
interface ComparedField {
  readonly type?: string
  readonly resultType?: unknown
}

/** A field of a view's table, with what a `lookup` or a `relationship` names. */
type ScopeField = { readonly name: string } & ComparedField & Readonly<Record<string, unknown>>

/** A table a lookup's related field is read from. */
interface ScopeTable {
  readonly name: string
  readonly fields: readonly ScopeField[]
}

/** The `resultType`s of a `formula` whose PostgreSQL column is a `TIMESTAMPTZ`. */
const INSTANT_RESULT_TYPES: ReadonlySet<string> = new Set(['datetime', 'timestamp'])

const readingOf = (field: ComparedField | undefined): ColumnReading => {
  const fieldType = field?.type
  if (fieldType !== undefined && DAY_COLUMN_TYPES.has(fieldType)) return 'day'
  if (fieldType !== undefined && MOMENT_FIELD_TYPES.has(fieldType)) return 'instant'
  // A formula computing a moment is a `TIMESTAMPTZ` column: compared as an
  // instant, never as its text.
  const resultType = typeof field?.resultType === 'string' ? field.resultType.toLowerCase() : ''
  if (fieldType === 'formula' && INSTANT_RESULT_TYPES.has(resultType)) return 'instant'
  return 'text'
}

/** The UTC instant of a `$now` token on PostgreSQL, as a `TIMESTAMPTZ`. */
const postgresInstant = (ms: number): string =>
  ms === 0 ? 'CURRENT_TIMESTAMP' : `(CURRENT_TIMESTAMP + interval '${ms / 1000} seconds')`

/** A fixed offset as the runtime spells one (`+01:00`, `-0530`, `+01`). */
const FIXED_OFFSET = /^([+-])(\d{2}):?(\d{2})?$/

/**
 * The instance zone as PostgreSQL's `AT TIME ZONE` reads it. A named zone is a
 * string literal (an IANA name the boot already validated, its quotes doubled
 * all the same). A fixed offset, which the boot also accepts, is an `INTERVAL`:
 * as text PostgreSQL would read `'+01:00'` as a POSIX zone, west of Greenwich,
 * an hour the wrong way.
 */
const zoneLiteral = (zone: string): string => {
  const offset = FIXED_OFFSET.exec(zone)
  if (offset === null) return `'${zone.replaceAll("'", "''")}'`
  const [, sign = '+', hours = '00', minutes = '00'] = offset
  return `INTERVAL '${sign}${hours}:${minutes}'`
}

/** The day a token names on PostgreSQL, in the instance zone, as a `DATE`. */
const postgresDay = (token: RelativeDateToken, zone: string): string => {
  const zonedNow = `(CURRENT_TIMESTAMP AT TIME ZONE ${zoneLiteral(zone)})`
  if (token.kind === 'instant') {
    return `(${postgresInstant(token.ms)} AT TIME ZONE ${zoneLiteral(zone)})::date`
  }
  if (token.kind === 'month') {
    const start = `date_trunc('month', ${zonedNow})`
    return token.months === 0 ? `${start}::date` : `(${start} + interval '1 month')::date`
  }
  return token.days === 0 ? `${zonedNow}::date` : `(${zonedNow}::date + ${token.days})`
}

/** The instant a day token's day begins in the instance zone, as a `TIMESTAMPTZ`. */
const postgresDayStart = (token: RelativeDateToken, zone: string): string =>
  `((${postgresDay(token, zone)})::timestamp AT TIME ZONE ${zoneLiteral(zone)})`

/** The token on PostgreSQL, read as a column of `reading` compares it. */
const postgresExpression = (
  token: RelativeDateToken,
  reading: ColumnReading,
  zone: string
): string => {
  if (reading === 'instant') {
    return token.kind === 'instant' ? postgresInstant(token.ms) : postgresDayStart(token, zone)
  }
  if (reading === 'day') return postgresDay(token, zone)
  return token.kind === 'instant'
    ? `to_char(${postgresInstant(token.ms)} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`
    : `to_char(${postgresDay(token, zone)}, 'YYYY-MM-DD')`
}

/** The signed SQLite date modifier of an offset (`'+7 days'`, `'-3600 seconds'`). */
const sqliteModifier = (amount: number, unit: 'days' | 'seconds'): string =>
  `'${amount < 0 ? '-' : '+'}${Math.abs(amount)} ${unit}'`

/**
 * The token on SQLite, which stores a day as `YYYY-MM-DD` and an instant as
 * `YYYY-MM-DDTHH:MM:SS.SSSZ`, and reads `'now'` in UTC: the token's text in
 * the stored form, so the comparison is right as text. An instant compared
 * with a `date` column is read as its day, as the records API reads it.
 */
const sqliteExpression = (token: RelativeDateToken, reading: ColumnReading): string => {
  if (token.kind === 'month') {
    return token.months === 0
      ? "date('now', 'start of month')"
      : "date('now', 'start of month', '+1 month')"
  }
  if (token.kind === 'day') {
    return token.days === 0 ? "date('now')" : `date('now', ${sqliteModifier(token.days, 'days')})`
  }
  const shift = token.ms === 0 ? '' : `, ${sqliteModifier(token.ms / 1000, 'seconds')}`
  return reading === 'day' ? `date('now'${shift})` : `strftime('%Y-%m-%dT%H:%M:%fZ', 'now'${shift})`
}

/** One operand: a token as the database's clock reads it, or a literal as written. */
const operandSql = (
  value: unknown,
  scope: { readonly dialect: DatabaseDialect; readonly zone: string },
  reading: ColumnReading
): string | undefined => {
  // sql-literal: ddl -- a view's stored copy is DDL, where no value can be bound
  if (!claimsRelativeDate(value)) return formatSqlValue(value)
  const token = parseRelativeDateToken(value)
  if (token === undefined) return undefined
  return scope.dialect === 'sqlite'
    ? sqliteExpression(token, reading)
    : postgresExpression(token, reading, scope.zone)
}

/** Whether a condition's value holds a relative date, alone or in a list. */
const holdsRelativeDate = (value: unknown): boolean =>
  claimsRelativeDate(value) || (Array.isArray(value) && value.some(claimsRelativeDate))

/** The right-hand side of the comparison: one operand, or the two bounds of `between`. */
const comparedSql = (
  operator: string,
  value: unknown,
  operand: (bound: unknown) => string | undefined
): string | undefined => {
  const sqlOperator = SQL_OPERATOR_MAP[operator]
  if (sqlOperator !== undefined && !Array.isArray(value)) {
    const rhs = operand(value)
    return rhs === undefined ? undefined : `${sqlOperator} ${rhs}`
  }
  if (operator !== 'between' || !Array.isArray(value) || value.length !== 2) return undefined
  const [from, to] = value.map(operand)
  return from === undefined || to === undefined ? undefined : `BETWEEN ${from} AND ${to}`
}

/**
 * The SQL text of a condition whose value holds a relative date, on `column`;
 * `undefined` when it holds none, for the caller's literal compiler.
 */
export const relativeDateDdlCondition = (
  column: string,
  condition: { readonly operator: string; readonly value?: unknown },
  scope: {
    readonly dialect: DatabaseDialect
    readonly field: ComparedField | undefined
    /** The instance zone the PostgreSQL day is read in; UTC when omitted. */
    readonly zone?: string
  }
): string | undefined => {
  const { operator, value } = condition
  if (!holdsRelativeDate(value)) return undefined
  const reading = readingOf(scope.field)
  const lhs = reading === 'text' && scope.dialect !== 'sqlite' ? `CAST(${column} AS TEXT)` : column
  const operandScope = { dialect: scope.dialect, zone: scope.zone ?? 'UTC' }
  const compared = comparedSql(operator, value, (bound) => operandSql(bound, operandScope, reading))
  return compared === undefined ? NO_ROW_CONDITION : `${lhs} ${compared}`
}

/** The table a relationship links to ONE record of, when `link` is one. */
const toOneTableOf = (link: ScopeField | undefined): string | undefined => {
  if (link?.type !== 'relationship') return undefined
  const { relationType, relatedTable } = link
  const toMany = relationType === 'many-to-many' || relationType === 'one-to-many'
  return toMany || typeof relatedTable !== 'string' ? undefined : relatedTable
}

/**
 * The field a view's column of `field` reads as. A `lookup` through a link to
 * ONE record is the related field's own column (a date, an instant, a formula
 * computing one); a lookup through a link to many joins its values as text,
 * and any other field is itself.
 */
const columnFieldOf = (
  field: ScopeField | undefined,
  scope: { readonly fields: readonly ScopeField[]; readonly allTables?: readonly ScopeTable[] }
): ComparedField | undefined => {
  if (field?.type !== 'lookup') return field
  const link = scope.fields.find((candidate) => candidate.name === field['relationshipField'])
  const relatedTable = toOneTableOf(link)
  const related = scope.allTables?.find((table) => table.name === relatedTable)
  return related?.fields.find((candidate) => candidate.name === field['relatedField']) ?? field
}

/**
 * The SQL text of one condition of a view's stored copy, on `column`: a
 * relative date read against the database's clock, any other value compiled
 * as a literal (`generateSqlCondition`).
 */
export const viewConditionDdl = (
  column: string,
  condition: { readonly field: string; readonly operator: string; readonly value?: unknown },
  scope: {
    readonly dialect: DatabaseDialect
    readonly fields: readonly ScopeField[]
    /** The app's tables, where a lookup's related field is read; none: a lookup reads as text. */
    readonly allTables?: readonly ScopeTable[]
    /** The instance zone the PostgreSQL day is read in; UTC when omitted. */
    readonly zone?: string
  }
): string => {
  const field = columnFieldOf(
    scope.fields.find((candidate) => candidate.name === condition.field),
    scope
  )
  return (
    relativeDateDdlCondition(column, condition, {
      dialect: scope.dialect,
      field,
      zone: scope.zone,
    }) ??
    generateSqlCondition(column, condition.operator, condition.value, { dialect: scope.dialect })
  )
}
