/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rows of a list nested in each row of another, read in ONE statement
 * with each parent's window applied in it: at most `size` rows for each value
 * of the field the copies differ in, in the binding's sort, each row carrying
 * how many rows of its value the reader may read.
 *
 * The window and the count are taken over the rows the WHERE admits (the
 * binding's filter, the trash, the reader's row rule), so a row the rule hides
 * is neither drawn nor counted, exactly as on the copy's own read.
 */

import { sql } from 'drizzle-orm'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import {
  PER_VALUE_RANK_COLUMN,
  PER_VALUE_TOTAL_COLUMN,
} from '@/domain/models/app/pages/data-plan/render-rows-read-service'
import { INTRINSIC_DELETED_AT_COLUMN } from '@/domain/models/app/tables/system-fields'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { buildFilterCondition } from '@/infrastructure/database/table-queries/data-source-filter-condition'
import { buildUserFilterConditions } from '@/infrastructure/database/table-queries/query-helpers/aggregation-helpers'
import { buildSortTerms } from '@/infrastructure/database/table-queries/query-helpers/order-by-helpers'
import type { DataSourceQueryOptions } from '@/application/ports/repositories/tables/data-source-repository'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'
import type { SQL } from 'drizzle-orm'

/** The binding's conditions, the trash and the reader's row rule, as one WHERE. */
const whereOf = (dialect: DatabaseDialect, options: DataSourceQueryOptions): SQL => {
  const conditions = [
    ...(options.filter ?? []).map((condition) => buildFilterCondition(dialect, condition)),
    ...(options.liveOnly === true
      ? [sql`${sql.identifier(INTRINSIC_DELETED_AT_COLUMN)} IS NULL`]
      : []),
    ...(options.rowRule === undefined
      ? []
      : buildUserFilterConditions(dialect, { and: [options.rowRule] })),
  ]
  return conditions.length === 0 ? sql`` : sql`WHERE ${sql.join(conditions, sql.raw(' AND '))}`
}

/** The columns read back: those asked, and the value's total; every column when none is asked. */
const columnsOf = (fields: readonly string[] | undefined): SQL =>
  fields !== undefined && fields.length > 0
    ? sql.join(
        [
          ...fields.map((field) => sql.identifier(sanitizeTableName(field))),
          sql.identifier(PER_VALUE_TOTAL_COLUMN),
        ],
        sql.raw(', ')
      )
    : sql.raw('*')

/** A whole number at least 1: the window and the statement's cap are literals. */
const wholeAtLeastOne = (value: number): string => String(Math.max(1, Math.floor(value)))

/**
 * The statement reading at most `perValue.size` rows of each value of
 * `perValue.field` from `relation`, ordered by the binding's sort within each
 * value, and capped as a whole by `pageSize` when given.
 */
export function perValueWindowQuery(
  dialect: DatabaseDialect,
  relation: Readonly<SQL>,
  options: DataSourceQueryOptions & {
    readonly perValue: NonNullable<DataSourceQueryOptions['perValue']>
  }
): Readonly<SQL> {
  const partition = sql.identifier(sanitizeTableName(options.perValue.field))
  const terms = (options.sort ?? []).map((term) => ({
    field: sanitizeTableName(term.field),
    direction: term.direction,
  }))
  const order =
    terms.length === 0
      ? sql``
      : sql`ORDER BY ${sql.join(buildSortTerms(terms, { dialect: dialectOf(dialect) }), sql.raw(', '))}`
  const rank = sql.identifier(PER_VALUE_RANK_COLUMN)
  const total = sql.identifier(PER_VALUE_TOTAL_COLUMN)
  const ranked = sql`SELECT *, ROW_NUMBER() OVER (PARTITION BY ${partition} ${order}) AS ${rank}, COUNT(*) OVER (PARTITION BY ${partition}) AS ${total} FROM ${relation} ${whereOf(dialect, options)}`
  // sql-literal: number -- the window and the cap are floored whole numbers
  const size = sql.raw(wholeAtLeastOne(options.perValue.size))
  const cap =
    options.pageSize === undefined
      ? sql``
      : // sql-literal: number -- a floored whole number
        sql`LIMIT ${sql.raw(wholeAtLeastOne(options.pageSize))}`
  return sql`SELECT ${columnsOf(options.fields)} FROM (${ranked}) AS ${sql.identifier('__sovrium_window')} WHERE ${rank} <= ${size} ORDER BY ${rank} ${cap}`
}
