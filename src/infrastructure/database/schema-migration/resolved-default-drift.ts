/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A date or datetime column whose live default is not the one its config now
 * resolves to.
 *
 * A date default spelled as a moment (`$now`, `now()`, `CURRENT_TIMESTAMP`,
 * `today`, `$today`, `CURRENT_DATE`) or written the way the field writes a date
 * (`15/03/2026` under `DD/MM/YYYY`) is resolved to a SQL clause when the column
 * is written. A column an earlier version created from the same config text
 * holds the text as written instead, and the config-text comparison of a
 * migration (`findDefaultValueChanges`) never sees a change, since the config
 * did not change. So the live column's default is compared with the clause the
 * generator writes today: a column that differs is migrated once, and after
 * that the two agree and nothing is generated.
 *
 * Rows already written with the old text are left as they are: nothing here
 * guesses a date for them.
 */

import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import {
  formattedDateDefaultOf,
  isMomentDefault,
} from '@/domain/models/app/tables/fields/field-types/date-time/moment-default-service'
import { getColumnDefaultExpression } from '../sql/sql-column-generators'
import type { Table } from '@/domain/models/app/tables'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/** The live default of each column, as the catalog reports it. */
type LiveColumns = ReadonlyMap<string, { readonly columnDefault: string | null }>

/**
 * A default as written by a catalog or a generator, reduced to compare: no
 * case, no white space, no type cast (`'YYYY-MM-DD'::date`), no outer
 * parentheses.
 */
export const comparableDefault = (expression: string | null | undefined): string => {
  const flat = (expression ?? '')
    .toLowerCase()
    .replaceAll(/::[a-z_ ]+(?:\(\d+\))?/g, '')
    .replaceAll(/\s+/g, '')
  const unwrap = (text: string): string =>
    text.startsWith('(') && text.endsWith(')') ? unwrap(text.slice(1, -1)) : text
  return unwrap(flat)
}

/** The text of a quoted literal (`'YYYY-MM-DD'`), or `undefined` for any other expression. */
const quotedText = (comparable: string): string | undefined => /^'([^']*)'$/.exec(comparable)?.[1]

/** The moment a reduced date literal names (`yyyy-mm-ddthh:mm:ss+00`), or `NaN`. */
const momentOf = (text: string): number =>
  Date.parse(
    text
      .toUpperCase()
      .replace(/^(\d{4}-\d{2}-\d{2})(\d)/, '$1T$2')
      .replace(/([+-]\d{2})$/, '$1:00')
  )

/**
 * Whether a live default and a generated one are the same default. Two date
 * literals are compared by the moment they name, since a catalog rewrites a
 * timestamp literal in its own form (`'YYYY-MM-DD hh:mm:ss+00'`); any other
 * pair is compared as text, once reduced ({@link comparableDefault}).
 */
export const sameDefault = (
  live: string | null | undefined,
  generated: string | undefined
): boolean => {
  const [a, b] = [comparableDefault(live), comparableDefault(generated)]
  if (a === b) return true
  const [left, right] = [quotedText(a), quotedText(b)]
  if (left === undefined || right === undefined) return false
  const [x, y] = [momentOf(left), momentOf(right)]
  return !Number.isNaN(x) && x === y
}

/** Whether a field's default is one the generator resolves to a date clause. */
const resolvesToADate = (field: Table['fields'][number]): boolean => {
  const declared = (field as { readonly default?: unknown }).default
  return (
    isMomentDefault(field.type, declared) ||
    formattedDateDefaultOf(field as Parameters<typeof formattedDateDefaultOf>[0], declared) !==
      undefined
  )
}

/**
 * The columns of `table` whose default resolves to a date clause that the live
 * column does not hold, each with that clause.
 */
export const staleResolvedDefaults = (
  table: Table,
  live: LiveColumns,
  dialect: DatabaseDialect
): readonly { readonly column: string; readonly expression: string }[] =>
  table.fields.flatMap((field) => {
    const column = live.get(field.name)
    if (column === undefined || !resolvesToADate(field)) return []
    const expression = getColumnDefaultExpression(field, dialect)
    if (expression === undefined) return []
    return sameDefault(column.columnDefault, expression) ? [] : [{ column: field.name, expression }]
  })

/**
 * The PostgreSQL statements that give each stale column its resolved default.
 * SQLite cannot alter a column's default in place: there the table is rebuilt
 * from the current definition, as for any other change to a column's shape.
 */
export const resolvedDefaultStatements = (
  physicalTableName: string,
  stale: readonly { readonly column: string; readonly expression: string }[]
): readonly string[] =>
  stale.map(
    ({ column, expression }) =>
      `ALTER TABLE ${physicalTableName} ALTER COLUMN ${quoteSqlIdentifier(column)} SET DEFAULT ${expression}`
  )
