/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A list of a table with computed columns, read in two steps inside ONE
 * statement: the window's ids first, chosen on the table's stored rows with
 * only the computed columns its filter and sort name
 * (`lookup/lookup-window-columns.ts`), then the view's columns for exactly
 * those ids, in the same order.
 *
 * The ids reach the view as a list the database computes once before reading
 * it: `id = ANY(ARRAY(…))` on PostgreSQL, an InitPlan whose value is pushed
 * into the view's scan of its stored rows (an `IN (…)` subquery, a CTE or a
 * LATERAL join each let the planner hash-join the whole view instead), and
 * `id IN (…)` on SQLite. One statement, so the two steps read the same
 * snapshot; the answer is the one the single read over the view gives.
 *
 * The total is counted on the same stored rows, and a figure over the rows a
 * list matches (a summary, a KPI) aggregates them there too
 * ({@link aggregateRelationOf}): a rollup or a count it sums is then ONE
 * grouped read of its source, never one read per row of the table.
 */

import { sql, type SQL } from 'drizzle-orm'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import {
  AGGREGATE_PERCENTILES,
  type PercentileFields,
} from '@/domain/models/app/tables/aggregate-percentile-service'
import {
  AGGREGATE_VALUE_COUNTS,
  type ValueCountFields,
} from '@/domain/models/app/tables/aggregate-value-count-service'
import { windowRelationSql } from '@/infrastructure/database/lookup/lookup-window-columns'
import { markOrganizationTables } from '@/infrastructure/database/sql/sql-organization-column'
import { tenantRows, type TenantDialect } from '../statement/tenant-relation'
import { isAndGroup, isLeaf, isOrGroup, type FilterNode } from './aggregation-helpers'
import { isWordSearchLeaf } from './word-search-fragments'
import type { OrderByPrimaryKey } from './order-by-helpers'
import type { Table } from '@/domain/models/app/tables'

/** What a read needs to choose its rows on the stored table. */
export interface StoredRowsScope {
  readonly tableName: string
  /** The app's tables: the one read, and those its computed columns read. */
  readonly tables?: readonly Table[]
  readonly filter?: { readonly and?: readonly FilterNode[] }
  readonly sort?: string
  /** The columns the read computes figures over (an aggregate's fields). */
  readonly fields?: readonly string[]
  /** Lookups masked for this reader: their value is the view's, so the read stays on it. */
  readonly lookupMasks?: readonly unknown[]
}

/**
 * Every field a filter names, at any depth, read node by node exactly as the
 * WHERE builder reads it (a name it reads and this one missed is, on SQLite, a
 * string compared, not an error); `undefined` when a leaf is a word search.
 */
const filterFieldNames = (nodes: readonly FilterNode[]): readonly string[] | undefined => {
  const names = nodes.map((node): readonly string[] | undefined => {
    if (isLeaf(node)) return isWordSearchLeaf(node) ? undefined : [node.field]
    if (isOrGroup(node)) return filterFieldNames(node.or)
    return isAndGroup(node) ? filterFieldNames(node.and) : []
  })
  return names.some((entry) => entry === undefined)
    ? undefined
    : names.flatMap((entry) => entry ?? [])
}

/** The fields a sort parameter (`field:dir,field:dir`) names. */
const sortFieldNames = (sort: string | undefined): readonly string[] =>
  (sort ?? '').split(',').flatMap((part) => {
    const [field] = part.trim().split(':')
    return field ? [field] : []
  })

/** The app's tables, those holding records of an organisation marked when the app has any. */
const tablesWithOwners = <T extends NonNullable<StoredRowsScope['tables']>>(
  { reach }: TenantDialect,
  tables: T
) => (reach.kind === 'neutral' ? tables : markOrganizationTables(tables, reach.tables))

/**
 * The relation a read of `scope` chooses its rows from, aliased to the table's
 * name so the clauses built for the view apply unchanged: the stored rows plus
 * the computed columns its filter and sort name. `undefined` when the read
 * must stay on the view: a table with no view, a masked lookup, a word
 * search, or a named column only the view computes.
 */
export const storedRowsRelation = (
  dialect: TenantDialect,
  scope: StoredRowsScope
): Readonly<SQL> | undefined => {
  const { tableName } = scope
  if (scope.tables === undefined || (scope.lookupMasks ?? []).length > 0) return undefined
  const tables = tablesWithOwners(dialect, scope.tables)
  const table = tables.find((t) => sanitizeTableName(t.name) === sanitizeTableName(tableName))
  if (table === undefined) return undefined
  const filterNames = filterFieldNames(scope.filter?.and ?? [])
  if (filterNames === undefined) return undefined
  const names = [...filterNames, ...sortFieldNames(scope.sort), ...(scope.fields ?? [])]
  const relation = windowRelationSql(table, tables, dialect.kind, names)
  if (relation === undefined) return undefined
  // sql-literal: ddl -- the view's own column expressions, generated from the app's table definitions; no value
  return tenantRows(dialect, tableName, sql.raw(relation))
}

/**
 * Whether `id` alone names one row, so the ids a window chooses read back
 * exactly its rows: not under a composite key, which leaves no `id` column or
 * holds one two rows may share.
 */
export const keyedByIdAlone = (primaryKey?: OrderByPrimaryKey): boolean =>
  primaryKey?.type !== 'composite' || (primaryKey.fields ?? []).every((field) => field === 'id')

/**
 * The window's ids as the condition of the view read: the ids of
 * `SELECT id FROM <stored rows><where><order><page>`, computed once.
 * `undefined` when the window stays one read over the view: no page to take,
 * a word search's relevance order, a table keyed on other columns than `id`,
 * or rows only the view can choose ({@link storedRowsRelation}).
 */
export const windowIdsCondition = (
  dialect: TenantDialect,
  scope: StoredRowsScope & {
    readonly limit?: number | undefined
    readonly keyedById: boolean
    readonly relevanceOrdered: boolean
    readonly clauses: {
      readonly where: Readonly<SQL>
      readonly orderBy: Readonly<SQL>
      readonly page: Readonly<SQL>
    }
  }
): Readonly<SQL> | undefined => {
  if (scope.limit === undefined || !scope.keyedById || scope.relevanceOrdered) return undefined
  const relation = storedRowsRelation(dialect, scope)
  if (relation === undefined) return undefined
  const { where, orderBy, page } = scope.clauses
  const ids = sql`SELECT ${sql.identifier('id')} FROM ${relation}${where}${orderBy}${page}`
  return dialect.sql.byEngine({
    postgres: sql`${sql.identifier('id')} = ANY(ARRAY(${ids}))`,
    sqlite: sql`${sql.identifier('id')} IN (${ids})`,
  })
}

/**
 * The relation an aggregate of `scope` reads: the stored rows with only the
 * computed columns its filter and its figures (`fields`) name, or `undefined`
 * to aggregate over the view. A plain count names no field. A table keyed on
 * other columns than `id` alone reads its stored rows too: a computed column
 * joins them on the same link key as the view, and its grouped read holds one
 * row per key, so no row is counted twice (unlike a window, which reads rows
 * back by `id`).
 */
export const aggregateRelationOf = (
  dialect: TenantDialect,
  scope: Omit<StoredRowsScope, 'sort'>
): Readonly<SQL> | undefined => storedRowsRelation(dialect, scope)

/** Every column an aggregate computes a figure over: none for a plain count. */
export const figureFieldsOf = (
  aggregate: PercentileFields &
    ValueCountFields & {
      readonly sum?: readonly string[]
      readonly avg?: readonly string[]
      readonly min?: readonly string[]
      readonly max?: readonly string[]
    }
): readonly string[] => [
  ...(aggregate.sum ?? []),
  ...(aggregate.avg ?? []),
  ...(aggregate.min ?? []),
  ...(aggregate.max ?? []),
  ...AGGREGATE_PERCENTILES.flatMap((percentile) => aggregate[percentile] ?? []),
  ...AGGREGATE_VALUE_COUNTS.flatMap((count) => aggregate[count] ?? []),
]
