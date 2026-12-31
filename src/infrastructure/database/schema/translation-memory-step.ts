/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The AI translation step's memory through a migration, in its transaction.
 *
 * The memory is keyed by a table's and a field's configured names. A migration
 * that renames a table or a field (the configuration keeps its `id`) renames
 * the memory with it, so a record's unchanged translations are still reused
 * afterwards. A migration that stops declaring a table, or stops declaring a
 * field translatable, deletes their memory: it describes nothing the instance
 * still holds. The renames run first, so a renamed field is never mistaken for
 * a dropped one.
 */

import { Effect } from 'effect'
import { declaresTranslatable } from '@/domain/models/app/tables/translatable-field-service'
import { detectFieldRenames, detectTableRenames } from '../schema-migration/rename-detection'
import { qualifiedSystemTable } from '../sql/dialect-ddl'
import { executeSQL, type SQLExecutionError, type TransactionLike } from '../sql/sql-execution'
import type { Table } from '@/domain/models/app/tables'
import type { AuthoredTableIds } from '@/domain/models/app/tables/authored-table-ids-service'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/** A statement and its bound values, `$n` placeholders on both engines. */
interface BoundStatement {
  readonly sql: string
  readonly params: readonly string[]
}

/** The schema the previous migration stored, as the rename detection reads it. */
type PreviousSchema = { readonly tables: readonly object[] } | undefined

/**
 * The renames a migration carries the memory through: each table renamed under
 * an id its author wrote (`[from, to]`), and each field renamed in a table
 * (`[table, from, to]`, the table under its new name). A field is looked for
 * in the table's previous declaration, under the table's previous name.
 */
export const translationMemoryRenames = (
  tables: readonly Table[],
  previousSchema: PreviousSchema,
  authoredIds: AuthoredTableIds
): {
  readonly tables: ReadonlyArray<readonly [string, string]>
  readonly fields: ReadonlyArray<readonly [string, string, string]>
} => {
  const tableRenames = detectTableRenames(tables, previousSchema, authoredIds)
  const previousNameOf = new Map([...tableRenames].map(([from, to]) => [to, from]))
  return {
    tables: [...tableRenames],
    fields: tables.flatMap((table) =>
      [
        ...detectFieldRenames(
          previousNameOf.get(table.name) ?? table.name,
          table.fields,
          previousSchema
        ),
      ].map(([from, to]) => [table.name, from, to] as const)
    ),
  }
}

/**
 * The statements that carry the memory through the renames: the rows already
 * under a new name are deleted first (they describe a table or field the
 * configuration no longer declares under it), then the old name's rows take it.
 */
export const translationMemoryRenameStatements = (
  dialect: DatabaseDialect,
  renames: ReturnType<typeof translationMemoryRenames>
): readonly BoundStatement[] => {
  const memory = qualifiedSystemTable(dialect, 'record_translations')
  return [
    ...renames.tables.flatMap(([from, to]) => [
      { sql: `DELETE FROM ${memory} WHERE table_name = $1`, params: [to] },
      { sql: `UPDATE ${memory} SET table_name = $1 WHERE table_name = $2`, params: [to, from] },
    ]),
    ...renames.fields.flatMap(([table, from, to]) => [
      {
        sql: `DELETE FROM ${memory} WHERE table_name = $1 AND field_name = $2`,
        params: [table, to],
      },
      {
        sql: `UPDATE ${memory} SET field_name = $1 WHERE table_name = $2 AND field_name = $3`,
        params: [to, table, from],
      },
    ]),
  ]
}

/** The `(table, field)` pairs the config declares translatable, by configured name. */
const declaredTranslatablePairs = (
  tables: readonly Table[]
): ReadonlyArray<readonly [string, string]> =>
  tables.flatMap((table) =>
    table.fields.filter(declaresTranslatable).map((field) => [table.name, field.name] as const)
  )

/**
 * The statement deleting the memory of every `(table, field)` pair the config
 * does not declare translatable: a table no longer declared, a field removed
 * or no longer translatable. With none declared, the whole memory goes.
 */
export const undeclaredTranslationMemoryDelete = (
  dialect: DatabaseDialect,
  tables: readonly Table[]
): BoundStatement => {
  const pairs = declaredTranslatablePairs(tables)
  const memory = qualifiedSystemTable(dialect, 'record_translations')
  if (pairs.length === 0) return { sql: `DELETE FROM ${memory}`, params: [] }
  const rows = pairs
    .map((_, i) => `(CAST($${String(2 * i + 1)} AS TEXT), CAST($${String(2 * i + 2)} AS TEXT))`)
    .join(', ')
  return {
    sql: `DELETE FROM ${memory} WHERE (table_name, field_name) NOT IN (VALUES ${rows})`,
    params: pairs.flat(),
  }
}

/**
 * The migration's memory step, in its transaction: the renames carried
 * through, then the memory of what the config no longer declares deleted.
 */
export const reconcileTranslationMemory = (
  tx: TransactionLike,
  tables: readonly Table[],
  previous: { readonly schema: PreviousSchema; readonly authoredIds: AuthoredTableIds }
): Effect.Effect<void, SQLExecutionError> =>
  Effect.forEach(
    [
      ...translationMemoryRenameStatements(
        tx.dialect,
        translationMemoryRenames(tables, previous.schema, previous.authoredIds)
      ),
      undeclaredTranslationMemoryDelete(tx.dialect, tables),
    ],
    (statement) => executeSQL(tx, statement.sql, statement.params),
    { discard: true }
  )
