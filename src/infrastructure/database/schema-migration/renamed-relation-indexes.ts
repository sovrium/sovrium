/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The indexes a table keeps under its former relation's name when its rows move
 * between `<name>` and `<name>_base`.
 *
 * The engine names an index after the relation it is on, and the index sync only
 * knows the names of today's relation. Left under the former name, an index is
 * held twice, and a unique one goes on refusing a value shared by two records
 * after its field stops being unique. So they go right after the rename, and the
 * table's index sync builds what the config declares under the new name.
 */

import { Effect } from 'effect'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { ORGANIZATION_COLUMN } from '@/domain/models/app/auth/organizations-service'
import {
  executeSQL,
  executeSQLStatements,
  type SQLExecutionError,
  type TransactionLike,
} from '../sql/sql-execution'
import { postgresStoredName } from '../sql/sql-junction-tables'
import type { Table } from '@/domain/models/app/tables'

/** How the index generators end the name of an index on one field. */
const FIELD_INDEX_SUFFIXES = ['_fk', '_unique', '_fulltext'] as const

/** The names the index generators give the indexes of `relation`, for the fields it has. */
const indexNamesOf = (
  relation: string,
  fields: readonly { readonly name: string }[]
): ReadonlySet<string> =>
  new Set(
    [
      `idx_${relation}_deleted_at`,
      `idx_${relation}_${ORGANIZATION_COLUMN}`,
      ...fields.flatMap(({ name }) => [
        `${relation}_${name}_key`,
        ...FIELD_INDEX_SUFFIXES.map((suffix) => `idx_${relation}_${name}${suffix}`),
      ]),
    ].flatMap((name) => [name, postgresStoredName(name)])
  )

/** One index of a table; `held` when a foreign key of another table relies on it. */
interface LiveIndex {
  readonly name: string
  readonly unique: boolean
  readonly held: boolean
}

/** The two names a table's rows can live under, `physical` the one of today. */
interface RelationNames {
  readonly physical: string
  readonly other: string
}

/**
 * Whether the engine named `index` after `relations.other`: the `<other>_…_key`
 * of a unique field, one renamed or removed since included, and the
 * `idx_<other>_…` of a link, an autonumber, a searched text, the trash date or
 * the organisation. An index made by hand keeps its name. One that reads as
 * named after both is today's: `tasks_base_ref_key` on `tasks_base`, and on
 * `tasks` when it has a field `base_ref`.
 */
export const isStrandedIndex = (
  { name: index, unique }: Pick<LiveIndex, 'name' | 'unique'>,
  { physical, other }: RelationNames,
  fields: readonly { readonly name: string }[]
): boolean => {
  if (indexNamesOf(physical, fields).has(index)) return false
  if (physical.startsWith(other) && index.startsWith(`${physical}_`)) return false
  return (
    (unique && index.startsWith(`${other}_`) && index.endsWith('_key')) ||
    indexNamesOf(other, fields).has(index)
  )
}

/** The indexes made by `CREATE INDEX`: one that backs a constraint is the constraint's. */
const INDEXES_SQL = {
  sqlite: `SELECT name, "unique" AS single, 0 AS held FROM pragma_index_list($1) WHERE origin = 'c'`,
  postgres: `SELECT ic.relname AS name, i.indisunique AS single,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid = i.indexrelid AND k.contype = 'f') AS held
  FROM pg_index i
  JOIN pg_class ic ON ic.oid = i.indexrelid
  JOIN pg_class t ON t.oid = i.indrelid
 WHERE t.relname = $1 AND pg_table_is_visible(t.oid)
   AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid = i.indexrelid AND k.contype IN ('p', 'u', 'x'))`,
} as const

/**
 * The statements that leave no engine index of a table under its former name.
 * PostgreSQL refuses to drop an index a foreign key relies on, so that one takes
 * today's name instead. Pure.
 */
export const strandedIndexStatements = (
  indexes: readonly LiveIndex[],
  relations: RelationNames,
  fields: readonly { readonly name: string }[]
): readonly string[] => {
  const taken = new Set(indexes.map((index) => index.name))
  return indexes
    .filter((index) => isStrandedIndex(index, relations, fields))
    .flatMap(({ name, held }) => {
      if (!held) return [`DROP INDEX IF EXISTS ${quoteSqlIdentifier(name)}`]
      const next = postgresStoredName(name.replace(relations.other, relations.physical))
      return taken.has(next)
        ? []
        : [`ALTER INDEX ${quoteSqlIdentifier(name)} RENAME TO ${quoteSqlIdentifier(next)}`]
    })
}

/** Run {@link strandedIndexStatements} over the indexes the catalog holds for `table`. */
export const retireStrandedIndexes = (
  tx: TransactionLike,
  table: Table,
  relations: RelationNames
): Effect.Effect<void, SQLExecutionError> =>
  executeSQL(tx, INDEXES_SQL[tx.dialect], [relations.physical]).pipe(
    Effect.map((rows) =>
      (rows as readonly Readonly<Record<string, unknown>>[]).map((row) => ({
        name: String(row['name']),
        unique: Boolean(row['single']),
        held: row['held'] === true,
      }))
    ),
    Effect.flatMap((indexes) =>
      executeSQLStatements(tx, strandedIndexStatements(indexes, relations, table.fields))
    )
  )
