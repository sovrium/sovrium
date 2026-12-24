/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The live-rows unique index names of fields whose `<table>_<field>_key`
 * another (table, field) pair of the same app derives too.
 */

import { liveUniqueIndexName, tableConstraintPrefix } from './sql-key-constraints'
import type { Table } from '@/domain/models/app/tables'

/**
 * The live-rows unique index name of a field whose `<table>_<field>_key` another
 * (table, field) pair of the app derives too (`team_member` + `email`, `team` +
 * `member_email`): `<table>__<field>_key`. A table's database name never holds
 * `__` nor ends with `_`, and a field name starts with a letter, so the first
 * `__` is where the table ends and no other pair spells the same name.
 */
export const sharedLiveUniqueIndexName = (relationName: string, fieldName: string): string =>
  `${tableConstraintPrefix(relationName)}__${fieldName}_key`

/**
 * The key under which `applyUniqueDefaults` lists, on a table, the live-unique
 * fields whose plain index name another (table, field) pair of the app derives.
 * A symbol, like `REFERENCED_KEY_COLUMNS`, so it never reaches a checksum.
 */
export const SHARED_UNIQUE_NAME_COLUMNS: unique symbol = Symbol('sovrium.sharedUniqueNameColumns')

/** A table as `applyUniqueDefaults` hands it on, its shared-name fields marked. */
export type TableWithSharedUniqueNames = Table & {
  readonly [SHARED_UNIQUE_NAME_COLUMNS]?: readonly string[]
}

/**
 * The name the live-rows unique index of `fieldName` on `table` is built under:
 * {@link sharedLiveUniqueIndexName} when the app holds another pair deriving
 * the plain name (an index name is shared by the whole database, and the second
 * `CREATE UNIQUE INDEX IF NOT EXISTS` would build nothing), else
 * {@link liveUniqueIndexName}.
 */
export const liveUniqueIndexNameOf = (
  table: Table,
  relationName: string,
  fieldName: string
): string =>
  ((table as TableWithSharedUniqueNames)[SHARED_UNIQUE_NAME_COLUMNS] ?? []).includes(fieldName)
    ? sharedLiveUniqueIndexName(relationName, fieldName)
    : liveUniqueIndexName(relationName, fieldName)

/**
 * Whether `indexName` is a name the engine builds the live-rows unique index of
 * `fieldName` on `relationName` under, for a reader holding no config.
 */
export const isLiveUniqueIndexName = (
  indexName: string,
  relationName: string,
  fieldName: string
): boolean =>
  indexName === liveUniqueIndexName(relationName, fieldName) ||
  indexName === sharedLiveUniqueIndexName(relationName, fieldName)
