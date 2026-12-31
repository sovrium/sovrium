/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { App } from '@/domain/models/app'
import type { Table } from '@/domain/models/app/tables'

/**
 * The column type a `postgres.columns` entry gives a field, stamped on the
 * field the schema initializer hands the generators (`applySchemaDefaults`),
 * as `RECORD_LANGUAGES` carries the app's languages. A symbol: the
 * stored snapshot, the checksum and the definition comparison never see it.
 *
 * `enum` says the type is a declared enum: such a column enforces its values
 * itself, so the generators write no CHECK of the options beside it (a CHECK
 * naming a value appended in the same transaction is refused by PostgreSQL).
 */
export const POSTGRES_COLUMN_TYPE: unique symbol = Symbol('sovrium.postgresColumnType')

/** What the stamp carries. */
export interface PostgresColumnType {
  readonly type: string
  readonly enum: boolean
}

/** The column type stamped on a field, or `undefined` when its own type applies. */
export const postgresColumnTypeOf = (field: object): PostgresColumnType | undefined =>
  (field as { readonly [POSTGRES_COLUMN_TYPE]?: PostgresColumnType })[POSTGRES_COLUMN_TYPE]

/**
 * Stamp each `postgres.columns` entry on the field it names. An app with no
 * block keeps its tables untouched.
 */
export const stampPostgresColumnTypes = (
  tables: readonly Table[],
  postgres: App['postgres']
): readonly Table[] => {
  const columns = postgres?.columns ?? {}
  if (Object.keys(columns).length === 0) return tables
  const enums = new Set(
    (postgres?.types ?? []).filter((type) => type.kind === 'enum').map((type) => type.name)
  )
  return tables.map((table) => ({
    ...table,
    fields: table.fields.map((field) => {
      const type = columns[`${table.name}.${field.name}`]
      if (type === undefined) return field
      const stamp: PostgresColumnType = { type, enum: enums.has(type) }
      return { ...field, [POSTGRES_COLUMN_TYPE]: stamp }
    }),
  }))
}
