/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { belongsToOrganizations, type OrganizationsAppLike } from '../auth/organizations-service'
import { findTableByName } from './table-lookup-service'

/**
 * The fields of a table that name records of another one, and the keys a set of
 * values names through them. Pure.
 *
 * Two kinds. A LINK names its target by `id`: a relationship field, one key or
 * a list. A DECLARED KEY names it by columns the author chose: a `foreignKeys`
 * entry, or a relationship with a `relatedField`. The database alone checks a
 * declared key, over every record, which is right where records are not told
 * apart: so declared keys are listed on a customer table only, where a target
 * must be of the same organisation.
 */

interface FieldLike {
  readonly name: string
  readonly type: string
  readonly relatedTable?: unknown
  readonly relationType?: unknown
  readonly relatedField?: unknown
}

interface TableLike {
  readonly name: string
  readonly fields: ReadonlyArray<FieldLike>
  readonly foreignKeys?: ReadonlyArray<{
    readonly fields: ReadonlyArray<string>
    readonly referencedTable: string
    readonly referencedFields: ReadonlyArray<string>
  }>
}

interface AppLike extends OrganizationsAppLike {
  readonly tables?: ReadonlyArray<TableLike>
}

type Values = Readonly<Record<string, unknown>>

/** A relationship field that names records by `id` on a write. */
export interface LinkField {
  readonly name: string
  readonly relatedTable: string
  readonly many: boolean
}

/** The fields of a customer table naming a record of `relatedTable` by other columns than a link's. */
export interface DeclaredKey {
  /** The field a refusal names. */
  readonly name: string
  readonly fields: readonly string[]
  readonly relatedTable: string
  /** The columns of the related table, matched to `fields` by position. */
  readonly columns: readonly string[]
}

/** The relationship fields that store keys: a one-to-many stores none. */
const storedLinksOf = (table: TableLike | undefined) =>
  (table?.fields ?? []).flatMap((field) =>
    field.type === 'relationship' &&
    typeof field.relatedTable === 'string' &&
    field.relationType !== 'one-to-many'
      ? [{ field, relatedTable: field.relatedTable, many: field.relationType === 'many-to-many' }]
      : []
  )

/** The column a single link names its target by, when its author chose one. */
const chosenColumnOf = ({ relatedField, relationType }: FieldLike): string | undefined =>
  typeof relatedField === 'string' && relatedField !== 'id' && relationType !== 'many-to-many'
    ? relatedField
    : undefined

/**
 * The relationship fields of `tableName` that hold keys: many-to-one and
 * one-to-one hold one, many-to-many a list. A one-to-many holds nothing, and
 * one naming its target by another column of a customer table is among
 * {@link declaredKeysOf}.
 */
export const linkFieldsOf = (app: AppLike, tableName: string): readonly LinkField[] =>
  storedLinksOf(findTableByName(app.tables, tableName))
    .filter(
      ({ field }) => chosenColumnOf(field) === undefined || !belongsToOrganizations(app, tableName)
    )
    .map(({ field, relatedTable, many }) => ({ name: field.name, relatedTable, many }))

/** The declared keys of `tableName`: none unless its records each belong to one organisation. */
export const declaredKeysOf = (app: AppLike, tableName: string): readonly DeclaredKey[] => {
  if (!belongsToOrganizations(app, tableName)) return []
  const table = findTableByName(app.tables, tableName)
  return [
    ...storedLinksOf(table).flatMap(({ field, relatedTable }) => {
      const column = chosenColumnOf(field)
      return column === undefined
        ? []
        : [{ name: field.name, fields: [field.name], relatedTable, columns: [column] }]
    }),
    ...(table?.foreignKeys ?? []).map((key) => ({
      name: key.fields[0] ?? '',
      fields: key.fields,
      relatedTable: key.referencedTable,
      columns: key.referencedFields,
    })),
  ]
}

const isBlank = (value: unknown): boolean => value === undefined || value === null || value === ''

/** One value as a key compares it; a value no key can be is itself, and names no record. */
const partOf = (value: unknown): string => {
  if (value instanceof Date) return value.toISOString()
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

/**
 * The parts of the key `values` hold under `fields`, or `undefined` when one of
 * them is empty: a key with an empty part names no record, and none is asked for.
 */
export const keyPartsOf = (
  values: Values,
  fields: readonly string[]
): readonly string[] | undefined =>
  fields.some((field) => isBlank(values[field]))
    ? undefined
    : fields.map((field) => partOf(values[field]))

/** Whether two keys name the same record. */
export const isSameKey = (
  one: readonly string[] | undefined,
  other: readonly string[] | undefined
): boolean =>
  one !== undefined &&
  one.length === other?.length &&
  one.every((part, index) => part === other[index])

/** Whether `values` write any part of `key`. */
export const writesKey = (values: Values, key: DeclaredKey): boolean =>
  key.fields.some((field) => Object.hasOwn(values, field))

/** Whether `values` write some parts of `key` and leave the others as the record holds them. */
export const writesKeyInPart = (values: Values, key: DeclaredKey): boolean =>
  writesKey(values, key) && !key.fields.every((field) => Object.hasOwn(values, field))
