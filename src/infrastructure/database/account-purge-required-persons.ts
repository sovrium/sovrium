/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isFieldNotNull } from '@/infrastructure/database/sql/sql-field-predicates'
import { userFieldNames } from './account-purge-runs'
import type { Fields } from '@/domain/models/app/tables/fields'

/** A table as the person-field reading needs it: its fields and its primary key. */
interface PersonFieldTable {
  readonly name: string
  readonly fields: ReadonlyArray<{
    readonly name: string
    readonly type: string
    readonly allowMultiple?: unknown
    readonly required?: unknown
  }>
  readonly primaryKey?: { readonly type?: string; readonly fields?: readonly string[] }
}

/**
 * The one-person `user` fields of `tableName` whose column cannot hold empty:
 * the row cannot exist without the person it names, so her erasure deletes it.
 *
 * "Cannot hold empty" is decided from the config by the predicate the DDL uses
 * ({@link isFieldNotNull}), with the field's membership of a composite primary
 * key: a field declared `required`, or one the table's key is made of whatever
 * its `required` says. Deciding it from the config, never from the live column,
 * makes both engines delete the same rows, even where SQLite keeps a composite
 * key member nullable. The predicate reads only the field's `type` and
 * `required`, which is all a `user` field brings to it.
 */
export const requiredUserFieldNames = (
  tables: ReadonlyArray<PersonFieldTable> | undefined,
  tableName: string
): readonly string[] => {
  const table = tables?.find((candidate) => candidate.name === tableName)
  const keyFields = table?.primaryKey?.type === 'composite' ? (table.primaryKey.fields ?? []) : []
  return userFieldNames(tables, tableName).filter((name) => {
    const field = table?.fields.find((candidate) => candidate.name === name)
    return field !== undefined && isFieldNotNull(field as Fields[number], keyFields.includes(name))
  })
}
