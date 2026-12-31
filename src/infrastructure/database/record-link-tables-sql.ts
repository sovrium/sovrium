/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The many-to-many links of records about to be deleted for good. A link is a
 * row of a link table naming a record at each end, with a foreign key on both,
 * so the database refuses to delete a record while one names it. Ending the
 * links first lets the record go; the records at the other end stay.
 */

import { sql } from 'drizzle-orm'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import {
  generateJunctionTableName,
  junctionKeyColumns,
} from '@/infrastructure/database/sql/sql-junction-tables'
import { chunksOf, inTurn } from '@/infrastructure/database/sql/statement-slices'
import type { TransactionOn } from '@/infrastructure/database/drizzle/layer'
import type { RecordSet } from '@/infrastructure/database/record-cascade-closure-sql'

/** The app's tables, as far as their links go. */
export type LinkingTables =
  | ReadonlyArray<{
      readonly name: string
      readonly fields?: ReadonlyArray<{
        readonly name: string
        readonly type: string
        readonly relatedTable?: string
        readonly relationType?: string
        readonly onDelete?: string
      }>
    }>
  | undefined

/** A link table, and its column naming the records of one table. */
interface LinkEnd {
  readonly relation: string
  readonly column: string
  /** The field says a record it links to may not go: `restrict`, or `no-action`. */
  readonly keeps: boolean
}

/** Every link table a record of `tableName` may stand in, and the column naming it. */
export const linkTablesOf = (tables: LinkingTables, tableName: string): readonly LinkEnd[] => {
  const table = sanitizeTableName(tableName)
  return (tables ?? []).flatMap((source) =>
    (source.fields ?? []).flatMap(({ name, type, relatedTable, relationType, onDelete }) => {
      if (type !== 'relationship' || relationType !== 'many-to-many') return []
      if (relatedTable === undefined) return []
      const relation = generateJunctionTableName(source, { name, relatedTable })
      const [from, to] = junctionKeyColumns(source.name, relatedTable)
      const keeps = onDelete === 'restrict' || onDelete === 'no-action'
      return [
        ...(sanitizeTableName(source.name) === table
          ? [{ relation, column: from, keeps: false }]
          : []),
        ...(sanitizeTableName(relatedTable) === table ? [{ relation, column: to, keeps }] : []),
      ]
    })
  )
}

/**
 * End the links of the records `ids` of `tableName`, and of the ones the
 * database deletes with them (`cascaded`), on the transaction that deletes
 * them and before it does: a refused delete rolls back, and keeps its links.
 * A link whose field says `onDelete: restrict` or `no-action` is left to refuse
 * the delete of the record it points to.
 */
export const endRecordLinks = async (
  { tx, dialect }: TransactionOn,
  tables: LinkingTables,
  {
    tableName,
    ids,
    cascaded,
  }: {
    readonly tableName: string
    readonly ids: readonly unknown[]
    readonly cascaded: RecordSet
  }
): Promise<void> => {
  const leaving: readonly (readonly [string, readonly unknown[]])[] = [
    [tableName, ids],
    ...[...cascaded].map(([table, reached]) => [table, [...reached]] as const),
  ]
  const slices = leaving.flatMap(([table, records]) =>
    linkTablesOf(tables, table)
      .filter(({ keeps }) => !keeps)
      .flatMap((end) => chunksOf(records).map((slice) => ({ ...end, slice })))
  )
  await inTurn(slices, ({ relation, column, slice }) =>
    executeRawOn(
      dialect.kind,
      tx,
      sql`DELETE FROM ${sql.identifier(relation)} WHERE ${sql.identifier(column)} IN (${sql.join(
        slice.map((id) => sql`${id}`),
        sql`, `
      )})`
    )
  )
}
