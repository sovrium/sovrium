/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The SQL of a planned `query` read model, on PostgreSQL and SQLite alike:
 * one statement for the rows of the page, one for the size of the whole
 * answer. An include, a rollup and a percentile are correlated subqueries of
 * the rows statement, so the count of statements never grows with the rows.
 *
 * Every value is bound (filters through the records list's own tree walker,
 * json keys and limits as parameters); every name is a validated identifier
 * through `sql.identifier`. A computed column is the formula translator's
 * output for a formula the config check proved reads only its record's
 * fields, the same translation a formula field's DDL takes.
 */

import { sql, type SQL } from 'drizzle-orm'
import { translateFormula } from '@/infrastructure/database/formula/formula-translation'
import { junctionKeyColumns } from '../sql/sql-junction-tables'
import { buildUserFilterConditions } from './query-helpers/aggregation-helpers'
import { bucketOf } from './read-model-bucket-sql'
import { tenantRelation, type TenantDialect } from './statement/tenant-relation'
import { validateColumnName } from './statement/validation'
import type { QueryFilterNode } from '@/application/ports/repositories/tables/query-filter'
import type {
  PlannedReadModelInclude,
  PlannedReadModelMetric,
  ReadModelQueryPlan,
} from '@/application/ports/repositories/tables/read-model-query-repository'

const BASE: SQL = sql`${sql.identifier('__rm_base')}`

/** The linked records an include of fields lists per row; a rollup still counts them all. */
export const MAX_LISTED_LINKS = 100
const INNER: SQL = sql`${sql.identifier('__rm_inner')}`

/** The column an include's fields answer in (its json), or one of its figures. */
export const includeFieldsColumn = (index: number): string => `__rm_inc${String(index)}`
export const includeMetricColumn = (index: number, metric: number): string =>
  `__rm_inc${String(index)}_${String(metric)}`

/** The column a link's label answers in. */
export const labelColumn = (index: number): string => `__rm_label${String(index)}`

/**
 * The select-list items of the links' labels: the linked record's display
 * field, among the linked records the reader may read, one correlated
 * subquery each (no statement more).
 */
const labelItems = (dialect: TenantDialect, plan: ReadModelQueryPlan): SQL[] =>
  (plan.labels ?? []).map((label, index) => {
    const source = tenantRelation(dialect, label.table, INNER)
    const scope = whereOf([
      ...rowConditions(dialect, label.rows),
      sql`${column('id')} = ${qualified(BASE, label.column)}`,
    ])
    const item = sql`(SELECT CAST(${column(label.displayField)} AS TEXT) FROM ${source}${scope} LIMIT 1)`
    return sql`${item} AS ${sql.identifier(labelColumn(index))}`
  })

const column = (name: string): SQL => {
  validateColumnName(name)
  return sql`${sql.identifier(name)}`
}

const qualified = (alias: SQL, name: string): SQL => {
  validateColumnName(name)
  return sql`${alias}.${sql.identifier(name)}`
}

/** `deleted_at IS NULL` and the planned filter, as a list of conditions. */
const rowConditions = (
  dialect: TenantDialect,
  rows: QueryFilterNode | undefined
): readonly Readonly<SQL>[] => [
  sql`${sql.identifier('deleted_at')} IS NULL`,
  ...buildUserFilterConditions(dialect, rows === undefined ? undefined : { and: [rows] }),
]

const whereOf = (conditions: readonly Readonly<SQL>[]): SQL =>
  sql` WHERE ${sql.join([...conditions], sql` AND `)}`

const PERCENTILES: Readonly<Record<string, number>> = {
  p50: 0.5,
  p75: 0.75,
  p90: 0.9,
  p95: 0.95,
  p99: 0.99,
}

/**
 * A continuous percentile on SQLite, which has no `percentile_cont`: each row
 * `conditions` select numbered in value order, then the two values around
 * rank `(n - 1) × p`, interpolated, as PostgreSQL's `percentile_cont` does.
 * One subquery, whatever the rows, and NULL over no row. The rank is read off
 * window functions rather than a `LIMIT … OFFSET` over the count, since SQLite
 * evaluates an offset before the column it would correlate with.
 */
const sqlitePercentile = (
  dialect: TenantDialect,
  table: string,
  { field, fraction }: { readonly field: string; readonly fraction: number },
  conditions: readonly Readonly<SQL>[]
): SQL => {
  const value = column(field)
  const scope = whereOf([...conditions, sql`${value} IS NOT NULL`])
  const name = (identifier: string): SQL => sql`${sql.identifier(identifier)}`
  const v = name('__rm_v')
  const rn = name('__rm_rn')
  const n = name('__rm_n')
  const lo = name('__rm_lo')
  const hi = name('__rm_hi')
  const frac = name('__rm_frac')
  const ranked = sql`SELECT ${value} AS ${v}, ROW_NUMBER() OVER (ORDER BY ${value}) - 1 AS ${rn}, COUNT(*) OVER () AS ${n} FROM ${tenantRelation(dialect, table)}${scope}`
  const rank = sql`((${n} - 1) * ${fraction})`
  const bounds = sql`SELECT ${v}, ${rn}, CAST(${rank} AS INTEGER) AS ${lo}, MIN(CAST(${rank} AS INTEGER) + 1, ${n} - 1) AS ${hi}, ${rank} - CAST(${rank} AS INTEGER) AS ${frac} FROM (${ranked})`
  const at = (position: SQL): SQL => sql`MAX(CASE WHEN ${rn} = ${position} THEN ${v} END)`
  return sql`(SELECT ${at(lo)} + MAX(${frac}) * (${at(hi)} - ${at(lo)}) FROM (${bounds}))`
}

/** A figure over the rows in scope of an aggregate query. */
const aggregateOf = (dialect: TenantDialect, metric: PlannedReadModelMetric): SQL => {
  if (metric.op === 'count') return sql`CAST(COUNT(*) AS INTEGER)`
  const value = column(metric.field ?? '')
  if (metric.op === 'avg')
    // sql-literal: keyword -- the dialect's own float type, never a caller value
    return sql`CAST(AVG(${value}) AS ${sql.raw(dialect.kind === 'postgres' ? 'DOUBLE PRECISION' : 'REAL')})`
  if (metric.op === 'sum') return sql`SUM(${value})`
  if (metric.op === 'min') return sql`MIN(${value})`
  if (metric.op === 'max') return sql`MAX(${value})`
  return sql`percentile_cont(${PERCENTILES[metric.op] ?? 0.5}) WITHIN GROUP (ORDER BY ${value})`
}

/** How many keys group the answer: its groups, and the fields answered beside them. */
const groupCount = (plan: ReadModelQueryPlan): number => plan.groups.length + plan.fields.length

/** The window columns a SQLite percentile reads, by the metric's position. */
const rankColumn = (index: number): string => `__rm_rank${String(index)}`
const sizeColumn = (index: number): string => `__rm_size${String(index)}`

/**
 * A continuous percentile of the base read on SQLite, from the ranks the
 * windowed source numbered within each group (`windowedSource`): the two
 * values around rank `(n - 1) × p`, interpolated, as PostgreSQL's
 * `percentile_cont` does. One pass over the read's rows for every group, and
 * NULL over no value.
 */
const rankedPercentile = (field: string, fraction: number, index: number): SQL => {
  const value = qualified(BASE, field)
  const rank = qualified(BASE, rankColumn(index))
  const size = qualified(BASE, sizeColumn(index))
  const position = sql`((${size} - 1) * ${fraction})`
  const low = sql`CAST(${position} AS INTEGER)`
  const high = sql`MIN(${low} + 1, ${size} - 1)`
  const at = (wanted: SQL): SQL => sql`MAX(CASE WHEN ${rank} = ${wanted} THEN ${value} END)`
  const groupPosition = sql`((MAX(${size}) - 1) * ${fraction})`
  const share = sql`(${groupPosition} - CAST(${groupPosition} AS INTEGER))`
  return sql`(${at(low)} + ${share} * (${at(high)} - ${at(low)}))`
}

/** A figure of the base read, over the rows of the outer group (or of the whole read). */
const baseMetric = (dialect: TenantDialect, metric: PlannedReadModelMetric, index: number): SQL => {
  const fraction = PERCENTILES[metric.op]
  if (fraction === undefined || dialect.kind === 'postgres') return aggregateOf(dialect, metric)
  return rankedPercentile(metric.field ?? '', fraction, index)
}

/** A group's key over the rows of `alias`. */
const groupKey = (
  dialect: TenantDialect,
  alias: SQL | undefined,
  group: ReadModelQueryPlan['groups'][number]
): SQL => {
  const value = alias === undefined ? column(group.field) : qualified(alias, group.field)
  return group.bucket === undefined
    ? value
    : bucketOf(dialect.kind, value, group.bucket, group.zone)
}

/** The json object of one linked record's answered fields. */
const jsonObject = (dialect: TenantDialect, fields: readonly string[]): SQL => {
  const pairs = fields.map((field) =>
    dialect.kind === 'postgres'
      ? sql`${field}::text, ${column(field)}`
      : sql`${field}, ${column(field)}`
  )
  const name = dialect.kind === 'postgres' ? 'json_build_object' : 'json_object'
  // sql-literal: keyword -- the dialect's own json function name, never a caller value
  return sql`${sql.raw(name)}(${sql.join(pairs, sql`, `)})`
}

/**
 * The condition tying a linked row to the base row of the outer statement: by
 * the column holding the link, or, for a many-to-many link, by the pairs of
 * its link table.
 */
const linkCondition = (include: PlannedReadModelInclude): SQL => {
  const { link } = include
  if (link.kind === 'many-to-many') {
    const [source, related] = junctionKeyColumns(link.sourceTable, include.table)
    const pairs = sql`${sql.identifier(link.linkTable)} AS ${sql.identifier('__rm_link')}`
    const pairOf = (name: string): SQL =>
      sql`${sql.identifier('__rm_link')}.${sql.identifier(name)}`
    return sql`${column('id')} IN (SELECT ${pairOf(related)} FROM ${pairs} WHERE ${pairOf(source)} = ${qualified(BASE, 'id')})`
  }
  return link.kind === 'to-many'
    ? sql`${column(link.column)} = ${qualified(BASE, 'id')}`
    : sql`${column('id')} = ${qualified(BASE, link.column)}`
}

/** The select-list items an include answers: its json, or each of its figures. */
const includeItems = (
  dialect: TenantDialect,
  include: PlannedReadModelInclude,
  index: number
): SQL[] => {
  const source = tenantRelation(dialect, include.table, INNER)
  const conditions = [...rowConditions(dialect, include.rows), linkCondition(include)]
  const scope = whereOf(conditions)
  if (include.fields !== undefined) {
    const object = jsonObject(dialect, include.fields)
    if (include.link.kind === 'to-one') {
      const item = sql`(SELECT ${object} FROM ${source}${scope} LIMIT 1)`
      return [sql`${item} AS ${sql.identifier(includeFieldsColumn(index))}`]
    }
    // The first linked records by id, never more than a page lists.
    const selected = sql.join(['id', ...include.fields].map(column), sql`, `)
    const listed = sql`(SELECT ${selected} FROM ${source}${scope} ORDER BY ${column('id')} LIMIT ${MAX_LISTED_LINKS}) AS ${sql.identifier('__rm_listed')}`
    const item =
      dialect.kind === 'postgres'
        ? sql`(SELECT COALESCE(json_agg(${object} ORDER BY ${column('id')}), '[]'::json) FROM ${listed})`
        : sql`(SELECT json_group_array(${object} ORDER BY ${column('id')}) FROM ${listed})`
    return [sql`${item} AS ${sql.identifier(includeFieldsColumn(index))}`]
  }
  return (include.metrics ?? []).map((metric, position) => {
    const fraction = PERCENTILES[metric.op]
    const figure =
      fraction !== undefined && dialect.kind === 'sqlite'
        ? sqlitePercentile(
            dialect,
            include.table,
            { field: metric.field ?? '', fraction },
            conditions
          )
        : sql`(SELECT ${aggregateOf(dialect, metric)} FROM ${source}${scope})`
    return sql`${figure} AS ${sql.identifier(includeMetricColumn(index, position))}`
  })
}

/** The select list of a read that answers one row per base record. */
const recordItems = (dialect: TenantDialect, plan: ReadModelQueryPlan): SQL[] => [
  sql`${qualified(BASE, 'id')} AS ${sql.identifier('id')}`,
  ...plan.fields.map((field) => sql`${qualified(BASE, field)} AS ${sql.identifier(field)}`),
  ...plan.includes.flatMap((include, index) => includeItems(dialect, include, index)),
  ...plan.computed.map(
    (computed) =>
      // sql-literal: ddl -- a config formula the config check proved reads only its record's fields, translated as a formula field's DDL is
      sql`(${sql.raw(translateFormula(dialect.kind, computed.formula, plan.baseFields))}) AS ${sql.identifier(computed.name)}`
  ),
  ...labelItems(dialect, plan),
]

/** The select list of a read that answers groups, or one row of totals. */
const groupItems = (dialect: TenantDialect, plan: ReadModelQueryPlan): SQL[] => [
  ...plan.groups.map(
    (group) => sql`${groupKey(dialect, BASE, group)} AS ${sql.identifier(group.field)}`
  ),
  ...plan.fields.map((field) => sql`${qualified(BASE, field)} AS ${sql.identifier(field)}`),
  ...plan.metrics.map(
    (metric, index) => sql`${baseMetric(dialect, metric, index)} AS ${sql.identifier(metric.name)}`
  ),
  ...labelItems(dialect, plan),
]

/** Whether the read answers groups (or totals) rather than one row per record. */
export const isAggregatePlan = (plan: ReadModelQueryPlan): boolean =>
  plan.groups.length > 0 || plan.metrics.length > 0

/** `GROUP BY 1, 2, …`: by position, so an output name never shadows an input column. */
const groupByClause = (plan: ReadModelQueryPlan): SQL =>
  groupCount(plan) === 0
    ? sql``
    : // sql-literal: number -- column positions 1..n, never a caller value
      sql` GROUP BY ${sql.raw(Array.from({ length: groupCount(plan) }, (_, i) => String(i + 1)).join(', '))}`

/** The order: the planned rules, then the record id (or the groups) to break ties. */
const orderClause = (plan: ReadModelQueryPlan): SQL => {
  const rules = plan.sort.map(
    (rule) =>
      // sql-literal: keyword -- a fixed direction keyword chosen from two
      sql`${column(rule.column)} ${sql.raw(rule.direction === 'desc' ? 'DESC NULLS FIRST' : 'ASC NULLS LAST')}`
  )
  const ties = isAggregatePlan(plan)
    ? Array.from(
        { length: groupCount(plan) },
        // sql-literal: number -- a column position, never a caller value
        (_, i) => sql`${sql.raw(String(i + 1))} ASC NULLS LAST`
      )
    : [sql`${column('id')} ASC`]
  const all = [...rules, ...ties]
  return all.length === 0 ? sql`` : sql` ORDER BY ${sql.join(all, sql`, `)}`
}

const baseSource = (dialect: TenantDialect, plan: ReadModelQueryPlan): Readonly<SQL> =>
  tenantRelation(dialect, plan.table, BASE)

/** Whether the read is a SQLite figure needing the ranks of its rows within each group. */
const ranksRows = (dialect: TenantDialect, plan: ReadModelQueryPlan): boolean =>
  dialect.kind === 'sqlite' &&
  isAggregatePlan(plan) &&
  plan.metrics.some((metric) => PERCENTILES[metric.op] !== undefined)

/**
 * The read's rows on SQLite with, for each percentile, every value numbered
 * in order within its group (NULLs last) and the count of values in that
 * group: windows partitioned by the group keys, so one pass ranks every group.
 */
const windowedSource = (dialect: TenantDialect, plan: ReadModelQueryPlan): SQL => {
  const rows = sql`${sql.identifier('__rm_rows')}`
  const keys = [...plan.groups, ...plan.fields.map((field) => ({ field }))].map((group) =>
    groupKey(dialect, rows, group)
  )
  const partition = keys.length === 0 ? sql`` : sql`PARTITION BY ${sql.join(keys, sql`, `)} `
  const windows = plan.metrics.flatMap((metric, index) => {
    if (PERCENTILES[metric.op] === undefined) return []
    const value = qualified(rows, metric.field ?? '')
    return [
      sql`ROW_NUMBER() OVER (${partition}ORDER BY ${value} IS NULL, ${value}) - 1 AS ${sql.identifier(rankColumn(index))}`,
      sql`COUNT(${value}) OVER (${partition}) AS ${sql.identifier(sizeColumn(index))}`,
    ]
  })
  const where = whereOf(rowConditions(dialect, plan.rows))
  return sql`(SELECT ${rows}.*, ${sql.join(windows, sql`, `)} FROM ${tenantRelation(dialect, plan.table, rows)}${where}) AS ${BASE}`
}

/** The rows of the page asked: `count` rows from `offset`. */
export const readModelRowsStatement = (
  dialect: TenantDialect,
  plan: ReadModelQueryPlan,
  page: { readonly count: number; readonly offset: number }
): SQL => {
  const items = isAggregatePlan(plan) ? groupItems(dialect, plan) : recordItems(dialect, plan)
  const ranked = ranksRows(dialect, plan)
  const source = ranked ? windowedSource(dialect, plan) : baseSource(dialect, plan)
  const where = ranked ? sql`` : whereOf(rowConditions(dialect, plan.rows))
  return sql`SELECT ${sql.join(items, sql`, `)} FROM ${source}${where}${groupByClause(plan)}${orderClause(plan)} LIMIT ${page.count} OFFSET ${page.offset}`
}

/** How many rows the whole answer holds: records, or groups (grouped by position, as the rows are). */
export const readModelTotalStatement = (dialect: TenantDialect, plan: ReadModelQueryPlan): SQL => {
  const where = whereOf(rowConditions(dialect, plan.rows))
  if (groupCount(plan) === 0) {
    return sql`SELECT CAST(COUNT(*) AS INTEGER) AS ${sql.identifier('total')} FROM ${baseSource(dialect, plan)}${where}`
  }
  const keys = [
    ...plan.groups.map((group) => groupKey(dialect, BASE, group)),
    ...plan.fields.map((field) => qualified(BASE, field)),
  ]
  return sql`SELECT CAST(COUNT(*) AS INTEGER) AS ${sql.identifier('total')} FROM (SELECT ${sql.join(keys, sql`, `)} FROM ${baseSource(dialect, plan)}${where}${groupByClause(plan)}) AS ${sql.identifier('__rm_groups')}`
}
