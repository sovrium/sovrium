/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The computed columns of a lookup view: one SQL expression per lookup,
 * rollup and count field, and the forward-lookup joins they read through.
 */

import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { aggregateSourceOf, type AggregateSource } from './lookup-aggregate-source'
import { relatedValueOf, type RelatedRead } from './lookup-expressions'
import {
  isCountField,
  isLookupField,
  isRollupField,
  type LookupFieldInput,
} from './lookup-field-kinds'
import { generateLookupExpression, hasRelatedTable, relationFor } from './lookup-link-expression'
import { ofSameOrganization } from './lookup-organization'
import {
  compileRelationalFilter,
  relatedAliasOf,
  mapAggregationToSql,
  getDefaultValueForAggregation,
} from './lookup-view-helpers'
import type { Table } from '@/domain/models/app/tables'
import type { Fields } from '@/domain/models/app/tables/fields'
import type { readsOnlyStoredColumns } from '@/domain/models/app/tables/lookup-cycle-validation'
import type { ViewFilterNode } from '@/domain/models/app/tables/views/filters'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/**
 * Inputs a `rollup` / `count` expression needs beyond its own field definition.
 *
 * `tableAlias` is what the emitted SQL joins against (`base`); `parentTableName`
 * is the CONFIG name of the table declaring the computed field, which is what
 * the child's relationship fields point back at. The two are not
 * interchangeable, and conflating them is how foreign-key inference silently
 * finds nothing.
 */
export interface ComputedFieldContext {
  readonly dialect: DatabaseDialect
  readonly tableAlias: string
  readonly parentTableName: string
  readonly allFields: readonly Fields[number][]
  readonly allTables: readonly Table[]
}

/**
 * The related table a `rollup` / `count` reads, the alias it reads it under,
 * and the FROM / join conditions for its relationship's direction — or
 * `undefined` when the relationship field is missing or names no table.
 */
const computedSourceOf = (
  field: Parameters<typeof readsOnlyStoredColumns>[0] & {
    readonly name: string
    readonly relationshipField: string
  },
  context: ComputedFieldContext,
  over?: BaseRelatedRead
):
  | { readonly relatedTable: string; readonly alias: string; readonly source: AggregateSource }
  | undefined => {
  const { parentTableName } = context
  const { name: computedFieldName, relationshipField } = field
  const def = context.allFields.find((f) => f.name === relationshipField)
  if (!def || def.type !== 'relationship' || !hasRelatedTable(def)) return undefined
  const { relatedTable } = def
  const alias = over?.alias ?? relatedAliasOf(relatedTable, computedFieldName)
  const source = aggregateSourceOf({
    relationshipFieldDef: def as Readonly<Record<string, unknown>>,
    relationshipFieldName: relationshipField,
    relatedTable,
    relatedRelation:
      over?.relatedRelation ??
      relationFor(relatedTable, parentTableName, { field, allTables: context.allTables }),
    alias,
    computedFieldName,
    tableAlias: context.tableAlias,
    parentTableName,
    allTables: context.allTables,
  })
  return { relatedTable, alias, source }
}

/** The condition that a source row is of the organisation of the row the field is on. */
const ownOrganization = (
  context: ComputedFieldContext,
  relatedTable: string,
  alias: string
): readonly string[] =>
  ofSameOrganization(
    context.allTables,
    { table: relatedTable, alias },
    { table: context.parentTableName, alias: context.tableAlias }
  )

/**
 * A rollup or count read over the related table's BASE rows
 * (`lookup-base-read.ts`): the relation it reads, the alias, unique in the
 * statement, and — for a rollup — the value it aggregates from each row.
 */
export type BaseRelatedRead = RelatedRead & { readonly relatedRelation: string }

type RollupFieldInput = Fields[number] & {
  readonly type: 'rollup'
  readonly relationshipField: string
  readonly relatedField: string
  readonly aggregation: string
  readonly filters?: ViewFilterNode
}

type CountFieldInput = Fields[number] & {
  readonly type: 'count'
  readonly relationshipField: string
  readonly filters?: ViewFilterNode
}

/**
 * A rollup's value, without its column alias: its aggregation over the live
 * linked rows that pass its `filters`, the aggregation's empty value when none.
 */
export const rollupValue = (
  rollupField: RollupFieldInput,
  context: ComputedFieldContext,
  over?: BaseRelatedRead
): string => {
  const { relatedField, aggregation, filters } = rollupField
  const defaultValue = getDefaultValueForAggregation(context.dialect, aggregation)
  const computed = computedSourceOf(rollupField, context, over)
  if (computed === undefined) return defaultValue
  const { relatedTable, alias, source } = computed

  const aggregationExpr = mapAggregationToSql(
    context.dialect,
    aggregation,
    relatedValueOf(over ?? {}, alias, relatedField)
  )
  // Soft-deleted child rows must NOT contribute to the aggregate — a devoted /
  // trashed related record is logically gone (soft-delete-by-default: every app
  // table carries a `deleted_at` column). Without this, "un-voting" (soft-
  // deleting a pain_vote) never lowers the pain's rollup.
  const notDeleted = `${alias}.deleted_at IS NULL`
  const filterCondition = compileRelationalFilter(context.dialect, filters, alias, {
    allTables: context.allTables,
    relatedTable,
  })
  const whereClause = [
    ...source.where,
    notDeleted,
    ...ownOrganization(context, relatedTable, alias),
    ...(filterCondition ? [filterCondition] : []),
  ].join(' AND ')

  // Reads `relationFor`'s relation (the related VIEW, created after every base
  // table exists, unless only stored columns are read), or `over`'s base table.
  return `COALESCE(
    (SELECT ${aggregationExpr}
     FROM ${source.from}
     WHERE ${whereClause}),
    ${defaultValue}
  )`
}

/** Generate rollup column expression with aggregation */
const generateRollupExpression = (
  rollupField: RollupFieldInput,
  context: ComputedFieldContext
): string => `${rollupValue(rollupField, context)} AS ${rollupField.name}`

/**
 * A count's value, without its column alias: the live linked rows that pass
 * its `filters`, 0 when none does.
 */
export const countValue = (
  countField: CountFieldInput,
  context: ComputedFieldContext,
  over?: BaseRelatedRead
): string => {
  const { filters } = countField
  // A count must reference a valid relationship field of the same table.
  const computed = computedSourceOf(countField, context, over)
  if (computed === undefined) return '0'
  const { relatedTable, alias, source } = computed

  // Soft-deleted child rows must NOT be counted — a devoted / trashed related
  // record is logically gone (soft-delete-by-default: every app table carries a
  // `deleted_at` column). Without this, un-voting never lowers the count.
  const notDeleted = `${alias}.deleted_at IS NULL`

  // An and / or group keeps its own meaning (an `or` is never read as AND).
  const filterCondition = compileRelationalFilter(context.dialect, filters, alias, {
    allTables: context.allTables,
    relatedTable,
  })

  const whereConditions = [
    ...source.where,
    notDeleted,
    ...ownOrganization(context, relatedTable, alias),
    ...(filterCondition ? [filterCondition] : []),
  ]
  const whereClause = whereConditions.join(' AND ')

  // Use COALESCE to ensure 0 instead of NULL when no records match
  return `COALESCE(
    (SELECT COUNT(*)
     FROM ${source.from}
     WHERE ${whereClause}),
    0
  )`
}

/**
 * Generate count column expression with optional filtering
 * Counts linked records from a relationship field, with optional conditions
 */
const generateCountExpression = (
  countField: CountFieldInput,
  context: ComputedFieldContext
): string => `${countValue(countField, context)} AS ${countField.name}`

/**
 * Build JOIN clauses for forward lookups (a link to ONE record: neither
 * many-to-many nor one-to-many, whose keys this table does not hold)
 */
export const buildForwardLookupJoins = (
  lookupFields: readonly LookupFieldInput[],
  table: Pick<Table, 'name' | 'fields'>,
  allTables: readonly Table[] = [],
  onBase: ReadonlyMap<string, unknown> = new Map()
): string => {
  const { fields: allFields, name: currentTable } = table
  const forwardLookups = lookupFields.filter((field) => {
    // A filtered lookup reads its row in its own subquery, under its own alias:
    // a join for it would read the related relation for nothing.
    if (onBase.has(field.name) || field.filters !== undefined) return false
    const relationshipFieldDef = allFields.find((f) => f.name === field.relationshipField)
    return (
      relationshipFieldDef &&
      relationshipFieldDef.type === 'relationship' &&
      'relatedTable' in relationshipFieldDef &&
      'relationType' in relationshipFieldDef &&
      relationshipFieldDef.relationType !== 'many-to-many' &&
      relationshipFieldDef.relationType !== 'one-to-many'
    )
  })

  return forwardLookups
    .map((field) => {
      const relationshipFieldDef = allFields.find((f) => f.name === field.relationshipField)
      if (!relationshipFieldDef || relationshipFieldDef.type !== 'relationship') {
        return ''
      }
      const { relatedTable } = relationshipFieldDef as { relatedTable: string }
      const alias = relatedAliasOf(relatedTable, field.name)
      // A linked record in the trash contributes nothing through a link to ONE
      // record either, as through a link to many (`lookup-expressions.ts`).
      const on = [
        `${alias}.id = base.${field.relationshipField}`,
        `${alias}.deleted_at IS NULL`,
        ...ofSameOrganization(
          allTables,
          { table: relatedTable, alias },
          { table: currentTable, alias: 'base' }
        ),
      ].join(' AND ')
      return `LEFT JOIN ${relationFor(relatedTable, currentTable, { field, allTables })} AS ${alias} ON ${on}`
    })
    .filter((join) => join !== '')
    .join('\n  ')
}

/**
 * The view's SELECT list: the stored columns plus one expression per computed
 * field.
 *
 * `storedClause` leads (`base.*`, or what `lookup-stored-columns.ts` gives when
 * a column is named like a computed field), so every stored column stays
 * addressable; the computed columns are appended in lookup / rollup / count
 * order. A field `onBase` names is the value given there, computed over base
 * tables (`lookup-base-read.ts`); every other one reads the related views.
 */
export const buildComputedSelectClause = (
  table: Table,
  allTables: readonly Table[],
  dialect: DatabaseDialect,
  given: { readonly storedClause: string; readonly onBase: ReadonlyMap<string, string> }
): string => {
  const lookupContext = {
    dialect,
    tableAlias: 'base',
    allFields: table.fields,
    actualTableName: sanitizeTableName(table.name),
    parentTableName: table.name,
    allTables,
  } as const
  const computedContext = {
    dialect,
    tableAlias: 'base',
    parentTableName: table.name,
    allFields: table.fields,
    allTables,
  } as const

  const column =
    <F extends Fields[number]>(generate: (field: F) => string) =>
    (field: F): string => {
      const value = given.onBase.get(field.name)
      return value === undefined ? generate(field) : `${value} AS ${quoteSqlIdentifier(field.name)}`
    }

  return [
    given.storedClause,
    ...table.fields
      .filter(isLookupField)
      .map(column((f) => generateLookupExpression(f, lookupContext))),
    ...table.fields
      .filter(isRollupField)
      .map(column((f) => generateRollupExpression(f, computedContext))),
    ...table.fields
      .filter(isCountField)
      .map(column((f) => generateCountExpression(f, computedContext))),
  ].join(',\n    ')
}
