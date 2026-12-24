/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The names of the dates the engine keeps on every record, each with the field
 * type that declares it.
 *
 * Every table holds `created_at`, `updated_at` and `deleted_at` columns of its
 * own. A field declared under one of those names with the matching type is that
 * date, declared. A field declared under one of them with ANOTHER type (a
 * `datetime` named `updated_at`) would share the engine's column; it is warned
 * about until it is refused, and meanwhile it IS the engine's date: the engine
 * builds and stamps the column, and refuses a value sent for it.
 */

import {
  INTRINSIC_CREATED_AT_COLUMN,
  INTRINSIC_DELETED_AT_COLUMN,
  INTRINSIC_UPDATED_AT_COLUMN,
} from './system-fields'

/** Each engine-kept date column, with the field type declaring it. */
export const ENGINE_DATE_TYPE_BY_NAME: ReadonlyMap<string, string> = new Map([
  [INTRINSIC_CREATED_AT_COLUMN, 'created-at'],
  [INTRINSIC_UPDATED_AT_COLUMN, 'updated-at'],
  [INTRINSIC_DELETED_AT_COLUMN, 'deleted-at'],
])

/** A field as these rules read it: its name and its type. */
interface NamedField {
  readonly name: string
  readonly type: string
}

/**
 * Whether `field` takes the name of an engine-kept date under another type
 * (`updated_at` declared as a `datetime`): the column is the engine's, not the
 * field's.
 */
export const isMisdeclaredEngineDate = (field: NamedField): boolean => {
  const engineType = ENGINE_DATE_TYPE_BY_NAME.get(field.name)
  return engineType !== undefined && field.type !== engineType
}

/**
 * Whether `fields` declare the engine-kept date `column` as a field of its own
 * type, whose definition then builds the column. A field of that name with
 * another type does not: the engine builds the column as for a table declaring
 * none.
 */
export const declaresEngineDate = (fields: readonly NamedField[], column: string): boolean =>
  fields.some((field) => field.name === column && !isMisdeclaredEngineDate(field))

/**
 * Whether `field`'s definition builds its own column: every field but one named
 * after an engine-kept date with another type, whose column is the engine's.
 */
export const ownsItsColumn = (field: NamedField): boolean => !isMisdeclaredEngineDate(field)

/** A table as {@link withoutEngineDateValues} reads it: its name and its fields. */
interface NamedTable {
  readonly name: string
  readonly fields: readonly NamedField[]
}

/**
 * Whether `field` is one of the dates the engine keeps on every record: a field
 * of a `created-at`, `updated-at` or `deleted-at` type, whatever its name, or a
 * field named after one of them, whatever its type.
 */
export const isEngineDateField = (field: NamedField): boolean =>
  ENGINE_DATE_TYPES.has(field.type) || ENGINE_DATE_TYPE_BY_NAME.has(field.name)

const ENGINE_DATE_TYPES: ReadonlySet<string> = new Set(ENGINE_DATE_TYPE_BY_NAME.values())

/**
 * `values` without the value sent for a field of `tableName` that is one of the
 * engine's dates ({@link isEngineDateField}): the engine stamps it. A road
 * writing from config or stored data (an automation step, a hosted form, a
 * booking link, a date dependency, a version restore) writes the rest of the
 * record; a road where the caller typed the value refuses it before this.
 */
export const withoutEngineDateValues = (
  tables: ReadonlyArray<NamedTable> | undefined,
  tableName: string,
  values: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const fields = tables?.find((table) => table.name === tableName)?.fields ?? []
  const engineDates = new Set(fields.filter(isEngineDateField).map((field) => field.name))
  return Object.keys(values).some((name) => engineDates.has(name))
    ? Object.fromEntries(Object.entries(values).filter(([name]) => !engineDates.has(name)))
    : values
}
