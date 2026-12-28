/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The files of the tables a destructive migration drops (Step 4), which go
 * with their records.
 *
 * The files are found from the dropped tables' own cells, the way a record's
 * links are read everywhere else (`record-attachment-links.ts`): every key a
 * single-attachment, multiple-attachments or signature cell holds, the field
 * types read from the schema the last migration stored, since the config no
 * longer declares the table. A key a cell of a declared table holds, compared
 * exactly, keeps its file. In the drop's transaction, the catalog rows
 * (`system.file_storage_metadata`) of the other keys are deleted, and the bytes
 * kept outside the database (a local folder, an object store) are owed a
 * delete on the store that holds them (`system.owed_object_deletes`); the bytes
 * kept in the database go with their row. After the commit,
 * {@link removeDroppedTableFiles} deletes the owed bytes through the owed-delete
 * machinery (`storage/owed-deletes.ts`): a key the store refuses stays owed,
 * and the next erasure sweep, or the next boot, retries it.
 */

import { Cause, Effect, Exit } from 'effect'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { logError } from '@/infrastructure/logging/logger'
import { owesBytesOnRemoval, settleOwedDeletes } from '@/infrastructure/storage/owed-deletes'
import { withStoreDelete } from '@/infrastructure/storage/owed-deletes-retry'
import { owedKeysAmong } from '@/infrastructure/storage/owed-ledger'
import { storeErrorLabel } from '@/infrastructure/storage/storage-attempt'
import { configuredStore, owingStoreOf } from '@/infrastructure/storage/store-identity'
import { unownedDatabase } from '../drizzle/layer'
import { getBaseTableName, shouldUseView } from '../lookup/lookup-view-generators'
import { qualifiedSystemTable } from '../sql/dialect-ddl'
import {
  executeSQL,
  getExistingColumns,
  getExistingTableNames,
  type SQLExecutionError,
  type TransactionLike,
} from '../sql/sql-execution'
import { shouldCreateDatabaseColumn } from '../sql/sql-field-predicates'
import { isJsonVerbatim, keysInCell } from '../table-queries/query-helpers/file-reference-helpers'
import { releaseDroppedCommentFiles } from './dropped-comment-files'
import type { Table } from '@/domain/models/app/tables'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/** What a caller of the drop step may consent to, and where the owed keys go. */
export interface DropOptions {
  readonly allowDestructive?: boolean
  /** Called with the keys the drop owed a delete, before the transaction commits. */
  readonly onDroppedFiles?: (keys: readonly string[]) => void
}

/** The field types whose cells may hold a stored file's key. */
const FILE_FIELD_TYPES: ReadonlySet<string> = new Set([
  'single-attachment',
  'multiple-attachments',
  'signature',
])

/** A column that may hold a file's key: its relation and its name. */
interface FileColumn {
  readonly relation: string
  readonly column: string
}

/** How many keys one statement binds: well under every dialect's parameter limit. */
const KEY_CHUNK = 300

/** `items` in chunks of {@link KEY_CHUNK}. */
const chunked = <A>(items: readonly A[]): readonly (readonly A[])[] =>
  Array.from({ length: Math.ceil(items.length / KEY_CHUNK) }, (_, n) =>
    items.slice(n * KEY_CHUNK, (n + 1) * KEY_CHUNK)
  )

/** `$1, …` for `count` bound values, after `offset` earlier ones. */
const placeholders = (count: number, offset = 0): readonly string[] =>
  Array.from({ length: count }, (_, i) => `$${String(offset + i + 1)}`)

/** The columns of `columns` that exist in the database now. */
const presentColumns = (
  tx: TransactionLike,
  columns: readonly FileColumn[]
): Effect.Effect<readonly FileColumn[], SQLExecutionError> =>
  Effect.gen(function* () {
    if (columns.length === 0) return []
    const existing = new Set(yield* getExistingTableNames(tx))
    const relations = [...new Set(columns.map((entry) => entry.relation))].filter((relation) =>
      existing.has(relation)
    )
    const found = yield* Effect.forEach(relations, (relation) =>
      getExistingColumns(tx, relation).pipe(Effect.map((names) => ({ relation, names })))
    )
    // A table or a column this migration creates later holds no key yet.
    return columns.filter((entry) =>
      found.some((one) => one.relation === entry.relation && one.names.has(entry.column))
    )
  })

/** The file columns of the declared `tables`. */
const declaredFileColumns = (tables: readonly Table[]): readonly FileColumn[] =>
  tables.flatMap((table) => {
    const sanitized = sanitizeTableName(table.name)
    const relation = shouldUseView(table) ? getBaseTableName(sanitized) : sanitized
    return table.fields
      .filter(shouldCreateDatabaseColumn)
      .filter((field) => FILE_FIELD_TYPES.has(field.type))
      .map((field) => ({ relation, column: field.name }))
  })

/** A stored table definition's name and the names of its file fields, read defensively. */
const storedFileFields = (
  stored: object
): { readonly name: string; readonly columns: readonly string[] } | undefined => {
  const { name, fields } = stored as { readonly name?: unknown; readonly fields?: unknown }
  if (typeof name !== 'string' || !Array.isArray(fields)) return undefined
  const columns = (fields as readonly unknown[]).flatMap((field) => {
    if (typeof field !== 'object' || field === null) return []
    const { name: column, type } = field as { readonly name?: unknown; readonly type?: unknown }
    return typeof column === 'string' && typeof type === 'string' && FILE_FIELD_TYPES.has(type)
      ? [column]
      : []
  })
  return { name, columns }
}

/**
 * The file columns the `dropped` relations had, from the schema the last
 * migration stored: the config no longer declares them.
 */
export const droppedFileColumns = (
  dropped: readonly string[],
  previousSchema: { readonly tables: readonly object[] } | undefined
): readonly FileColumn[] => {
  const gone = new Set(dropped)
  return (previousSchema?.tables ?? []).flatMap((stored) => {
    const table = storedFileFields(stored)
    if (table === undefined) return []
    const sanitized = sanitizeTableName(table.name)
    const relation = [getBaseTableName(sanitized), sanitized].find((name) => gone.has(name))
    return relation === undefined ? [] : table.columns.map((column) => ({ relation, column }))
  })
}

/** Every key the cells of `columns` hold, each once: one read per column. */
const keysHeldBy = (
  tx: TransactionLike,
  columns: readonly FileColumn[]
): Effect.Effect<readonly string[], SQLExecutionError> =>
  Effect.forEach(columns, ({ relation, column }) =>
    executeSQL(
      tx,
      `SELECT ${quoteSqlIdentifier(column)} AS value FROM ${quoteSqlIdentifier(relation)} WHERE ${quoteSqlIdentifier(column)} IS NOT NULL`
    ).pipe(
      Effect.map((rows) =>
        (rows as readonly { readonly value: unknown }[]).flatMap((row) => keysInCell(row.value))
      )
    )
  ).pipe(Effect.map((perColumn) => [...new Set(perColumn.flat())]))

/**
 * The keys of `keys` a cell of `columns` holds, compared exactly. Each column
 * is narrowed in SQL by a text match on the keys, a chunk at a time, then each
 * candidate cell is parsed: a key that merely contains another one is not held.
 * A key JSON would escape could miss the text match, so it is always held.
 */
const keysStillHeld = (
  tx: TransactionLike,
  keys: readonly string[],
  columns: readonly FileColumn[]
): Effect.Effect<ReadonlySet<string>, SQLExecutionError> =>
  Effect.gen(function* () {
    const unsure = keys.filter((key) => !isJsonVerbatim(key))
    const checkable = columns.length === 0 ? [] : keys.filter(isJsonVerbatim)
    const contains = tx.dialect === 'postgres' ? 'strpos' : 'instr'
    const found = yield* Effect.forEach(
      columns.flatMap((target) => chunked(checkable).map((chunk) => ({ target, chunk }))),
      ({ target: { relation, column }, chunk }) =>
        executeSQL(
          tx,
          `WITH candidate (key) AS (VALUES ${placeholders(chunk.length)
            .map((one) => `(CAST(${one} AS TEXT))`)
            .join(', ')})
           SELECT candidate.key AS key, held.${quoteSqlIdentifier(column)} AS value
             FROM ${quoteSqlIdentifier(relation)} AS held
             JOIN candidate ON ${contains}(CAST(held.${quoteSqlIdentifier(column)} AS TEXT), candidate.key) > 0`,
          chunk
        ).pipe(
          Effect.map((rows) =>
            (rows as readonly { readonly key: string; readonly value: unknown }[])
              .filter((row) => keysInCell(row.value).includes(row.key))
              .map((row) => row.key)
          )
        )
    )
    return new Set([...unsure, ...found.flat()])
  })

/** The database's "now" in the encoding `owed_object_deletes.created_at` stores. */
const ledgerNow = (dialect: DatabaseDialect): string =>
  dialect === 'postgres' ? 'now()' : `CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)`

/** Bytes a drop owes a delete: their store and key, and the customer organisation of the file, if any. */
interface OwedBytes {
  readonly store: string
  readonly key: string
  readonly organizationId: string | null
}

/**
 * Owe a delete of each of `owed`, keeping an entry already owed, its first date
 * and, as every owe does (`owed-ledger.ts`), whose file it was.
 */
const oweDeletes = (
  tx: TransactionLike,
  owed: readonly OwedBytes[]
): Effect.Effect<void, SQLExecutionError> =>
  Effect.forEach(
    chunked(owed),
    (chunk) =>
      executeSQL(
        tx,
        `INSERT INTO ${qualifiedSystemTable(tx.dialect, 'owed_object_deletes')} AS known (store, key, token, organization_id, created_at)
         VALUES ${chunk.map((_, i) => `(${placeholders(4, i * 4).join(', ')}, ${ledgerNow(tx.dialect)})`).join(', ')}
         ON CONFLICT (store, key) DO UPDATE SET token = excluded.token,
           organization_id = coalesce(excluded.organization_id, known.organization_id)`,
        chunk.flatMap((entry) => [
          entry.store,
          entry.key,
          crypto.randomUUID(),
          entry.organizationId,
        ])
      ),
    { discard: true }
  )

/**
 * Step 4, before the drops: find the keys the dropped tables' file cells hold,
 * delete the catalog rows of those no declared table's cell still holds, owe
 * the bytes kept outside the database a delete in the same transaction, and
 * answer the keys owed. Reads nothing when no dropped table had a file field.
 */
export const oweDroppedTablesFiles = (
  tx: TransactionLike,
  tables: readonly Table[],
  obsolete: readonly { readonly table: string; readonly engineManaged: boolean }[],
  previousSchema?: { readonly tables: readonly object[] }
): Effect.Effect<readonly string[], SQLExecutionError> =>
  Effect.gen(function* () {
    const dropped = obsolete.filter((entry) => !entry.engineManaged).map((entry) => entry.table)
    // A comment's files are no cell's: they go with the comment, whatever a declared table holds.
    const commentKeys = yield* releaseDroppedCommentFiles(tx, tables, dropped, previousSchema)
    const columns = yield* presentColumns(tx, droppedFileColumns(dropped, previousSchema))
    const keys = yield* keysHeldBy(tx, columns)
    if (keys.length === 0) return yield* releaseCatalogued(tx, commentKeys)
    const held = yield* keysStillHeld(
      tx,
      keys,
      yield* presentColumns(tx, declaredFileColumns(tables))
    )
    return yield* releaseCatalogued(tx, [...commentKeys, ...keys.filter((key) => !held.has(key))])
  })

/**
 * Delete the catalog rows of `keys`, owe the bytes kept outside the database a
 * delete in the same transaction, and answer the keys owed: the bytes kept in
 * the database go with their row.
 */
const releaseCatalogued = (
  tx: TransactionLike,
  keys: readonly string[]
): Effect.Effect<readonly string[], SQLExecutionError> =>
  Effect.gen(function* () {
    const removed = (yield* Effect.forEach(chunked(keys), (chunk) =>
      executeSQL(
        tx,
        `DELETE FROM ${qualifiedSystemTable(tx.dialect, 'file_storage_metadata')} WHERE key IN (${placeholders(chunk.length).join(', ')})
           RETURNING key, storage_provider AS provider, store, organization_id`,
        chunk
      )
    )).flat() as readonly {
      readonly key: string
      readonly provider: string
      readonly store: string | null
      readonly organization_id: string | null
    }[]
    const configured = configuredStore()
    const owed = removed
      .filter((row) => owesBytesOnRemoval(row.provider))
      .map((row) => ({
        key: row.key,
        store: owingStoreOf(row.provider, configured, row.store),
        organizationId: row.organization_id,
      }))
    yield* oweDeletes(tx, owed)
    return owed.map((entry) => entry.key)
  })

/**
 * After the drop committed: delete the bytes the drop owed (`keys`) on the
 * configured store, and answer the keys still owed — refused by the store,
 * owed on another store, or not attempted because the store could not be
 * reached. Each stays owed, and the next erasure sweep or boot retries it.
 * Never fails: the drop is done whatever the store answers.
 */
export const removeDroppedTableFiles = async (
  keys: readonly string[]
): Promise<readonly string[]> => {
  if (keys.length === 0) return []
  const database = unownedDatabase()
  // An Exit, not a Result: a store that cannot even be built must not fail
  // the committed drop either; its keys stay owed and are answered below.
  const settled = await Effect.runPromiseExit(
    withStoreDelete(database, undefined, (deleteBytes, store) =>
      settleOwedDeletes(database.client, store, keys, deleteBytes)
    )
  )
  if (Exit.isFailure(settled)) {
    logError(
      `[migrate] the files of the dropped tables could not be removed (${storeErrorLabel(Cause.squash(settled.cause))}); they stay owed for a later retry`
    )
  }
  // A ledger that cannot be read answers every key as still owed, said once with its code.
  return owedKeysAmong(database.client, keys).catch((cause: unknown) => {
    logError(
      `[migrate] the files still owed after the drop could not be read (${storeErrorLabel(cause)}); each is reported as owed`
    )
    return keys
  })
}
