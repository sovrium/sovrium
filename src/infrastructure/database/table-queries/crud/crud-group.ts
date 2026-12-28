/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import { Effect } from 'effect'
import { readInOneSnapshot } from '@/infrastructure/database/read-in-one-snapshot'
import { executeRawTypedOn } from '@/infrastructure/database/sql/dialect-execute'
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
  caseFoldedTextOf,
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
import { calendarBucket } from './crud-group-buckets'
import type { TenantDialect } from '../statement/tenant-relation'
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
import type { DatabaseError } from '@/infrastructure/database'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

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
  /** With `firstLevelLimit`, on a first-level row: how many groups the level holds. */
  readonly levelTotal?: number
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
  /**
   * Answer only the first this many groups of the first level, ordered by
   * value, each row carrying how many groups the level holds (`levelTotal`),
   * counted by the same statement before its `LIMIT`.
   */
  readonly firstLevelLimit?: number
}

const ROW_NUMBER = '__sovrium_rn'
const GROUP_COUNT = '__sovrium_group_count'
const LEVEL_TOTAL = '__sovrium_level_total'
const LEVEL_RANK = '__sovrium_level_rank'
const groupAlias = (index: number): string => `__sovrium_g${String(index)}`
const valuedAlias = (field: string): string => `__sovrium_valued_${field}`
const binAlias = (index: number): string => `__sovrium_bin${String(index)}`

/**
 * A row's range index under `bin`, on each engine. The quotient is rounded to
 * nine decimals before the floor, so 0.3 ÷ 0.1 lands in range 3 on both; the
 * origin and the divisor are bound. PostgreSQL rounds a `numeric` only.
 */
const binIndex = (dialect: TenantDialect, field: string, bin: GroupBinSpec): Readonly<SQL> => {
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
const binColumns = (dialect: TenantDialect, config: GroupedAggregationConfig): Readonly<SQL> => {
  const columns = config.levels.flatMap((level, index) => {
    if (level.bin === undefined) return []
    validateColumnName(level.field)
    return [sql`${binIndex(dialect, level.field, level.bin)} AS ${sql.identifier(binAlias(index))}`]
  })
  return columns.length === 0 ? sql`` : sql`, ${sql.join(columns, sql`, `)}`
}

/** The expression a level groups on: the column itself, its calendar bucket, or its range. */
const levelExpression = (
  dialect: TenantDialect,
  level: GroupLevelSpec,
  index: number
): Readonly<SQL> => {
  validateColumnName(level.field)
  if (level.bin !== undefined) return sql`${sql.identifier(binAlias(index))}`
  const column = sql`${sql.identifier(level.field)}`
  if (level.interval === undefined) return column
  return calendarBucket(dialect, column, level.interval)
}

/** Non-null counts beside each average, so two partial groups can be merged into one true average. */
const valuedSelects = (aggregate: AggregationSpec): readonly string[] =>
  (aggregate.avg ?? []).map((field) => {
    validateColumnName(field)
    return `COUNT("${field}") AS ${valuedAlias(field)}`
  })

/** The `GROUP BY` statement of one depth: the first `depth` levels. */
const groupStatement = (
  dialect: TenantDialect,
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
  const grouped = sql`SELECT ${keys}, ${figures} FROM ${ranked} GROUP BY ${sql.join(expressions, sql`, `)}`
  if (depth === 1 && config.firstLevelLimit !== undefined) {
    return boundedFirstLevel(dialect, grouped, config)
  }
  const orderBy =
    config.order.kind === 'first-seen'
      ? // sql-literal: identifier -- ROW_NUMBER is a module constant
        sql.raw(` ORDER BY MIN("${ROW_NUMBER}")`)
      : // sql-literal: identifier -- group aliases are generated, not caller text
        sql.raw(
          ` ORDER BY ${expressions.map((_, index) => `"${groupAlias(index)}" ASC NULLS LAST`).join(', ')}`
        )
  const limit = config.maxGroups === undefined ? sql`` : sql` LIMIT ${config.maxGroups + 1}`
  return sql`${grouped}${orderBy}${limit}`
}

/**
 * The first level's first `firstLevelLimit` groups, each carrying how many the
 * level holds, in one statement over the groups (never the rows). They come in
 * the order a list sorts the field: a text field by its value with capitals
 * ignored, then two values that differ only by them by their characters (code
 * point: SQLite's binary order, `COLLATE "C"` on PostgreSQL, never a
 * collation), so both engines keep the same first groups; any other field by
 * its own value. An empty value and a missing one read as ONE group
 * (`record-groups.ts` folds them), so they share a rank, sorted last together.
 */
const boundedFirstLevel = (
  dialect: TenantDialect,
  grouped: Readonly<SQL>,
  config: GroupedAggregationConfig
): Readonly<SQL> => {
  // sql-literal: identifier -- group alias and rank names are module constants
  const value = sql.raw(`"${groupAlias(0)}"`)
  const empty = sql`(${value} IS NULL OR CAST(${value} AS TEXT) = '')`
  const caseFolded = config.order.kind === 'first-seen' ? config.order.caseFoldedSortFields : []
  const text = caseFoldedTextOf({ dialect, caseFolded }, config.levels[0]!.field, groupAlias(0))
  const codePoint = (key: Readonly<SQL>) =>
    dialect.sql.byEngine({ sqlite: key, postgres: sql`${key} COLLATE "C"` })
  const keys = text === undefined ? [value] : [codePoint(sql`lower(${text})`), codePoint(text)]
  const byValue = sql.join(
    keys.map((key) => sql`CASE WHEN ${empty} THEN NULL ELSE ${key} END ASC NULLS LAST`),
    sql`, `
  )
  const rank = sql`DENSE_RANK() OVER (ORDER BY CASE WHEN ${empty} THEN 1 ELSE 0 END, ${byValue})`
  // sql-literal: identifier -- LEVEL_RANK and LEVEL_TOTAL are module constants
  const [byRank, total] = [sql.raw(`"${LEVEL_RANK}"`), sql.raw(`"${LEVEL_TOTAL}"`)]
  return sql`SELECT * FROM (SELECT *, MAX(${byRank}) OVER () AS ${total} FROM (SELECT *, ${rank} AS ${byRank} FROM (${grouped}) AS "__sovrium_level") AS "__sovrium_ranked") AS "__sovrium_bounded" WHERE ${byRank} <= ${config.firstLevelLimit} ORDER BY ${byRank}`
}

/** The filtered relation every depth groups — numbered in list order when groups keep first-seen order. */
const groupSource = (
  dialect: TenantDialect,
  relation: Readonly<SQL>,
  whereClause: Readonly<SQL>,
  config: GroupedAggregationConfig
): Readonly<SQL> => {
  const bins = binColumns(dialect, config)
  // A single level bounded by value never reads the list order: no row is numbered.
  const byValueOnly = config.firstLevelLimit !== undefined && config.levels.length === 1
  if (config.order.kind !== 'first-seen' || byValueOnly) {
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
  ...(row[LEVEL_TOTAL] === undefined ? {} : { levelTotal: Number(row[LEVEL_TOTAL]) }),
  aggregations: {
    ...parseAggregationResult(row, aggregate),
    ...parsePercentileResult(row, aggregate),
    ...parseValueCountResult(row, aggregate),
  },
  valued: Object.fromEntries(
    (aggregate.avg ?? []).map((field) => [field, Number(row[valuedAlias(field)])])
  ),
})

/**
 * Each depth's `GROUP BY` statement, the outermost level alone first, built
 * from the catalog answers (trash column, read masks) the shared client gives.
 */
const groupStatementsOf = (
  db: Readonly<PortableDb>,
  dialect: TenantDialect,
  config: GroupedAggregationConfig
): Effect.Effect<readonly Readonly<SQL>[], TableReadError> =>
  Effect.gen(function* () {
    const hasDeletedAt = yield* checkDeletedAtColumn({ runner: db, dialect }, config.tableName)
    const whereClause = yield* whereClauseOf(dialect, config.tableName, {
      hasDeletedAt,
      includeDeleted: config.includeDeleted,
      filter: config.filter,
    })
    const relation = yield* maskedRelation(
      { runner: db, dialect },
      config.tableName,
      config.lookupMasks
    )
    const source = groupSource(dialect, relation, whereClause, config)
    return config.levels.map((_, index) => groupStatement(dialect, source, config, index + 1))
  })

/**
 * Every depth's rows: one depth is one statement, a plain read; two or more
 * are read on one snapshot, so a write landing between two depths can never
 * give inner groups that do not add up to their outer group.
 */
const readDepths = (
  db: Readonly<PortableDb>,
  dialect: TenantDialect,
  statements: readonly Readonly<SQL>[],
  onFailure: (error: unknown) => DatabaseError
): Effect.Effect<readonly (readonly Record<string, unknown>[])[], DatabaseError> =>
  statements.length > 1
    ? readInOneSnapshot(db, dialect.kind, statements, onFailure)
    : Effect.forEach(statements, (statement) =>
        Effect.tryPromise({
          try: () => executeRawTypedOn(dialect.kind, db, statement),
          catch: onFailure,
        })
      )

/**
 * Compute every group of every depth of a grouping, in the database.
 *
 * Returns one array per depth (the outermost level alone, then the first two
 * levels, …), each holding one row per distinct value combination. Several
 * depths are read on one snapshot (`readInOneSnapshot`), against the same
 * filter and soft-delete clause the listing and the total use, so the groups
 * describe exactly the rows the page and `pagination.total` describe. One
 * depth is one statement, which agrees with itself. Either way, on SQLite they
 * run on a reader beside the server ([internal ref] D1, D6) instead of holding the
 * server's thread for as long as they compute.
 */
export function computeGroupedAggregations(
  db: PortableDb,
  dialect: TenantDialect,
  config: GroupedAggregationConfig
): Effect.Effect<readonly (readonly GroupedAggregationRow[])[], TableReadError> {
  const onFailure = wrapDatabaseError(`Failed to group records of ${config.tableName}`)
  return traceDbQuery(
    'select',
    config.tableName,
    Effect.gen(function* () {
      const statements = yield* groupStatementsOf(db, dialect, config)
      const depths = yield* readDepths(db, dialect, statements, onFailure)
      return depths.map((rows, index) =>
        rows.map((row) => toGroupRow(row, index + 1, config.aggregate))
      )
    })
  )
}
