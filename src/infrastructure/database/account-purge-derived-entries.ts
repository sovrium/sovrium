/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The derived copies of the records an erasure removes, removed with them.
 *
 * Two stores have kept text drawn from a record apart from the record itself:
 * the AI index (`ai_embeddings`, one row per chunk of a record an agent knows,
 * keyed `table-agent:<agent>:<table>:<id>`), and the operator search
 * (`_admin_search_index`), whose older versions stored one `record` row per
 * record keyed `<table>:<id>`. The search no longer writes record rows (records
 * are answered from their tables), but a row an older version stored stays until
 * the next lazy rebuild prunes it. Neither store is pruned when a record goes:
 * the AI index is told of a delete only by PostgreSQL's change notices, which
 * SQLite does not have. A record's AI-field statuses (`ai_compute_status`, whose
 * `proposal` holds a value drawn from the record) and its translation memory
 * (`record_translations`) are removed by the engine's delete paths, which an
 * erasure's own statements do not pass through. So the erasure removes, in its
 * own transaction, the entries of every record it removed: her records, and those
 * the config deletes with them. A record that stays (one that only named her)
 * keeps its entries: its text is still there to be found.
 */

import { sql } from 'drizzle-orm'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { chunksOf, inList, inTurn } from './sql/statement-slices'
import type { ErasedRecords } from './account-purge-runs'
import type { TransactionOn } from './drizzle/layer'

/**
 * The key both stores name a record by: its table and its id (`<table>:<id>`).
 * Record ids repeat across tables, and a sanitized table name holds no `:`.
 */
const recordKey = (tableName: string, id: string): string => `${tableName}:${id}`

/** One app table as its derived entries name it, and the record ids it lost. */
interface RemovedRecords {
  readonly name: string
  readonly ids: readonly string[]
}

/** The ids among `ids` that `table` no longer holds. */
const goneFrom = async (
  { tx, dialect }: TransactionOn,
  table: string,
  ids: readonly string[]
): Promise<readonly string[]> => {
  const still = await inTurn(chunksOf(ids), (chunk) =>
    executeRawOn(
      dialect.kind,
      tx,
      sql`SELECT CAST(id AS TEXT) AS id FROM ${sql.identifier(table)} WHERE CAST(id AS TEXT) IN (${inList(chunk)})`
    )
  )
  const kept = new Set(still.flat().map((row) => String(row['id'])))
  return ids.filter((id) => !kept.has(id))
}

/**
 * The records of `reached` the erasure removed, under the name each app table
 * is indexed by. `reached` is keyed by database name; an app table is matched
 * to it by the same sanitising, so both index keys are written as indexed.
 */
const removedRecordsOf = async (
  on: TransactionOn,
  reached: ErasedRecords,
  appTableNames: readonly string[]
): Promise<readonly RemovedRecords[]> => {
  const named = appTableNames.flatMap((name) => {
    const ids = reached.get(sanitizeTableName(name))
    return ids === undefined || ids.size === 0
      ? []
      : [{ name, table: sanitizeTableName(name), ids: [...ids] }]
  })
  return inTurn(named, async ({ name, table, ids }) => ({
    name,
    ids: await goneFrom(on, table, ids),
  }))
}

/**
 * Delete the AI-field statuses and the translation memory of `removed`. Both
 * are keyed by the table's configured name and the record id as text; the
 * statuses also by the app.
 */
const forgetRecordStateOf = async (
  { tx, dialect }: TransactionOn,
  removed: readonly RemovedRecords[],
  appId: string
): Promise<void> => {
  const batches = removed.flatMap(({ name, ids }) =>
    chunksOf(ids).map((chunk) => ({ name, chunk }))
  )
  await inTurn(batches, async ({ name, chunk }) => {
    await executeRawOn(
      dialect.kind,
      tx,
      sql`DELETE FROM ${dialect.sql.systemTableRef('ai_compute_status')}
          WHERE app_id = ${appId} AND table_name = ${name} AND record_id IN (${inList(chunk)})`
    )
    await executeRawOn(
      dialect.kind,
      tx,
      sql`DELETE FROM ${dialect.sql.systemTableRef('record_translations')}
          WHERE table_name = ${name} AND record_id IN (${inList(chunk)})`
    )
  })
}

/**
 * Delete the operator-search, AI-index, AI-field status and translation-memory
 * entries of every record of `reached` the erasure removed. Every statement is
 * plain SQL that runs unchanged on both engines.
 */
export const forgetDerivedEntriesOf = async (
  { tx, dialect }: TransactionOn,
  reached: ErasedRecords,
  appTables: readonly { readonly name: string }[],
  appId: string
): Promise<void> => {
  const names = appTables.map((table) => table.name)
  const removed = await removedRecordsOf({ tx, dialect }, reached, names)
  await forgetRecordStateOf({ tx, dialect }, removed, appId)
  const keys = removed.flatMap(({ name, ids }) => ids.map((id) => recordKey(name, id)))
  await inTurn(chunksOf(keys), async (chunk) => {
    await executeRawOn(
      dialect.kind,
      tx,
      sql`DELETE FROM ${dialect.sql.systemTableRef('_admin_search_index')} WHERE type = 'record' AND entity_id IN (${inList(chunk)})`
    )
    // `table-agent:<agent>:` stripped from the source id leaves `<table>:<id>`.
    await executeRawOn(
      dialect.kind,
      tx,
      sql`DELETE FROM ${dialect.sql.systemTableRef('ai_embeddings')}
          WHERE source_type = 'table' AND agent_name IS NOT NULL
            AND substr(source_id, length(agent_name) + 14) IN (${inList(chunk)})`
    )
  })
}
