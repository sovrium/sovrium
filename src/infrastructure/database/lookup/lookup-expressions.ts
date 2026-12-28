/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { stringAggExpression } from '../sql/dialect-ddl'
import { generateJunctionTableName, junctionKeyColumns } from '../sql/sql-generators'
import { ofSameOrganization } from './lookup-organization'
import {
  compileRelationalFilter,
  relatedAliasOf,
  relationNameOf,
  type RelatedFilterScope,
} from './lookup-view-helpers'
import type { LinkSourceTable } from '@/domain/models/app/tables/table-derived-name-validation'
import type { ViewFilterNode } from '@/domain/models/app/tables/views/filters'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/**
 * How a computed field reads its related rows when it is built over BASE
 * tables (`lookup-base-read.ts`): the alias it reads them under, unique in the
 * statement, and the value it copies from each, computed from the related
 * row's stored columns. Omitted, the related field is a column of the related
 * relation, read under the field's own alias.
 */
export type RelatedRead = {
  readonly alias?: string
  readonly readValue?: (alias: string) => string
}

/** The value a computed field copies from the related row read under `alias`. */
export const relatedValueOf = (read: RelatedRead, alias: string, relatedField: string): string =>
  read.readValue === undefined
    ? `${alias}.${quoteSqlIdentifier(relatedField)}`
    : read.readValue(alias)

/**
 * Configuration for lookup expression generation
 */
export type LookupExpressionConfig = RelatedRead &
  Pick<RelatedFilterScope, 'allTables'> & {
    readonly dialect: DatabaseDialect
    readonly lookupName: string
    readonly relationshipField: string
    readonly relatedField: string
    readonly relatedTable: string
    /** The relation read for the related rows: its stored rows when only stored columns are read. */
    readonly relatedRelation?: string
    readonly filters: ViewFilterNode | undefined
    readonly tableAlias: string
    readonly actualTableName: string
  }

/**
 * Configuration for many-to-many lookup expression
 */
export type ManyToManyLookupConfig = RelatedRead &
  Pick<RelatedFilterScope, 'allTables'> & {
    readonly dialect: DatabaseDialect
    readonly lookupName: string
    readonly relatedTable: string
    /** The many-to-many field the lookup reads through, and its table's fields (its link table's name depends on them). */
    readonly relationshipField: string
    readonly allFields: LinkSourceTable['fields']
    /** The relation read for the related rows — the related table's base table when it is this table. */
    readonly relatedRelation?: string
    readonly relatedField: string
    readonly filters: ViewFilterNode | undefined
    readonly tableAlias: string
    readonly actualTableName: string
  }

/**
 * Configuration for forward lookup expression
 */
export type ForwardLookupConfig = RelatedRead &
  Pick<RelatedFilterScope, 'allTables'> & {
    readonly dialect: DatabaseDialect
    readonly lookupName: string
    readonly relationshipField: string
    readonly relatedTable: string
    /** The relation read for the related row — the related table's base table when it is this table. */
    readonly relatedRelation?: string
    readonly relatedField: string
    readonly filters: ViewFilterNode | undefined
    readonly tableAlias: string
    readonly actualTableName: string
  }

/**
 * A lookup through a link to MANY records copies the field of every linked
 * row that is still live: a row in the trash is logically gone, so it no more
 * contributes to the lookup than it does to a `rollup` or a `count` over the
 * same link (soft-delete-by-default gives every app table a `deleted_at`). The
 * records API's narrowed recompute (`many-to-many-lookup-narrowing.ts`) and the
 * read mask (`lookup-read-mask.ts`) read the live rows too, so every reader —
 * masked or not — reads the same value and a filter finds what the value shows.
 */
const notTrashed = (alias: string): string => `${alias}.deleted_at IS NULL`

/** The condition that a linked row is of the organisation of the row the lookup is on. */
const ownOrganization = (
  config: Pick<RelatedFilterScope, 'allTables'> & {
    readonly relatedTable: string
    readonly actualTableName: string
    readonly tableAlias: string
  },
  alias: string
): readonly string[] =>
  ofSameOrganization(
    config.allTables,
    { table: config.relatedTable, alias },
    { table: config.actualTableName, alias: config.tableAlias }
  )

/** The lookup's own `filters` as a WHERE list entry, or nothing when it restricts nothing. */
const filterConditionsOf = (
  dialect: DatabaseDialect,
  filters: ViewFilterNode | undefined,
  alias: string,
  scope: RelatedFilterScope
): readonly string[] => {
  const condition = compileRelationalFilter(dialect, filters, alias, scope)
  return condition === undefined ? [] : [condition]
}

/**
 * A reverse lookup's value (one-to-many), without its column alias.
 */
export const reverseLookupValue = (config: LookupExpressionConfig): string => {
  const { lookupName, relationshipField, relatedField, relatedTable, filters, tableAlias } = config

  const alias = config.alias ?? relatedAliasOf(relatedTable, lookupName)
  const value = relatedValueOf(config, alias, relatedField)
  const baseCondition = `${alias}.${quoteSqlIdentifier(relationshipField)} = ${tableAlias}.id`
  const filterConditions = filterConditionsOf(config.dialect, filters, alias, config)
  const whereConditions = [
    baseCondition,
    notTrashed(alias),
    ...ownOrganization(config, alias),
    ...filterConditions,
  ]
  const whereClause = whereConditions.join(' AND ')

  return `(
    SELECT ${stringAggExpression(config.dialect, value, ', ', value)}
    FROM ${config.relatedRelation ?? relationNameOf(relatedTable)} AS ${alias}
    WHERE ${whereClause}
  )`
}

/**
 * A many-to-many lookup's value (through its junction table), without its column alias.
 */
export const manyToManyLookupValue = (config: ManyToManyLookupConfig): string => {
  const { lookupName, relatedTable, relatedField, filters, tableAlias, actualTableName } = config
  const alias = config.alias ?? relatedAliasOf(relatedTable, lookupName)
  const value = relatedValueOf(config, alias, relatedField)
  const junctionTable = relationNameOf(
    generateJunctionTableName(
      { name: actualTableName, fields: config.allFields },
      { name: config.relationshipField, relatedTable }
    )
  )
  const junctionAlias = config.alias === undefined ? `junction_${lookupName}` : `${config.alias}_j`
  const [foreignKeyInJunction, relatedForeignKeyInJunction] = junctionKeyColumns(
    actualTableName,
    relatedTable
  )

  const baseCondition = `${junctionAlias}.${quoteSqlIdentifier(foreignKeyInJunction)} = ${tableAlias}.id`
  const joinCondition = `${alias}.id = ${junctionAlias}.${quoteSqlIdentifier(relatedForeignKeyInJunction)}`
  const filterConditions = filterConditionsOf(config.dialect, filters, alias, config)
  const whereConditions = [
    baseCondition,
    notTrashed(alias),
    ...ownOrganization(config, alias),
    ...filterConditions,
  ]
  const whereClause = whereConditions.join(' AND ')

  return `(
    SELECT ${stringAggExpression(config.dialect, value, ', ', value)}
    FROM ${junctionTable} AS ${junctionAlias}
    INNER JOIN ${config.relatedRelation ?? relationNameOf(relatedTable)} AS ${alias} ON ${joinCondition}
    WHERE ${whereClause}
  )`
}

/**
 * A forward lookup (many-to-one) narrowed by its own `filters`: the related
 * row under the key, when it passes them. Like the view always has, it reads
 * the row whatever its trash state: only the unfiltered lookup joins live rows.
 */
export const filteredForwardLookupValue = (
  config: ForwardLookupConfig,
  whereClause: string
): string => {
  const { lookupName, relationshipField, relatedTable, relatedField, tableAlias } = config
  const alias = config.alias ?? relatedAliasOf(relatedTable, lookupName)
  return `(
      SELECT ${relatedValueOf(config, alias, relatedField)}
      FROM ${config.relatedRelation ?? relationNameOf(relatedTable)} AS ${alias}
      WHERE ${[
        `${alias}.id = ${tableAlias}.${quoteSqlIdentifier(relationshipField)}`,
        ...ownOrganization(config, alias),
        whereClause,
      ].join(' AND ')}
    )`
}

/** A forward lookup's `filters` as one WHERE fragment over `alias`, or `undefined`. */
export const forwardLookupFilter = (
  config: ForwardLookupConfig,
  alias: string
): string | undefined => compileRelationalFilter(config.dialect, config.filters, alias, config)

/**
 * Generate forward lookup expression (many-to-one)
 */
export const generateForwardLookupExpression = (config: ForwardLookupConfig): string => {
  const { lookupName, relatedTable, relatedField } = config
  const alias = relatedAliasOf(relatedTable, lookupName)

  const whereClause = forwardLookupFilter(config, alias)
  if (whereClause !== undefined) {
    return `${filteredForwardLookupValue(config, whereClause)} AS ${lookupName}`
  }

  // Direct column reference via LEFT JOIN (handled in main VIEW SELECT)
  return `${alias}.${quoteSqlIdentifier(relatedField)} AS ${quoteSqlIdentifier(lookupName)}`
}
