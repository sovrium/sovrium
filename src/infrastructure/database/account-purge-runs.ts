/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The automation runs an erasure scrubs, inside the erasure's transaction.
 *
 * A run keeps what it read with the engine's authority — a captured record, a
 * step's copy of it, an error quoting it — long after the record is gone. So
 * every run that read one of the erased person's records, a record naming her
 * (a `user` field, a last-editor or deleted-by stamp), or a record the config
 * removes with hers (`onDelete: 'cascade'`) loses every value it captured or
 * produced: its trigger data, each step's input, output, error, logs and
 * recorded reads, its own error, and what every request it or its agents raised
 * quotes: its message, its held call, what the call did and who was asked.
 * Its steps, their statuses and its timings stay; `values_erased_at` marks it;
 * its operator-search row goes.
 *
 * Which runs read which records is the index each run writes as it finishes —
 * or parks on a long wait — (`system.automation_run_refs`, by id), so a run
 * still waiting is found and cancelled too; this is exact rather than a search
 * of the run history for her id. A ref of `'*'` stands for a whole table.
 *
 * The records are collected BEFORE the erasure deletes or empties anything:
 * afterwards nothing names her any more. Every statement is plain SQL that
 * runs unchanged on both engines; only the table references differ.
 */

import { sql, type SQL } from 'drizzle-orm'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { isUserListField } from '@/domain/models/app/tables/user-list-field-service'
import {
  followCascades,
  type RecordSet,
} from '@/infrastructure/database/record-cascade-closure-sql'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { holdsRowNaming, withWholeTables } from './account-purge-keyless-tables'
import { asRunIndexNames } from './account-purge-run-index'
import { scrubRuns } from './account-purge-run-scrub'
import { idsListing } from './account-purge-user-lists'
import { getExistingColumnNames } from './sql/dialect-introspection'
import { chunksOf, inList, inTurn } from './sql/statement-slices'
import type { Dialect, TransactionOn } from './drizzle/layer'

/** Record ids per table: the records an erasure deletes or empties a field of. */
export type ErasedRecords = RecordSet

/** A table that deletes its rows with another table's: the child and its link column. */
export interface CascadingChild {
  readonly table: string
  readonly column: string
}

/** One app table as the run scrub reads it: what names her, and what goes with its rows. */
export interface ErasureReachTable {
  readonly name: string
  /** Columns whose match means "the user AUTHORED this row": the row is deleted. */
  readonly createdByColumns: readonly string[]
  /** Columns naming the user on somebody else's row: updated-by, deleted-by, `user` fields. */
  readonly namingColumns: readonly string[]
  /** The `user` fields holding several people: a record lists her among them. */
  readonly listColumns?: readonly string[]
  /** The tables whose rows the config deletes with this table's (`onDelete: 'cascade'`). */
  readonly cascadedBy: readonly CascadingChild[]
}

/** How many cascades deep removed records are followed. */
const MAX_CASCADE_DEPTH = 8

/** The ids of `table`'s rows whose `column` holds one of `values`, read as text. */
const idsWhere = async (
  { tx, dialect }: TransactionOn,
  table: string,
  column: string,
  values: readonly string[]
): Promise<readonly string[]> => {
  const found = await inTurn(chunksOf(values), (chunk) =>
    executeRawOn(
      dialect.kind,
      tx,
      sql`SELECT id FROM ${sql.identifier(table)} WHERE CAST(${sql.identifier(column)} AS TEXT) IN (${inList(chunk)})`
    )
  )
  return found.flat().map((row) => String(row['id']))
}

/** The columns of `table` among `candidates` that exist. */
const existingColumns = async (
  { tx, dialect }: TransactionOn,
  table: string,
  candidates: readonly string[]
): Promise<readonly string[]> => {
  const existing = await getExistingColumnNames(dialect.kind, tx, table, candidates)
  return candidates.filter((column) => existing.has(column))
}

/** The list columns of `table` that exist. */
const listColumnsOf = (on: TransactionOn, table: ErasureReachTable): Promise<readonly string[]> =>
  (table.listColumns ?? []).length === 0
    ? Promise.resolve([])
    : existingColumns(on, table.name, table.listColumns ?? [])

/** `ids` added to the record set of `table`. */
const withIds = (records: ErasedRecords, table: string, ids: readonly string[]): ErasedRecords =>
  ids.length === 0
    ? records
    : new Map([...records, [table, new Set([...(records.get(table) ?? []), ...ids])]])

/** `records` with every table and id of `more` added; a table with no id stays named. */
export const withRecords = (records: ErasedRecords, more: ErasedRecords): ErasedRecords =>
  withWholeTables(
    [...more].reduce((acc, [table, ids]) => withIds(acc, table, [...ids]), records),
    [...more.keys()]
  )

/** The ids of `table`'s rows whose `columns` hold `userId`. */
const idsNaming = async (
  { tx, dialect }: TransactionOn,
  table: string,
  columns: readonly string[],
  userId: string
): Promise<readonly string[]> =>
  (await inTurn(columns, (column) => idsWhere({ tx, dialect }, table, column, [userId]))).flat()

/**
 * The rows the config deletes with `removed` — the children linked to them
 * with `onDelete: 'cascade'` — followed down the cascade, each record once.
 */
const withCascades = (input: {
  readonly on: TransactionOn
  readonly tables: readonly ErasureReachTable[]
  readonly removed: ErasedRecords
}): Promise<ErasedRecords> => {
  const { on, tables, removed } = input
  return followCascades({
    start: removed,
    maxDepth: MAX_CASCADE_DEPTH,
    childrenOf: (table, ids) =>
      inTurn(
        [...(tables.find((candidate) => candidate.name === table)?.cascadedBy ?? [])],
        async (child) => {
          const columns = await existingColumns(on, child.table, [child.column])
          const found =
            columns.length === 0 ? [] : await idsWhere(on, child.table, child.column, ids)
          return [child.table, found] as const
        }
      ),
  })
}

/**
 * Every record the erasure of `userId` deletes or empties a field of: her own
 * records, the records naming her, and the records the config deletes with
 * hers. Read before anything is written.
 */
export const collectErasedRecords = async (
  on: TransactionOn,
  userId: string,
  tables: readonly ErasureReachTable[]
): Promise<ErasedRecords> => {
  const sanitized = tables
    .map((table) => ({ ...table, name: sanitizeTableName(table.name) }))
    .filter((table) => table.name.length > 0)
  const named = await inTurn(sanitized, async (table) => {
    const columns = [...new Set(['id', ...table.createdByColumns, ...table.namingColumns])]
    const present = new Set(await existingColumns(on, table.name, columns))
    // No `id`: keyed by several fields. See `account-purge-keyless-tables.ts`.
    if (!present.has('id')) {
      const reading = { naming: [...present], lists: await listColumnsOf(on, table) }
      const whole = await holdsRowNaming(on, table.name, reading, userId)
      return { table: table.name, own: [], naming: [], whole }
    }
    const own = await idsNaming(
      on,
      table.name,
      table.createdByColumns.filter((column) => present.has(column)),
      userId
    )
    const naming = await idsNaming(
      on,
      table.name,
      table.namingColumns.filter((column) => present.has(column)),
      userId
    )
    const listed = await idsListing(on, table.name, await listColumnsOf(on, table), userId)
    return { table: table.name, own, naming: [...naming, ...listed] }
  })
  const own = named.reduce<ErasedRecords>((acc, row) => withIds(acc, row.table, row.own), new Map())
  const cascaded = await withCascades({ on, tables, removed: own })
  const all = named.reduce<ErasedRecords>(
    (acc, row) => withIds(acc, row.table, row.naming),
    [...cascaded].reduce((acc, [table, ids]) => withIds(acc, table, [...ids]), own)
  )
  return withWholeTables(
    all,
    named.flatMap((row) => ('whole' in row && row.whole ? [row.table] : []))
  )
}

/** Every run that read a whole table: nothing says it read around the erased records. */
const EVERY_READER: WholeTableReaders = () => sql`1 = 1`

/** Which of the runs that read a whole table, as the entry `n` of the index says, are reached. */
export type WholeTableReaders = (dialect: Dialect) => SQL

/**
 * The runs whose refs name one of `records`, keyed as the run index names a
 * table; of those that read a whole table, the ones `readers` asks for.
 */
export const runsReading = async (
  { tx, dialect }: TransactionOn,
  records: ErasedRecords,
  readers: WholeTableReaders = EVERY_READER
): Promise<readonly string[]> => {
  const refs = dialect.sql.systemTableRef('automation_run_refs')
  const queries = [...records].flatMap(([table, ids]) =>
    chunksOf([...ids, '*']).map((chunk) => ({ table, chunk }))
  )
  const found = await inTurn(queries, ({ table, chunk }) =>
    executeRawOn(
      dialect.kind,
      tx,
      sql`SELECT DISTINCT n.run_id FROM ${refs} AS n WHERE n.table_name = ${table} AND n.record_id IN (${inList(chunk)})
          AND (n.record_id <> '*' OR ${readers(dialect)})`
    )
  )
  return [...new Set(found.flat().map((row) => String(row['run_id'])))]
}

/**
 * Delete every journal entry (`automation_run_writes`) naming one of
 * `records`, whatever run holds it and whatever its status: an erased record
 * is never brought back by an undo, and the values the journal kept of it go.
 * The journal names a table as the app does, the records by their database
 * name, so each journalled name is matched through the same sanitising.
 */
const forgetJournalNaming = async (
  { tx, dialect }: TransactionOn,
  records: ErasedRecords
): Promise<void> => {
  if (records.size === 0) return
  const writes = dialect.sql.systemTableRef('automation_run_writes')
  const journalled = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT DISTINCT table_name FROM ${writes}`
  )
  const targets = journalled
    .map((row) => String(row['table_name']))
    .flatMap((name) => {
      const ids = records.get(sanitizeTableName(name))
      return ids === undefined ? [] : chunksOf([...ids]).map((chunk) => ({ name, chunk }))
    })
  await inTurn(targets, ({ name, chunk }) =>
    executeRawOn(
      dialect.kind,
      tx,
      sql`DELETE FROM ${writes} WHERE table_name = ${name} AND record_id IN (${inList(chunk)})`
    )
  )
}

/**
 * Scrub every run that read one of `records` (see the module header), and
 * delete every journal entry naming one of them. Returns how many runs were
 * scrubbed.
 */
export const scrubRunsReading = async (
  { tx, dialect }: TransactionOn,
  records: ErasedRecords,
  readers?: WholeTableReaders
): Promise<number> => {
  await forgetJournalNaming({ tx, dialect }, records)
  const indexed = await asRunIndexNames({ tx, dialect }, records)
  return scrubRuns({ tx, dialect }, await runsReading({ tx, dialect }, indexed, readers))
}

/** A table field as the reach reads it: its name and type, and a relationship's link. */
interface ReachField {
  readonly name: string
  readonly type: string
  readonly relatedTable?: unknown
  readonly onDelete?: unknown
  readonly relationType?: unknown
  readonly allowMultiple?: unknown
}

/**
 * The one-person `user` fields of `tableName`: a person named on somebody
 * else's record. A field holding several people is a list, read apart
 * (`account-purge-user-lists.ts`).
 */
export const userFieldNames = (
  tables:
    | ReadonlyArray<{ readonly name: string; readonly fields: ReadonlyArray<ReachField> }>
    | undefined,
  tableName: string
): readonly string[] =>
  (tables?.find((table) => table.name === tableName)?.fields ?? [])
    .filter((field) => field.type === 'user' && !isUserListField(field))
    .map((field) => field.name)

/**
 * The tables whose rows the config deletes with `tableName`'s: every
 * relationship to it declaring `onDelete: 'cascade'` from the linking side.
 */
export const cascadingChildren = (
  tables:
    | ReadonlyArray<{ readonly name: string; readonly fields: ReadonlyArray<ReachField> }>
    | undefined,
  tableName: string
): readonly CascadingChild[] =>
  (tables ?? []).flatMap((table) =>
    table.fields
      .filter(
        (field) =>
          field.type === 'relationship' &&
          field.relatedTable === tableName &&
          field.onDelete === 'cascade' &&
          field.relationType !== 'one-to-many' &&
          field.relationType !== 'many-to-many'
      )
      .map((field) => ({ table: table.name, column: field.name }))
  )
