/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The relation a list window is CHOSEN from: a table's stored rows, with only
 * the computed columns its filter and sort name, each computed exactly as the
 * table's view computes it.
 *
 * The view computes every lookup, rollup and count of every row it is asked
 * for, and a window taken over it (`ORDER BY … LIMIT n`) asks for every row
 * of the table before the window is kept: on PostgreSQL each rollup and count
 * runs once per row of the table. Choosing the window's ids here first, and
 * reading the view for those ids only, computes the view's columns for the
 * window alone.
 *
 * - a stored column is the base row's own;
 * - a rollup or a count is ONE grouped read of its source's stored rows,
 *   joined on the link it reads through: `COALESCE` of the group's value and
 *   the aggregation's empty value, as the view's correlated read answers it
 *   (the same aggregate over the same live linked rows, so the same value);
 * - a lookup is the view's own expression over base rows
 *   (`lookup-base-read.ts`), its key joins included.
 *
 * `undefined` when one named column cannot be computed here (a formula the
 * view computes, a computed field with its own `filters`, a chain the views
 * keep): the caller then reads the window over the view, as before.
 */

import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { ORGANIZATION_COLUMN } from '@/domain/models/app/auth/organizations-service'
import { getViewComputedFormulaFields } from '../formula/formula-utils'
import { aggregateSourceOf } from './lookup-aggregate-source'
import {
  baseAliasOf,
  computedOnBaseRow,
  distinctJoins,
  fieldOnBaseRow,
  type BaseValue,
} from './lookup-base-read'
import {
  getPhysicalTableName,
  isCountField,
  isLookupField,
  isRollupField,
  shouldUseView,
} from './lookup-field-kinds'
import { hasRelatedTable, lookupLinkOf } from './lookup-link-expression'
import { ofSameOrganization } from './lookup-organization'
import { getDefaultValueForAggregation, mapAggregationToSql } from './lookup-view-helpers'
import type { Table } from '@/domain/models/app/tables'
import type { Fields } from '@/domain/models/app/tables/fields'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

type Field = Fields[number]

const GROUP_KEY = quoteSqlIdentifier('sovrium_group_key')
const GROUP_VALUE = quoteSqlIdentifier('sovrium_group_value')

/** How deep a chain is followed, as the views follow one (`lookup-base-read.ts`). */
const MAX_CHAIN_DEPTH = 8

const tableNamed = (allTables: readonly Table[], name: string): Table | undefined =>
  allTables.find((table) => sanitizeTableName(table.name) === sanitizeTableName(name))

/**
 * A rollup or count of `table` as one grouped read of its source's stored
 * rows: the live linked rows, grouped by the key that ties them to a base row.
 */
const groupedAggregate = (
  table: Table,
  field: Field & { readonly relationshipField: string },
  allTables: readonly Table[],
  dialect: DatabaseDialect
): BaseValue | undefined => {
  const def = table.fields.find((candidate) => candidate.name === field.relationshipField)
  if (def === undefined || def.type !== 'relationship' || !hasRelatedTable(def)) return undefined
  const related = tableNamed(allTables, def.relatedTable)
  if (related === undefined) return undefined
  const path = `window>${sanitizeTableName(table.name)}.${field.name}`
  const rows = baseAliasOf(path)
  const group = baseAliasOf(`${path}#group`)
  const source = aggregateSourceOf({
    relationshipFieldDef: def as Readonly<Record<string, unknown>>,
    relationshipFieldName: field.relationshipField,
    relatedTable: def.relatedTable,
    relatedRelation: quoteSqlIdentifier(getPhysicalTableName(related)),
    alias: rows,
    computedFieldName: field.name,
    tableAlias: 'base',
    parentTableName: table.name,
    allTables,
  })
  const aggregate = aggregateOf(field, related, { rows, path, allTables, dialect })
  if (aggregate === undefined) return undefined
  const { key } = source
  // Grouped by the organisation too, so a base row meets only the rows of its own.
  const [own] = ofSameOrganization(
    allTables,
    { table: related.name, alias: group },
    { table: table.name, alias: 'base' }
  )
  const byOrganization = own === undefined ? '' : `, ${rows}.${ORGANIZATION_COLUMN}`
  return {
    expr: `COALESCE(${group}.${GROUP_VALUE}, ${aggregate.empty})`,
    joins: [
      {
        key: path,
        sql: `LEFT JOIN (SELECT ${key.inner} AS ${GROUP_KEY}, ${aggregate.value} AS ${GROUP_VALUE}${byOrganization} FROM ${source.from} WHERE ${rows}.deleted_at IS NULL GROUP BY ${key.inner}${byOrganization}) AS ${group} ON ${group}.${GROUP_KEY} = ${key.outer}${own === undefined ? '' : ` AND ${own}`}`,
      },
    ],
  }
}

/** The aggregate a rollup or count computes over its source rows, and its empty value. */
const aggregateOf = (
  field: Field,
  related: Table,
  read: {
    readonly rows: string
    readonly path: string
    readonly allTables: readonly Table[]
    readonly dialect: DatabaseDialect
  }
): { readonly value: string; readonly empty: string } | undefined => {
  if (isCountField(field)) return { value: 'COUNT(*)', empty: '0' }
  if (!isRollupField(field)) return undefined
  const { rows, path, allTables, dialect } = read
  const value = fieldOnBaseRow(related, field.relatedField, rows, {
    dialect,
    allTables,
    path,
    joinable: false,
    depth: 1,
  })
  if (value === undefined) return undefined
  return {
    value: mapAggregationToSql(dialect, field.aggregation, value.expr),
    empty: getDefaultValueForAggregation(dialect, field.aggregation),
  }
}

/** The table a lookup or rollup of `table` reads its `relatedField` from. */
const relatedTableOf = (
  table: Table,
  field: Field & { readonly relationshipField: string },
  allTables: readonly Table[]
): Table | undefined => {
  if (isLookupField(field)) {
    const actualTableName = sanitizeTableName(table.name)
    const link = lookupLinkOf(field, { allFields: table.fields, actualTableName, allTables })
    return link === undefined ? undefined : tableNamed(allTables, link.relatedTable)
  }
  const def = table.fields.find((candidate) => candidate.name === field.relationshipField)
  return def !== undefined && def.type === 'relationship' && hasRelatedTable(def)
    ? tableNamed(allTables, def.relatedTable)
    : undefined
}

/**
 * Whether computing `field` reads a computed field with its own `filters`, at
 * any hop of its chain: their values are literals only a view's definition
 * carries, never a request's statement, which binds its values. A chain this
 * cannot follow (an unknown link, past the views' depth) counts as one.
 */
const readsFilteredField = (
  table: Table,
  field: Field,
  allTables: readonly Table[],
  depth = 0
): boolean => {
  if (depth > MAX_CHAIN_DEPTH || ('filters' in field && field.filters !== undefined)) return true
  if (!isLookupField(field) && !isRollupField(field)) return false
  const related = relatedTableOf(table, field, allTables)
  const next = related?.fields.find((candidate) => candidate.name === field.relatedField)
  if (related === undefined) return true
  return next !== undefined && readsFilteredField(related, next, allTables, depth + 1)
}

/** A computed column of `table` on its base row, or `undefined` when only the view computes it. */
const windowColumn = (
  table: Table,
  field: Field,
  allTables: readonly Table[],
  dialect: DatabaseDialect
): BaseValue | undefined => {
  // A computed field's `filters`, or one it reads through, only the view's DDL inlines.
  if (readsFilteredField(table, field, allTables)) return undefined
  if (isRollupField(field) || isCountField(field)) {
    return (
      groupedAggregate(table, field, allTables, dialect) ??
      computedOnBaseRow(table, field, allTables, dialect)
    )
  }
  if (isLookupField(field)) return computedOnBaseRow(table, field, allTables, dialect)
  return undefined
}

/** Whether `field` of `table` is a column of the view only. */
const isComputed = (table: Table, field: Field): boolean =>
  isLookupField(field) ||
  isRollupField(field) ||
  isCountField(field) ||
  getViewComputedFormulaFields(table.fields).has(field.name)

/**
 * The SQL text of the relation `table`'s window is chosen from, carrying the
 * view's columns `names` name among its computed ones (any other name is a
 * stored column), or `undefined` when one of them is computed by the view only.
 * The caller aliases it to the table's name, so a clause built for the view
 * applies to it unchanged. A table with no view has none to narrow: `undefined`.
 */
export const windowRelationSql = (
  table: Table,
  allTables: readonly Table[],
  dialect: DatabaseDialect,
  names: readonly string[]
): string | undefined => {
  if (!shouldUseView(table)) return undefined
  const computed = table.fields.filter(
    (field) => names.includes(field.name) && isComputed(table, field)
  )
  const columns = computed.map((field) => windowColumn(table, field, allTables, dialect))
  if (columns.some((column) => column === undefined)) return undefined
  const base = quoteSqlIdentifier(getPhysicalTableName(table))
  if (computed.length === 0) return base
  const selects = computed.map(
    (field, index) => `${columns[index]?.expr ?? 'NULL'} AS ${quoteSqlIdentifier(field.name)}`
  )
  const joins = distinctJoins(columns)
  return `(SELECT base.*, ${selects.join(', ')} FROM ${base} AS base${joins.map((join) => ` ${join}`).join('')})`
}
