/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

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
