/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import {
  AGGREGATE_VALUE_COUNTS,
  type AggregateValueCount,
  type ValueCountFields,
  type ValueCountFigures,
} from '@/domain/models/app/tables/aggregate-value-count-service'
import { emptyValueCondition } from '../filter-operators'
import { validateColumnName } from '../statement/validation'

/**
 * The two value counts, computed by the database in the statement that
 * computes the other figures, the same on both engines:
 *
 * - `countDistinct`: `COUNT(DISTINCT …)` over the non-empty stored values,
 *   compared as stored — an empty value (by the `isEmpty` filter's own rule) is
 *   not a value, so it is counted as `NULL`, which `COUNT` skips;
 * - `countEmpty`: the records the `isEmpty` filter would match, `0` over none.
 *
 * Every name is a validated column passed through `sql.identifier`; nothing
 * is bound because nothing but the column is read.
 */

const figureAlias = (name: AggregateValueCount, field: string): string => `${name}_${field}`

const figureOf = (name: AggregateValueCount, field: string): Readonly<SQL> => {
  const column = sql.identifier(field)
  const empty = emptyValueCondition(column)
  return name === 'countDistinct'
    ? sql`COUNT(DISTINCT CASE WHEN ${empty} THEN NULL ELSE ${column} END)`
    : sql`COALESCE(SUM(CASE WHEN ${empty} THEN 1 ELSE 0 END), 0)`
}

/** One SELECT item per requested value count and field, aliased `<count>_<field>`. */
export function buildValueCountSelects(aggregate: ValueCountFields): readonly Readonly<SQL>[] {
  return AGGREGATE_VALUE_COUNTS.flatMap((name) =>
    (aggregate[name] ?? []).map((field) => {
      validateColumnName(field)
      return sql`${figureOf(name, field)} AS ${sql.identifier(figureAlias(name, field))}`
    })
  )
}

/** The value counts of a result row, per field: a whole number, 0 when the driver answers none. */
export function parseValueCountResult(
  row: Readonly<Record<string, unknown>>,
  aggregate: ValueCountFields
): ValueCountFigures {
  return Object.fromEntries(
    AGGREGATE_VALUE_COUNTS.flatMap((name) => {
      const fields = aggregate[name] ?? []
      if (fields.length === 0) return []
      const figures = Object.fromEntries(
        fields.map((field) => {
          const value = Number(row[figureAlias(name, field)] ?? 0)
          return [field, Number.isFinite(value) ? value : 0] as const
        })
      )
      return [[name, figures] as const]
    })
  )
}
