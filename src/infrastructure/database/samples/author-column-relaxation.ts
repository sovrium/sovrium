/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Let a table's `created-by` column hold nobody. The engine builds it `NOT
 * NULL`: a record goes with the account that wrote it, so it always names
 * somebody. A record of a person's own that a sample account wrote stays when
 * the account goes, and then names nobody; the column is changed for that, on
 * the tables that hold such a record and only there. A later migration leaves
 * it as it is (`column-detection.ts`, `migration-utils.ts`).
 *
 * PostgreSQL drops the constraint. SQLite cannot, so the table is rebuilt from
 * its live definition with only that column's `NOT NULL` taken out, its rows
 * copied as they are, its indexes and triggers replayed.
 */

import { sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { parseDatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'
import { openSqliteDdlDatabase, runSqliteSchemaTransaction } from '../sql/dialect-ddl'
import { executeRawOn } from '../sql/dialect-execute'
import { inTurn } from '../sql/statement-slices'
import { copyDataAndResetSequences } from '../table-operations/migration-utils'
import type { DatabaseService, TransactionOn } from '../drizzle/layer'
import type { TransactionLike } from '../sql/sql-execution'

/** One column naming who wrote a record, that must name somebody. */
export interface AuthorColumn {
  readonly relation: string
  readonly column: string
}

/** Those of `columns` the database refuses to hold empty. */
export const requiredAmong = async (
  { tx, dialect }: TransactionOn,
  relation: string,
  columns: readonly string[]
): Promise<readonly string[]> => {
  if (columns.length === 0) return []
  const rows = await executeRawOn(
    dialect.kind,
    tx,
    dialect.kind === 'sqlite'
      ? sql`SELECT name FROM pragma_table_info(${relation}) WHERE "notnull" = 1`
      : sql`SELECT column_name AS name FROM information_schema.columns
            WHERE table_schema = current_schema() AND table_name = ${relation} AND is_nullable = 'NO'`
  )
  const required = new Set(rows.map((row) => String(row['name'])))
  return columns.filter((column) => required.has(column))
}

/**
 * `ddl`, a table's stored `CREATE TABLE` text, with each of `columns` allowed
 * to be empty; `undefined` when one is not declared `NOT NULL` exactly once.
 */
export const withNullableColumns = (ddl: string, columns: readonly string[]): string | undefined =>
  columns.reduce<string | undefined>((text, column) => {
    if (text === undefined) return undefined
    const declared = new RegExp(`((?:^|[,(\\n])\\s*"?${column}"?\\s+\\w+)\\s+NOT\\s+NULL\\b`, 'g')
    return (text.match(declared) ?? []).length === 1 ? text.replace(declared, '$1') : undefined
  }, ddl)

const rebuild = async (
  tx: TransactionLike,
  relation: string,
  columns: readonly string[]
): Promise<void> => {
  const scratch = `${relation}__nobody`
  const [definition] = await tx.unsafe(
    `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = $1`,
    [relation]
  )
  const live = String((definition as { readonly sql?: unknown } | undefined)?.sql ?? '')
  const relaxed = withNullableColumns(live, columns)
  const created = relaxed?.replace(
    /^\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"[^"]+"|\S+?)(?=[\s(])/i,
    `CREATE TABLE ${quoteSqlIdentifier(scratch)}`
  )
  if (created === undefined || created === relaxed) {
    throw new Error(`the definition of ${relation} does not say who wrote a record as expected`)
  }
  const dependents = await tx.unsafe(
    `SELECT sql FROM sqlite_master WHERE tbl_name = $1 AND type IN ('index', 'trigger') AND sql IS NOT NULL ORDER BY rowid`,
    [relation]
  )
  const copied = await tx.unsafe(`SELECT name FROM pragma_table_xinfo($1) WHERE hidden = 0`, [
    relation,
  ])
  await tx.unsafe(created)
  await Effect.runPromise(
    copyDataAndResetSequences({
      ...{ tx, tempTableName: scratch, physicalTableName: relation },
      commonColumns: copied.map((row) => String((row as { readonly name: unknown }).name)),
      newColumnInfo: new Map(),
    })
  )
  // The original goes before the copy takes its name: another table's foreign
  // key and a view keep naming it, and find the copy there.
  const statements = [
    `DROP TABLE ${quoteSqlIdentifier(relation)}`,
    `ALTER TABLE ${quoteSqlIdentifier(scratch)} RENAME TO ${quoteSqlIdentifier(relation)}`,
    ...dependents.map((row) => String((row as { readonly sql: unknown }).sql)),
  ]
  await inTurn(statements, (statement) => tx.unsafe(statement))
}

/** The columns to relax, per relation. */
const byRelation = (columns: readonly AuthorColumn[]): ReadonlyMap<string, readonly string[]> =>
  new Map(
    [...Map.groupBy(columns, ({ relation }) => relation)].map(
      ([relation, own]) => [relation, own.map(({ column }) => column)] as const
    )
  )

/**
 * Let `columns` hold nobody. A run stopped right after leaves columns that
 * accept an empty value and hold none.
 */
export const allowNobodyIn = async (
  { client, dialect }: DatabaseService,
  columns: readonly AuthorColumn[]
): Promise<void> => {
  if (columns.length === 0) return
  if (dialect.kind !== 'sqlite') {
    await inTurn(columns, ({ relation, column }) =>
      executeRawOn(
        dialect.kind,
        client,
        sql`ALTER TABLE ${sql.identifier(relation)} ALTER COLUMN ${sql.identifier(column)} DROP NOT NULL`
      )
    )
    return
  }
  const config = parseDatabaseDialectConfig(Bun.env)
  if (config.dialect !== 'sqlite') return
  const connection = openSqliteDdlDatabase(config.path)
  try {
    // Off, a rename rewrites the views reading the table, which name it already.
    connection.exec('PRAGMA legacy_alter_table = ON')
    await runSqliteSchemaTransaction(connection, async (tx) => {
      await inTurn([...byRelation(columns)], ([relation, own]) => rebuild(tx, relation, own))
    })
  } finally {
    connection.close()
  }
}
