/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The column of a lookup in its table's view: the relation it reads, and the
 * expression for each road its link takes (a key column of this table, a
 * junction, the key a related table holds back). Split out of
 * `lookup-computed-columns.ts`, which keeps the rollups, counts and joins.
 */

import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { readsOnlyStoredColumns } from '@/domain/models/app/tables/lookup-cycle-validation'
import {
  generateReverseLookupExpression,
  generateManyToManyLookupExpression,
  generateForwardLookupExpression,
} from './lookup-expressions'
import { getPhysicalTableName, type LookupFieldInput } from './lookup-field-kinds'
import { resolveForeignKeyColumn } from './lookup-foreign-key'
import { readThroughSelfLookup } from './lookup-self-read'
import { relationNameOf } from './lookup-view-helpers'
import type { Table } from '@/domain/models/app/tables'
import type { Fields } from '@/domain/models/app/tables/fields'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/**
 * The relation a view body reads for a related table.
 *
 * A table's VIEW carries its computed columns and has the table's own name;
 * its stored rows live in `<name>_base`. A view that read ITSELF — a lookup
 * through a relationship to its own table, an org chart's manager — is
 * circularly defined (SQLite refuses it, PostgreSQL cannot create it), so a
 * self-reference reads the base table: the related row's stored columns are
 * all a lookup through it reads. Every other related table is read through
 * its view, as before.
 */
export const relationFor = (
  relatedTable: string,
  currentTable: string,
  read?: {
    readonly field: Parameters<typeof readsOnlyStoredColumns>[0]
    readonly allTables: readonly Table[]
  }
): string => {
  if (sanitizeTableName(relatedTable) === sanitizeTableName(currentTable)) {
    return quoteSqlIdentifier(`${sanitizeTableName(relatedTable)}_base`)
  }
  const related = read?.allTables.find(
    (table) => sanitizeTableName(table.name) === sanitizeTableName(relatedTable)
  )
  // A field reading only stored columns reads the stored rows, so two tables
  // reading each other's stored columns never define their views in terms of
  // each other (`readsOnlyStoredColumns`, the rule the config check follows).
  return related !== undefined && read !== undefined && readsOnlyStoredColumns(read.field, related)
    ? quoteSqlIdentifier(getPhysicalTableName(related))
    : relationNameOf(relatedTable)
}

/** Is `field` a relationship of `relationType` with a related table named? */
const isRelationOf =
  (relationType: 'many-to-many' | 'one-to-many') =>
  (field: Fields[number]): field is Fields[number] & { relatedTable: string } =>
    'relationType' in field &&
    field.relationType === relationType &&
    'relatedTable' in field &&
    typeof field.relatedTable === 'string'

/** A link to many records through a junction table. */
const isManyToMany = isRelationOf('many-to-many')

/** A link to many records whose key lives on the related rows. */
const isOneToMany = isRelationOf('one-to-many')

/** Check if relationship field has valid related table */
export const hasRelatedTable = (
  field: Fields[number]
): field is Fields[number] & { relatedTable: string } =>
  'relatedTable' in field && typeof field.relatedTable === 'string'

/** The table holding a relationship field that points back at this one (a reverse lookup's key). */
const findReverseLookupTable = (
  relationshipField: string,
  currentTableName: string,
  allTables: readonly Table[]
): string | undefined => {
  const match = allTables
    .filter((table) => sanitizeTableName(table.name) !== currentTableName)
    .find((table) =>
      table.fields.some((f) => f.name === relationshipField && f.type === 'relationship')
    )
  return match ? sanitizeTableName(match.name) : undefined
}

export type LookupContext = {
  readonly dialect: DatabaseDialect
  readonly tableAlias: string
  readonly allFields: readonly Fields[number][]
  readonly actualTableName: string
  /** The CONFIG name of the table declaring the lookup, which a related table's link back names. */
  readonly parentTableName: string
  readonly allTables: readonly Table[]
}

/**
 * A lookup through a one-to-many link of its own table: the related rows hold
 * this row's key, the same key a count or a rollup over the link reads
 * (`resolveForeignKeyColumn`), so it is read as a reverse lookup on that key.
 */
const generateOneToManyLookupExpression = (
  lookupField: LookupFieldInput,
  relationshipFieldDef: Fields[number] & { relatedTable: string },
  context: LookupContext
): string => {
  const { relatedTable } = relationshipFieldDef
  return generateReverseLookupExpression({
    lookupName: lookupField.name,
    relationshipField: resolveForeignKeyColumn(
      relationshipFieldDef as Readonly<Record<string, unknown>>,
      lookupField.relationshipField,
      context.parentTableName,
      context.allTables
    ),
    relatedField: lookupField.relatedField,
    relatedTable,
    relatedRelation: relationFor(relatedTable, context.actualTableName, {
      field: lookupField,
      allTables: context.allTables,
    }),
    filters: lookupField.filters,
    ...context,
  })
}

/** A lookup through a link to ONE record: a key column of this table. */
const generateManyToOneLookupExpression = (
  lookupField: LookupFieldInput,
  relationshipFieldDef: Fields[number] & { relatedTable: string },
  context: LookupContext
): string => {
  const { actualTableName, allFields, allTables } = context
  const { relatedTable } = relationshipFieldDef
  const throughSelf = readThroughSelfLookup(lookupField, relatedTable, {
    actualTableName,
    allFields,
  })
  if (throughSelf !== undefined) return throughSelf
  return generateForwardLookupExpression({
    lookupName: lookupField.name,
    relationshipField: lookupField.relationshipField,
    relatedTable,
    relatedRelation: relationFor(relatedTable, actualTableName, {
      field: lookupField,
      allTables,
    }),
    relatedField: lookupField.relatedField,
    filters: lookupField.filters,
    ...context,
  })
}

/** Generate lookup column expression for forward, reverse, and many-to-many lookups */
export const generateLookupExpression = (
  lookupField: LookupFieldInput,
  context: LookupContext
): string => {
  const { allFields, actualTableName, allTables } = context
  const { name: lookupName, relationshipField, relatedField, filters } = lookupField
  const relationshipFieldDef = allFields.find((f) => f.name === relationshipField)
  const read = { field: lookupField, allTables }

  // Reverse lookup (relationship field not in current table)
  if (!relationshipFieldDef || relationshipFieldDef.type !== 'relationship') {
    const relatedTable =
      findReverseLookupTable(relationshipField, actualTableName, allTables) ?? actualTableName
    return generateReverseLookupExpression({
      lookupName,
      relationshipField,
      relatedField,
      relatedTable,
      relatedRelation: relationFor(relatedTable, actualTableName, read),
      filters,
      ...context,
    })
  }

  // Many-to-many lookup (via junction table)
  if (isManyToMany(relationshipFieldDef)) {
    return generateManyToManyLookupExpression({
      lookupName,
      relatedTable: relationshipFieldDef.relatedTable,
      relationshipField,
      relatedRelation: relationFor(relationshipFieldDef.relatedTable, actualTableName, read),
      relatedField,
      filters,
      ...context,
    })
  }

  if (isOneToMany(relationshipFieldDef)) {
    return generateOneToManyLookupExpression(lookupField, relationshipFieldDef, context)
  }

  // Forward lookup (many-to-one)
  if (hasRelatedTable(relationshipFieldDef)) {
    return generateManyToOneLookupExpression(lookupField, relationshipFieldDef, context)
  }

  // Fallback: NULL if relationship is invalid
  return `NULL AS ${lookupName}`
}
