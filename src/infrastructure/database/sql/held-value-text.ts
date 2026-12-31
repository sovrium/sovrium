/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The values one column holds, as text, each with the number of rows holding
 * it: what a change of that column is judged on, before any row is written.
 *
 * The text is the one `value-change-service.ts` reads on both engines: a list
 * as a JSON array, a moment as its UTC instant in ISO 8601, a day as
 * `YYYY-MM-DD`, anything else as the database writes it. It is chosen by the
 * LIVE column type, not by the field's: a column a change has not reached yet
 * still holds what it held.
 */

import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/** One value a column holds, and how many rows hold it. */
export interface HeldValue {
  readonly held: string
  readonly rows: number
}

/** A moment in UTC as text: to the millisecond, or to its last digit when it is finer. */
const instantText = (moment: string): string =>
  `regexp_replace(to_char(${moment}, 'YYYY-MM-DD"T"HH24:MI:SS.US'), '000$', '') || 'Z'`

/** The expression reading `column` as text, for the live type the catalog names. */
export const heldTextExpression = (
  dialect: DatabaseDialect,
  column: string,
  liveType: string
): string => {
  const quoted = quoteSqlIdentifier(column)
  const type = liveType.toLowerCase()
  if (dialect === 'sqlite') return `CAST(${quoted} AS TEXT)`
  if (type === 'array' || type.endsWith('[]')) return `CAST(to_json(${quoted}) AS TEXT)`
  if (type.startsWith('timestamp'))
    return instantText(
      type.includes('with time zone') || type === 'timestamptz'
        ? `${quoted} AT TIME ZONE 'UTC'`
        : quoted
    )
  if (type === 'date') return `to_char(${quoted}, 'YYYY-MM-DD')`
  return `CAST(${quoted} AS TEXT)`
}

/** Space, tab and line ends, and the space that never breaks a line, by their codes. */
const BLANK_CODES = [9, 10, 11, 12, 13, 32, 160]

/** The condition that `column` holds something written: a value, and not blank text alone. */
export const writtenCondition = (dialect: DatabaseDialect, column: string): string => {
  const quoted = quoteSqlIdentifier(column)
  const [trim, code] = dialect === 'sqlite' ? ['trim', 'char'] : ['btrim', 'chr']
  const blanks = BLANK_CODES.map((each) => `${code}(${String(each)})`).join(' || ')
  return `(${quoted} IS NOT NULL AND ${trim}(CAST(${quoted} AS TEXT), ${blanks}) <> '')`
}

/**
 * The read-only statement listing the values `column` of `relation` holds,
 * trashed rows included unless a condition of `only` leaves them out.
 */
export const heldValuesStatement = (params: {
  readonly dialect: DatabaseDialect
  readonly relation: string
  readonly column: string
  readonly liveType: string
  readonly only?: readonly string[] | undefined
}): string => {
  const { dialect, relation, column, liveType, only = [] } = params
  const where = [...only, `${quoteSqlIdentifier(column)} IS NOT NULL`].join(' AND ')
  return (
    `SELECT ${heldTextExpression(dialect, column, liveType)} AS held, COUNT(*) AS row_count ` +
    `FROM ${quoteSqlIdentifier(relation)} WHERE ${where} GROUP BY 1`
  )
}

/** The rows of {@link heldValuesStatement}, read. */
export const heldValuesOf = (rows: readonly unknown[]): readonly HeldValue[] =>
  rows.map((row) => {
    const read = row as Readonly<Record<string, unknown>>
    return { held: String(read['held']), rows: Number(read['row_count']) }
  })
