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
  generateForwardLookupExpression,
  manyToManyLookupValue,
  reverseLookupValue,
  type RelatedRead,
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
    allTables,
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

/**
 * The road a lookup's link takes, and the related table at its end: the
 * related table's link back (`reverse`), a junction (`many-to-many`), the key
 * a related row holds back (`one-to-many`), or a key column of this table
 * (`many-to-one`). `undefined` when the relationship names no table.
 */
export type LookupLink =
  | { readonly kind: 'reverse'; readonly relatedTable: string }
  | {
      readonly kind: 'many-to-many' | 'one-to-many' | 'many-to-one'
      readonly relatedTable: string
      readonly relationshipFieldDef: Fields[number] & { relatedTable: string }
    }

export const lookupLinkOf = (
  lookupField: LookupFieldInput,
  context: Pick<LookupContext, 'allFields' | 'actualTableName' | 'allTables'>
): LookupLink | undefined => {
  const relationshipFieldDef = context.allFields.find(
    (f) => f.name === lookupField.relationshipField
  )
  // Reverse lookup (relationship field not in current table)
  if (!relationshipFieldDef || relationshipFieldDef.type !== 'relationship') {
    const relatedTable =
      findReverseLookupTable(
        lookupField.relationshipField,
        context.actualTableName,
        context.allTables
      ) ?? context.actualTableName
    return { kind: 'reverse', relatedTable }
  }
  if (!hasRelatedTable(relationshipFieldDef)) return undefined
  const kind = isManyToMany(relationshipFieldDef)
    ? 'many-to-many'
    : isOneToMany(relationshipFieldDef)
      ? 'one-to-many'
      : 'many-to-one'
  return { kind, relatedTable: relationshipFieldDef.relatedTable, relationshipFieldDef }
}

/**
 * A reverse, one-to-many or many-to-many lookup's value, without its column
 * alias, read over `relatedRelation` (the related table's view or base
 * table) under `over`'s alias and value when given. `undefined` for a lookup
 * through a key column of this table, which the caller reads.
 */
export const lookupListValue = (
  lookupField: LookupFieldInput,
  context: LookupContext,
  link: LookupLink,
  over: RelatedRead & { readonly relatedRelation: string }
): string | undefined => {
  const { name: lookupName, relationshipField, relatedField, filters } = lookupField
  if (link.kind === 'reverse') {
    return reverseLookupValue({
      lookupName,
      relationshipField,
      relatedField,
      relatedTable: link.relatedTable,
      filters,
      ...context,
      ...over,
    })
  }
  if (link.kind === 'many-to-many') {
    return manyToManyLookupValue({
      lookupName,
      relatedTable: link.relatedTable,
      relationshipField,
      relatedField,
      filters,
      ...context,
      ...over,
    })
  }
  if (link.kind === 'one-to-many') {
    return reverseLookupValue({
      lookupName,
      relationshipField: resolveForeignKeyColumn(
        link.relationshipFieldDef as Readonly<Record<string, unknown>>,
        relationshipField,
        context.parentTableName,
        context.allTables
      ),
      relatedField,
      relatedTable: link.relatedTable,
      filters,
      ...context,
      ...over,
    })
  }
  return undefined
}

/** Generate lookup column expression for forward, reverse, and many-to-many lookups */
export const generateLookupExpression = (
  lookupField: LookupFieldInput,
  context: LookupContext
): string => {
  const link = lookupLinkOf(lookupField, context)
  // Fallback: NULL if relationship is invalid
  if (link === undefined) return `NULL AS ${lookupField.name}`
  if (link.kind === 'many-to-one') {
    return generateManyToOneLookupExpression(lookupField, link.relationshipFieldDef, context)
  }
  const relatedRelation = relationFor(link.relatedTable, context.actualTableName, {
    field: lookupField,
    allTables: context.allTables,
  })
  return `${lookupListValue(lookupField, context, link, { relatedRelation }) ?? 'NULL'} AS ${lookupField.name}`
}
