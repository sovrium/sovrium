/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The computed columns of a table's view, read from the related tables' BASE
 * rows rather than from their views.
 *
 * Reading a lookup, rollup or count of a related table through that table's
 * VIEW is costly: on SQLite a view cannot be flattened into the right side of
 * a LEFT JOIN, so reading ONE row materialises every row of every view down
 * the chain. Here the value the related view shows is computed in place
 * instead, from the related row's stored columns, with the very expression
 * that view uses — so the value, its nulls and its order inside a list are the
 * related view's own:
 *
 * - a stored column is read off the row;
 * - a lookup through a key column is a LEFT JOIN of the related base table,
 *   ONE per relationship however many lookups go through it (a lookup of a
 *   lookup extends the chain: `lines → requests_base → projects_base → …`),
 *   or, inside a subquery, a correlated read of the one related row;
 * - a lookup through many rows, a rollup or a count is its usual correlated
 *   subquery, over the related base table, aggregating the inlined value.
 *
 * Nothing here decides what a reader may see: the views never did (a view
 * shows every row of its base table, trashed ones included). Each hop keeps
 * the trash check its view's own read had — live rows only through a key, a
 * list, a rollup or a count; a filtered lookup through a key, and the inner
 * hops of a lookup through the table's own rows, read the row whatever its
 * trash state — and the read masks (`lookup-read-mask.ts`) and field rules
 * still apply to the columns this view produces, after it.
 *
 * Kept on the view path, field by field ({@link fieldOnBaseRow} answers
 * `undefined` and the caller falls back to the related view): a chain that
 * reaches a formula its table computes at read (a view-only formula), or a
 * `filters` naming a field its table does not store.
 */

import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { getViewComputedFormulaFields } from '../formula/formula-utils'
import { countValue, rollupValue } from './lookup-computed-columns'
import { filteredForwardLookupValue, forwardLookupFilter } from './lookup-expressions'
import {
  getPhysicalTableName,
  isCountField,
  isLookupField,
  isRollupField,
  type LookupFieldInput,
} from './lookup-field-kinds'
import { hasRelatedTable, lookupLinkOf, lookupListValue } from './lookup-link-expression'
import { ofSameOrganization } from './lookup-organization'
import { selfLookupValue } from './lookup-self-read'
import type { Table } from '@/domain/models/app/tables'
import type { Fields } from '@/domain/models/app/tables/fields'
import type { ViewFilterNode } from '@/domain/models/app/tables/views/filters'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/** How deep a chain of computed fields is followed before it is left to the views. */
const MAX_DEPTH = 8

/** One LEFT JOIN of a related base table, keyed by the chain of links that reaches it. */
export interface BaseJoin {
  readonly key: string
  readonly sql: string
}

/** A value computed over base tables, and the joins it reads through. */
export interface BaseValue {
  readonly expr: string
  readonly joins: readonly BaseJoin[]
}

/**
 * Where a value is computed: the row alias's path (unique in the statement),
 * and whether that row is in the view's own FROM — only there may a link to
 * one record become a join.
 */
interface ReadScope {
  readonly dialect: DatabaseDialect
  readonly allTables: readonly Table[]
  readonly path: string
  readonly joinable: boolean
  readonly depth: number
}

type Field = Fields[number]

const FNV64_OFFSET = 0xcb_f2_9c_e4_84_22_23_25n
const FNV64_PRIME = 0x1_00_00_00_01_b3n

/**
 * A short alias, unique in the statement, for the row a `path` names (64-bit
 * FNV-1a: deterministic, so a view's text is the same from one boot to the
 * next).
 *
 * Nothing detects two paths sharing an alias, and inside a correlated
 * subquery a shared alias SHADOWS the outer row silently (`x.id = x.key`
 * reads the inner row twice): a wrong value, not an error. 64 bits keep that
 * out of reach — about 10⁻¹³ for a thousand paths in one view, where 32 bits
 * gave about 10⁻⁴.
 */
export const baseAliasOf = (path: string): string => {
  const hash = [...path].reduce(
    (acc, char) => BigInt.asUintN(64, (acc ^ BigInt(char.codePointAt(0) ?? 0)) * FNV64_PRIME),
    FNV64_OFFSET
  )
  return `lk_${hash.toString(16).padStart(16, '0')}`
}

const tableNamed = (allTables: readonly Table[], name: string): Table | undefined =>
  allTables.find((table) => sanitizeTableName(table.name) === sanitizeTableName(name))

/** The relation holding `table`'s stored rows, quoted. */
const baseRelationOf = (table: Table): string => quoteSqlIdentifier(getPhysicalTableName(table))

/** Every field name a filter node names, at any depth. */
const filterFieldNames = (node: ViewFilterNode | undefined): readonly string[] => {
  if (node === undefined) return []
  if ('field' in node) return [node.field]
  return ('and' in node ? node.and : node.or).flatMap(filterFieldNames)
}

/** Whether every field `filters` names is a column `table` stores. */
const filtersReadStoredColumns = (filters: ViewFilterNode | undefined, table: Table): boolean =>
  filterFieldNames(filters).every((name) =>
    isStored(
      table,
      table.fields.find((field) => field.name === name)
    )
  )

const LINK_COMPUTED_TYPES: ReadonlySet<string> = new Set(['lookup', 'rollup', 'count'])

/** The computed values that are not NULL on a missing row: an empty aggregate's 0 or `[]`. */
const AGGREGATE_TYPES: ReadonlySet<string> = new Set(['rollup', 'count'])

/** Whether `field` is a column of `table`'s base rows (an unknown name is a system column). */
const isStored = (table: Table, field: Field | undefined): boolean =>
  field === undefined ||
  !(
    LINK_COMPUTED_TYPES.has(field.type) ||
    getViewComputedFormulaFields(table.fields).has(field.name)
  )

const deeper = (scope: ReadScope, path: string, joinable: boolean): ReadScope => ({
  ...scope,
  path,
  joinable,
  depth: scope.depth + 1,
})

/**
 * `fieldName` of `table`, on the base row read under `rowAlias`, computed
 * from base tables only; `undefined` when the chain must stay on the views.
 */
export const fieldOnBaseRow = (
  table: Table,
  fieldName: string,
  rowAlias: string,
  scope: ReadScope
): BaseValue | undefined => {
  if (scope.depth > MAX_DEPTH) return undefined
  const field = table.fields.find((candidate) => candidate.name === fieldName)
  if (isStored(table, field)) {
    return { expr: `${rowAlias}.${quoteSqlIdentifier(fieldName)}`, joins: [] }
  }
  if (field === undefined) return undefined
  if (isLookupField(field)) return lookupOnBaseRow(table, field, rowAlias, scope)
  if (isRollupField(field) || isCountField(field)) {
    return aggregateOnBaseRow(table, field, rowAlias, scope)
  }
  return undefined
}

/**
 * The value a related row's field gives, as a reader of rows `alias` of
 * `related` inside a subquery needs it — or `undefined` when it cannot be
 * computed from base rows.
 */
const relatedValueReader = (
  related: Table,
  relatedField: string,
  scope: ReadScope,
  childPath: string
): ((alias: string) => string) | undefined => {
  const sub = deeper(scope, childPath, false)
  // Whether the value can be read off base rows does not depend on the alias
  // they are read under, so one probe answers for every alias.
  if (fieldOnBaseRow(related, relatedField, baseAliasOf(childPath), sub) === undefined) {
    return undefined
  }
  return (alias) => fieldOnBaseRow(related, relatedField, alias, sub)?.expr ?? 'NULL'
}

/** The context the shared generators read `table`'s computed fields in, on row `rowAlias`. */
const contextOf = (table: Table, rowAlias: string, scope: ReadScope) => ({
  dialect: scope.dialect,
  tableAlias: rowAlias,
  allFields: table.fields,
  actualTableName: sanitizeTableName(table.name),
  parentTableName: table.name,
  allTables: scope.allTables,
})

/** A lookup of `table`, the related table its link reaches, and the path of its value. */
interface LookupRead {
  readonly table: Table
  readonly field: LookupFieldInput
  readonly related: Table
  readonly childPath: string
}

const lookupOnBaseRow = (
  table: Table,
  field: LookupFieldInput,
  rowAlias: string,
  scope: ReadScope
): BaseValue | undefined => {
  const context = contextOf(table, rowAlias, scope)
  const link = lookupLinkOf(field, context)
  const related = link === undefined ? undefined : tableNamed(scope.allTables, link.relatedTable)
  if (link === undefined || related === undefined) return undefined
  if (!filtersReadStoredColumns(field.filters, related)) return undefined
  const read = {
    table,
    field,
    related,
    childPath: `${scope.path}>${context.actualTableName}.${field.name}`,
  }
  if (link.kind === 'many-to-one') {
    return field.filters === undefined
      ? linkedRowValue(read, rowAlias, scope)
      : filteredLinkedRowValue(read, rowAlias, scope)
  }
  const readValue = relatedValueReader(related, field.relatedField, scope, read.childPath)
  if (readValue === undefined) return undefined
  const expr = lookupListValue(field, context, link, {
    relatedRelation: baseRelationOf(related),
    alias: baseAliasOf(read.childPath),
    readValue,
  })
  return expr === undefined ? undefined : { expr, joins: [] }
}

/**
 * A lookup through a key column narrowed by its `filters`: the related row
 * under the key when it passes them, read in a correlated subquery, as the
 * view reads it (whatever its trash state).
 */
const filteredLinkedRowValue = (
  { table, field, related, childPath }: LookupRead,
  rowAlias: string,
  scope: ReadScope
): BaseValue | undefined => {
  const readValue = relatedValueReader(related, field.relatedField, scope, childPath)
  if (readValue === undefined) return undefined
  const config = {
    ...contextOf(table, rowAlias, scope),
    lookupName: field.name,
    relationshipField: field.relationshipField,
    relatedTable: related.name,
    relatedField: field.relatedField,
    filters: field.filters,
    relatedRelation: baseRelationOf(related),
    alias: baseAliasOf(childPath),
    readValue,
  }
  const where = forwardLookupFilter(config, config.alias)
  return where === undefined
    ? undefined
    : { expr: filteredForwardLookupValue(config, where), joins: [] }
}

/**
 * An unfiltered lookup through a key column: the ONE live related row under
 * the key — a join of the related base table when the row is in the view's
 * FROM (shared by every lookup through the same chain of links), a correlated
 * read of it otherwise — and the field computed on it. Where no live row is
 * linked, the joined row is all NULL, and so is the value: a rollup or a count
 * read through it is NULL then, not its empty 0, as through the related view.
 */
const linkedRowValue = (
  { table, field, related }: LookupRead,
  rowAlias: string,
  scope: ReadScope
): BaseValue | undefined => {
  const key = `${scope.path}/${field.relationshipField}`
  const alias = baseAliasOf(key)
  const onKey = [
    `${alias}.id = ${rowAlias}.${quoteSqlIdentifier(field.relationshipField)}`,
    `${alias}.deleted_at IS NULL`,
    ...ofSameOrganization(
      scope.allTables,
      { table: related.name, alias },
      { table: table.name, alias: rowAlias }
    ),
  ].join(' AND ')
  const selfValue = selfLookupValue(
    field,
    related.name,
    {
      actualTableName: sanitizeTableName(table.name),
      allFields: table.fields,
      allTables: scope.allTables,
    },
    alias
  )
  const value =
    selfValue === undefined
      ? fieldOnBaseRow(related, field.relatedField, alias, deeper(scope, key, scope.joinable))
      : { expr: selfValue, joins: [] }
  if (value === undefined) return undefined
  if (!scope.joinable) {
    return {
      expr: `(SELECT ${value.expr} FROM ${baseRelationOf(related)} AS ${alias} WHERE ${onKey})`,
      joins: [],
    }
  }
  // Every other value reads NULL off a missing row by itself.
  const aggregate = AGGREGATE_TYPES.has(
    related.fields.find((f) => f.name === field.relatedField)?.type ?? ''
  )
  const join = { key, sql: `LEFT JOIN ${baseRelationOf(related)} AS ${alias} ON ${onKey}` }
  return {
    expr: aggregate ? `CASE WHEN ${alias}.id IS NOT NULL THEN ${value.expr} END` : value.expr,
    joins: [join, ...value.joins],
  }
}

const aggregateOnBaseRow = (
  table: Table,
  field: Field & { readonly relationshipField: string; readonly filters?: ViewFilterNode },
  rowAlias: string,
  scope: ReadScope
): BaseValue | undefined => {
  const def = table.fields.find((candidate) => candidate.name === field.relationshipField)
  if (def === undefined || def.type !== 'relationship' || !hasRelatedTable(def)) return undefined
  const related = tableNamed(scope.allTables, def.relatedTable)
  if (related === undefined || !filtersReadStoredColumns(field.filters, related)) return undefined
  const childPath = `${scope.path}>${sanitizeTableName(table.name)}.${field.name}`
  const context = contextOf(table, rowAlias, scope)
  const over = { relatedRelation: baseRelationOf(related), alias: baseAliasOf(childPath) }
  if (isCountField(field)) return { expr: countValue(field, context, over), joins: [] }
  if (!isRollupField(field)) return undefined
  const readValue = relatedValueReader(related, field.relatedField, scope, childPath)
  if (readValue === undefined) return undefined
  return { expr: rollupValue(field, context, { ...over, readValue }), joins: [] }
}

/** The view's joins, each chain of links once, in the order their aliases are introduced. */
export const distinctJoins = (values: readonly (BaseValue | undefined)[]): readonly string[] =>
  values
    .flatMap((value) => value?.joins ?? [])
    .filter((join, index, all) => all.findIndex((other) => other.key === join.key) === index)
    .map((join) => join.sql)

/** `field` of `table` on its own base row `base`, the row the view's FROM reads. */
export const computedOnBaseRow = (
  table: Table,
  field: Field,
  allTables: readonly Table[],
  dialect: DatabaseDialect
): BaseValue | undefined =>
  fieldOnBaseRow(table, field.name, 'base', {
    dialect,
    allTables,
    path: '',
    joinable: true,
    depth: 0,
  })
