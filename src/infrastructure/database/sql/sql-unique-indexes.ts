/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { ORGANIZATION_COLUMN } from '@/domain/models/app/auth/organizations-service'
import { holdsOrganizationColumn } from './sql-organization-column'
import type { Table } from '@/domain/models/app/tables'

/**
 * One unique index a table's `unique` rule becomes: every entry but a plain
 * one-field entry, which is the field's own `unique` instead.
 */
export interface TableUniqueIndex {
  /** The entry's `name`, else `uq_<table>_<fields>__<position>`. */
  readonly name: string
  readonly fields: readonly string[]
  /** The live-rows condition and the entry's own `where`, joined; absent for none. */
  readonly where?: string
  /** Whether it holds over every organisation, rather than inside each one. */
  readonly across?: boolean
}

/**
 * The key under which `applySchemaDefaults` lists, on a table, the unique
 * indexes its `unique` rules become. A symbol, so it is no option of the app
 * schema and never reaches a serialised config, a checksum or the stored
 * schema: the generators and the catalogue comparison read it, nothing else.
 */
export const UNIQUE_INDEXES: unique symbol = Symbol('sovrium.uniqueIndexes')

/** A table as `applySchemaDefaults` hands it to the generators. */
export type TableWithUniqueIndexes = Table & {
  readonly [UNIQUE_INDEXES]?: readonly TableUniqueIndex[]
}

/** The unique indexes `table`'s `unique` rules became; none before the defaults ran. */
export const uniqueIndexesOf = (table: Table): readonly TableUniqueIndex[] =>
  (table as TableWithUniqueIndexes)[UNIQUE_INDEXES] ?? []

/**
 * The key under which `applySchemaDefaults` lists, on a table, the fields whose
 * own uniqueness holds over every organisation of the app: a one-field rule
 * saying `across`, or a key a `foreignKeys` entry references, which must be
 * unique over every row.
 */
export const ACROSS_ORGANIZATIONS_COLUMNS: unique symbol = Symbol('sovrium.acrossOrganizations')

/** A table as `applySchemaDefaults` hands it to the generators, those fields marked. */
export type TableWithAcrossColumns = Table & {
  readonly [ACROSS_ORGANIZATIONS_COLUMNS]?: readonly string[]
}

/**
 * What closes the columns of a unique index of `table`: the organisation of
 * each record when the rule holds inside every one of them, nothing when it
 * holds over all (`across`) or the table has none. Both engines hold NULLs
 * distinct, so a record of no organisation collides with none.
 */
export const organizationKeyOf = (table: Table, across: boolean): readonly string[] =>
  holdsOrganizationColumn(table) && !across ? [ORGANIZATION_COLUMN] : []

/** {@link organizationKeyOf} the uniqueness of one field. */
export const organizationKeyOfField = (table: Table, fieldName: string): readonly string[] =>
  organizationKeyOf(
    table,
    ((table as TableWithAcrossColumns)[ACROSS_ORGANIZATIONS_COLUMNS] ?? []).includes(fieldName)
  )

/** The column list of the live-rows unique index of one field. */
export const liveUniqueKey = (table: Table, fieldName: string): string =>
  [quoteSqlIdentifier(fieldName), ...organizationKeyOfField(table, fieldName)].join(', ')
