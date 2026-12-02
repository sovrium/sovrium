/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import { Effect } from 'effect'
import { executeRawTypedOn } from '@/infrastructure/database/sql/dialect-execute'
import { withTransaction } from '@/infrastructure/database/transaction'
import { traceDbQuery } from '@/infrastructure/telemetry/db-query-trace'
import {
  buildAggregationSelects,
  checkDeletedAtColumn,
  parseAggregationResult,
  type FilterNode,
} from '../query-helpers/aggregation-helpers'
import { whereClauseOf } from '../query-helpers/filter-clause-effect'
import { maskedRelation, type LookupReadMaskSpec } from '../query-helpers/lookup-read-mask'
import {
  buildOrderByClause,
  type OrderByAppView,
  type OrderByPrimaryKey,
} from '../query-helpers/order-by-helpers'
import {
  buildPercentileSelects,
  parsePercentileResult,
  rankForPercentiles,
} from '../query-helpers/percentile-selects'
import { buildValueCountSelects, parseValueCountResult } from '../query-helpers/value-count-selects'
import { wrapDatabaseError } from '../statement/error-handling'
import { validateColumnName } from '../statement/validation'
import type { TableReadError } from '@/application/ports/repositories/tables/table-repository'
import type {
  PercentileFields,
  PercentileFigures,
} from '@/domain/models/app/tables/aggregate-percentile-service'
import type {
  ValueCountFields,
  ValueCountFigures,
} from '@/domain/models/app/tables/aggregate-value-count-service'
import type { CaseFoldedSortField } from '@/domain/models/app/tables/text-sort-service'
import type { DatabaseError, PortableTx } from '@/infrastructure/database'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'

/**
 * Grouped figures computed by the database — one `GROUP BY` per grouping level.
 *
 * This is what keeps a grouped listing and an aggregate read from growing with
 * the table. Partitioning in the process would bring every matching row into
 * memory; here the database answers one row per GROUP, so the
 * rows read are bounded by the number of distinct values, not by the table.
 */

/** A UTC bucket a date (day and up) or datetime (any) column can be grouped by. */
export type GroupInterval = 'minute' | 'hour' | 'day' | 'week' | 'month' | 'quarter' | 'year'

/**
 * A number column cut into ranges: each row's range index is
 * `floor(round((v - origin) ÷ divisor, 9))`, clamped to `lastIndex` when set.
 */
export interface GroupBinSpec {
  readonly origin: number
  readonly divisor: number
  readonly lastIndex?: number
}

/** One grouping level: a column, optionally bucketed by calendar interval or cut into ranges. */
export interface GroupLevelSpec {
  readonly field: string
  readonly interval?: GroupInterval
  readonly bin?: GroupBinSpec
}

/** The aggregate spec a caller asks for, in the list endpoint's shape. */
type AggregationSpec = PercentileFields &
  ValueCountFields & {
    readonly count?: boolean
    readonly sum?: readonly string[]
    readonly avg?: readonly string[]
    readonly min?: readonly string[]
    readonly max?: readonly string[]
  }

/** One group as the database answered it. */
export interface GroupedAggregationRow {
  /** One raw driver value per level, outermost first. */
  readonly values: readonly unknown[]
  readonly count: number
  /** Figures of the group, parsed as the whole-list aggregation parses them. */
  readonly aggregations: ReturnType<typeof parseAggregationResult> &
    PercentileFigures &
    ValueCountFigures
  /** Per averaged field, how many of the group's rows carried a value. */
  readonly valued: Readonly<Record<string, number>>
}

/** How the groups are ordered: in the order the list's sort first meets them, or by value. */
export type GroupOrder =
  | {
      readonly kind: 'first-seen'
      readonly sort?: string
      readonly app?: OrderByAppView
      readonly primaryKey?: OrderByPrimaryKey
      readonly caseFoldedSortFields?: readonly CaseFoldedSortField[]
    }
  | { readonly kind: 'by-value' }

export interface GroupedAggregationConfig {
  readonly tableName: string
  readonly filter?: { readonly and?: readonly FilterNode[] }
  readonly includeDeleted?: boolean
  readonly lookupMasks?: readonly LookupReadMaskSpec[]
  /** Grouping levels, outermost first. One statement per prefix of this list. */
  readonly levels: readonly GroupLevelSpec[]
  readonly aggregate: AggregationSpec
  readonly order: GroupOrder
  /**
   * Stop reading past this many groups per level. The read asks for one more,
   * so a caller can tell "exactly the cap" from "over it" without a count.
   */
  readonly maxGroups?: number
}

const ROW_NUMBER = '__sovrium_rn'
const GROUP_COUNT = '__sovrium_group_count'
const groupAlias = (index: number): string => `__sovrium_g${String(index)}`
const valuedAlias = (field: string): string => `__sovrium_valued_${field}`
const binAlias = (index: number): string => `__sovrium_bin${String(index)}`

const INTERVALS: ReadonlySet<GroupInterval> = new Set(['day', 'week', 'month', 'quarter', 'year'])

/**
 * PostgreSQL: the bucket's first day, as ISO date text — or, for an hour or a
 * minute, its first UTC instant as an ISO timestamp. The unit is spliced as a
 * literal — it comes from a closed list, checked here — because a bound
 * parameter leaves `date_trunc`'s overload to be guessed.
 */
const pgBucket = (column: Readonly<SQL>, interval: GroupInterval): Readonly<SQL> => {
  if (interval === 'hour') {
    return sql`to_char(date_trunc('hour', ${column} AT TIME ZONE 'UTC'), 'YYYY-MM-DD"T"HH24:00:00.000"Z"')`
  }
  if (interval === 'minute') {
    return sql`to_char(date_trunc('minute', ${column} AT TIME ZONE 'UTC'), 'YYYY-MM-DD"T"HH24:MI:00.000"Z"')`
  }
  const unit = INTERVALS.has(interval) ? interval : 'day'
  // sql-literal: keyword -- `unit` is checked against the closed INTERVALS list above
  return sql`to_char(date_trunc(${sql.raw(`'${unit}'`)}, ${column}), 'YYYY-MM-DD')`
}

/**
 * SQLite: the bucket's first day, as ISO date text (a week starts on Monday, as
 * on PostgreSQL) — or an hour's or a minute's first UTC instant, as stored.
 */
const sqliteBucket = (column: Readonly<SQL>, interval: GroupInterval): Readonly<SQL> => {
  if (interval === 'hour') return sql`strftime('%Y-%m-%dT%H:00:00.000Z', ${column})`
  if (interval === 'minute') return sql`strftime('%Y-%m-%dT%H:%M:00.000Z', ${column})`
  if (interval === 'day') return sql`date(${column})`
  if (interval === 'month') return sql`strftime('%Y-%m-01', ${column})`
  if (interval === 'year') return sql`strftime('%Y-01-01', ${column})`
  if (interval === 'week') {
    return sql`date(${column}, '-' || ((CAST(strftime('%w', ${column}) AS INTEGER) + 6) % 7) || ' days')`
  }
  return sql`printf('%s-%02d-01', strftime('%Y', ${column}), ((CAST(strftime('%m', ${column}) AS INTEGER) - 1) / 3) * 3 + 1)`
}

/**
 * A row's range index under `bin`, on each engine. The quotient is rounded to
 * nine decimals before the floor, so 0.3 ÷ 0.1 lands in range 3 on both; the
 * origin and the divisor are bound. PostgreSQL rounds a `numeric` only.
 */
const binIndex = (dialect: Dialect, field: string, bin: GroupBinSpec): Readonly<SQL> => {
  const column = sql.identifier(field)
  const index =
    dialect.kind === 'sqlite'
      ? sql`floor(round((CAST(${column} AS REAL) - ${bin.origin}) / ${bin.divisor}, 9))`
      : sql`floor(round((CAST(${column} AS numeric) - CAST(${bin.origin} AS numeric)) / CAST(${bin.divisor} AS numeric), 9))`
  if (bin.lastIndex === undefined) return index
  // PostgreSQL's `least` skips a NULL, which would clamp an empty value into the last range.
  return dialect.kind === 'sqlite'
    ? sql`min(${bin.lastIndex}, ${index})`
    : sql`CASE WHEN ${column} IS NULL THEN NULL ELSE least(CAST(${bin.lastIndex} AS numeric), ${index}) END`
}

/**
 * Each binned level's range index as a column of the grouped relation, so the
 * statement groups on a name: a bound value spelled twice (in the SELECT and
 * the GROUP BY) is two parameters PostgreSQL cannot tell are equal.
 */
const binColumns = (dialect: Dialect, config: GroupedAggregationConfig): Readonly<SQL> => {
  const columns = config.levels.flatMap((level, index) => {
    if (level.bin === undefined) return []
    validateColumnName(level.field)
    return [sql`${binIndex(dialect, level.field, level.bin)} AS ${sql.identifier(binAlias(index))}`]
  })
  return columns.length === 0 ? sql`` : sql`, ${sql.join(columns, sql`, `)}`
}

/** The expression a level groups on: the column itself, its calendar bucket, or its range. */
const levelExpression = (dialect: Dialect, level: GroupLevelSpec, index: number): Readonly<SQL> => {
  validateColumnName(level.field)
  if (level.bin !== undefined) return sql`${sql.identifier(binAlias(index))}`
  const column = sql`${sql.identifier(level.field)}`
  if (level.interval === undefined) return column
  return dialect.kind === 'sqlite'
    ? sqliteBucket(column, level.interval)
    : pgBucket(column, level.interval)
}

/** Non-null counts beside each average, so two partial groups can be merged into one true average. */
const valuedSelects = (aggregate: AggregationSpec): readonly string[] =>
  (aggregate.avg ?? []).map((field) => {
    validateColumnName(field)
    return `COUNT("${field}") AS ${valuedAlias(field)}`
  })

/** The `GROUP BY` statement of one depth: the first `depth` levels. */
const groupStatement = (
  dialect: Dialect,
  source: Readonly<SQL>,
  config: GroupedAggregationConfig,
  depth: number
): Readonly<SQL> => {
  const expressions = config.levels
    .slice(0, depth)
    .map((level, index) => levelExpression(dialect, level, index))
  const keys = sql.join(
    expressions.map(
      (expression, index) => sql`${expression} AS ${sql.identifier(groupAlias(index))}`
    ),
    sql`, `
  )
  const figures = sql.join(
    [
      // sql-literal: identifier -- aggregate columns pass validateColumnName; aliases are constants
      sql.raw(
        [
          `COUNT(*) AS ${GROUP_COUNT}`,
          ...buildAggregationSelects(dialect, config.aggregate),
          ...valuedSelects(config.aggregate),
        ].join(', ')
      ),
      ...buildPercentileSelects(config.aggregate, dialect.kind),
      ...buildValueCountSelects(config.aggregate),
    ],
    sql`, `
  )
  // SQLite ranks each percentile field within this depth's groups first.
  const ranked = rankForPercentiles(source, config.aggregate, expressions, dialect.kind)
  const orderBy =
    config.order.kind === 'first-seen'
      ? // sql-literal: identifier -- ROW_NUMBER is a module constant
        sql.raw(` ORDER BY MIN("${ROW_NUMBER}")`)
      : // sql-literal: identifier -- group aliases are generated, not caller text
        sql.raw(
          ` ORDER BY ${expressions.map((_, index) => `"${groupAlias(index)}" ASC NULLS LAST`).join(', ')}`
        )
  const limit = config.maxGroups === undefined ? sql`` : sql` LIMIT ${config.maxGroups + 1}`
  return sql`SELECT ${keys}, ${figures} FROM ${ranked} GROUP BY ${sql.join(expressions, sql`, `)}${orderBy}${limit}`
}

/** The filtered relation every depth groups — numbered in list order when groups keep first-seen order. */
const groupSource = (
  dialect: Dialect,
  relation: Readonly<SQL>,
  whereClause: Readonly<SQL>,
  config: GroupedAggregationConfig
): Readonly<SQL> => {
  const bins = binColumns(dialect, config)
  if (config.order.kind !== 'first-seen') {
    return sql`(SELECT *${bins} FROM ${relation}${whereClause}) AS "__sovrium_grouped"`
  }
  const { sort, app, primaryKey, caseFoldedSortFields } = config.order
  const orderBy = buildOrderByClause(sort, app, config.tableName, {
    dialect,
    primaryKey,
    caseFolded: caseFoldedSortFields,
  })
  // sql-literal: identifier -- ROW_NUMBER is a module constant
  return sql`(SELECT *${bins}, ROW_NUMBER() OVER (${orderBy}) AS "${sql.raw(ROW_NUMBER)}" FROM ${relation}${whereClause}) AS "__sovrium_grouped"`
}

/** One database row of a depth, read back into a {@link GroupedAggregationRow}. */
const toGroupRow = (
  row: Readonly<Record<string, unknown>>,
  depth: number,
  aggregate: AggregationSpec
): GroupedAggregationRow => ({
  values: Array.from({ length: depth }, (_, index) => row[groupAlias(index)]),
  count: Number(row[GROUP_COUNT]),
  aggregations: {
    ...parseAggregationResult(row, aggregate),
    ...parsePercentileResult(row, aggregate),
    ...parseValueCountResult(row, aggregate),
  },
  valued: Object.fromEntries(
    (aggregate.avg ?? []).map((field) => [field, Number(row[valuedAlias(field)])])
  ),
})

const runGroupsInTx = (
  tx: Readonly<PortableTx>,
  dialect: Dialect,
  config: GroupedAggregationConfig,
  onFailure: (error: unknown) => DatabaseError
): Effect.Effect<readonly (readonly GroupedAggregationRow[])[], TableReadError> =>
  Effect.gen(function* () {
    const hasDeletedAt = yield* checkDeletedAtColumn({ runner: tx, dialect }, config.tableName)
    const whereClause = yield* whereClauseOf(dialect.kind, config.tableName, {
      hasDeletedAt,
      includeDeleted: config.includeDeleted,
      filter: config.filter,
    })
    const relation = yield* maskedRelation(
      { runner: tx, dialect },
      config.tableName,
      config.lookupMasks
    )
    const source = groupSource(dialect, relation, whereClause, config)
    return yield* Effect.forEach(
      config.levels.map((_, index) => index + 1),
      (depth) =>
        Effect.tryPromise({
          try: () =>
            executeRawTypedOn(dialect.kind, tx, groupStatement(dialect, source, config, depth)),
          catch: onFailure,
        }).pipe(Effect.map((rows) => rows.map((row) => toGroupRow(row, depth, config.aggregate))))
    )
  })

/**
 * Compute every group of every depth of a grouping, in the database.
 *
 * Returns one array per depth (the outermost level alone, then the first two
 * levels, …), each holding one row per distinct value combination. All depths
 * run in one transaction, against the same filter and soft-delete clause the
 * listing and the total use, so the groups describe exactly the rows the page
 * and `pagination.total` describe.
 */
export function computeGroupedAggregations(
  db: PortableDb,
  dialect: Dialect,
  config: GroupedAggregationConfig
): Effect.Effect<readonly (readonly GroupedAggregationRow[])[], TableReadError> {
  const onFailure = wrapDatabaseError(`Failed to group records of ${config.tableName}`)
  return traceDbQuery(
    'select',
    config.tableName,
    withTransaction(db, (tx) => runGroupsInTx(tx, dialect, config, onFailure), onFailure)
  )
}
