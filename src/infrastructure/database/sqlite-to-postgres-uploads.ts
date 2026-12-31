/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isStagingName, isStoreMarkName } from '@/domain/kernel/identity/storage-key'
import { SqliteToPostgresCopyError, type Sql } from './sqlite-to-postgres-copy-statements'
import { FILE_CATALOG_SOURCE } from './sqlite-to-postgres-table-map'
import type { Database } from 'bun:sqlite'

/**
 * What a SQLite backup's uploads become when it is restored into PostgreSQL,
 * and the loading of them into the database's file table, inside the copy's
 * transaction, when the restored server keeps its files there (PostgreSQL
 * with no `STORAGE_PROVIDER`, or the database one).
 *
 * ### Which record a file belongs to
 *
 * Local storage keeps an object at `<storage folder>/<key>`, and only there:
 * `resolveStoragePath` (`storage/local-adapter.ts`) refuses any key whose path
 * relative to the folder is not the key itself. The archive's
 * `storage/<path>` entries are that folder, so an entry's path below
 * `storage/` IS its record's `key`. The record's `storage_path` plays no part:
 * no writer sets it.
 *
 * ### Only stored files come back
 *
 * A settled record's file is restored, even when its key is also owed a
 * delete: the record owns the bytes. A claim (an upload still in progress) is
 * not a file: its row is not copied (`COPIED_ROW_FILTERS`, in the table map), and its
 * bytes, when the archive holds them, are left in the backup. So are bytes
 * whose delete the backup still owes (an entry in its ledger, on any store):
 * their ledger entry is copied unchanged, keeping the store it was owed on.
 * Neither is loaded nor written to a folder ({@link planArchivedUploads}).
 *
 * ### A file nothing describes
 *
 * Bytes no record, claim or owed delete of the backup describes (a file
 * uploaded while the backup was taken, after its database was read, or a
 * deleted file whose owed delete could not be recorded) are left in the backup
 * too, on every route: never loaded, never written, nothing owed for them on
 * the new install. They are counted apart from the others and never named,
 * since a key carries its uploader's file name.
 *
 * ### What the record says afterwards
 *
 * Exactly what a database-storage upload writes (`storage/bytea-upload.ts`):
 * `storage_provider = 'bytea'`, `store = 'bytea'`, no `storage_path`, and the
 * bytes in `system.file_storage_bytea` keyed by the record's id. A file
 * written to a folder instead records that folder's store
 * (`restored-uploads.ts`).
 *
 * When the uploads are loaded into the database, a locally stored record
 * without its file stops the copy, naming the file, so no upload is served as
 * missing after a restore that reported success. A leftover from an
 * interrupted write (a staging file) is not an object and is skipped.
 */

const FILE_TABLE = 'system.file_storage_metadata'

/** Whether a catalog row of `provider` is a file a restore copies (a claim is not). */
export const isRestorableFileRow = (provider: string): boolean => !provider.startsWith('claim:')

/** What the backup's own database says of its uploads, read before the copy. */
export interface SourceCatalog {
  /** The settled rows: key → provider. */
  readonly settled: ReadonlyMap<string, string>
  /** The keys a claim (an upload in progress) holds. */
  readonly claimed: ReadonlySet<string>
  /** The keys whose delete is owed, on any store. */
  readonly owed: ReadonlySet<string>
}

/** What becomes of the archive's uploads. */
export interface UploadPlan {
  /** The keys whose files are restored. */
  readonly restored: readonly string[]
  /** The keys left in the backup: a claim's, or bytes owed a delete. */
  readonly leftBehind: readonly string[]
  /** The keys nothing in the backup describes: left in the backup, counted apart. */
  readonly undescribed: readonly string[]
  /** A settled local record whose file the archive does not hold. */
  readonly missing: string | undefined
}

/**
 * Decide, for each archived upload (staging leftovers aside), whether it is
 * restored, left in the backup, or left as described by nothing. Each key
 * lands in exactly one of the three.
 */
export const planArchivedUploads = (
  archivedKeys: readonly string[],
  source: Readonly<SourceCatalog>
): UploadPlan => {
  // Staged bytes and the store's mark are no file: never written, never counted.
  const files = archivedKeys.filter(
    (key) => !isStagingName(key.slice(key.lastIndexOf('/') + 1)) && !isStoreMarkName(key)
  )
  const archived = new Set(files)
  const restored = files.filter((key) => source.settled.has(key))
  const unsettled = files.filter((key) => !source.settled.has(key))
  const leftBehind = unsettled.filter((key) => source.claimed.has(key) || source.owed.has(key))
  const undescribed = unsettled.filter((key) => !source.claimed.has(key) && !source.owed.has(key))
  const missing = [...source.settled].find(
    ([key, provider]) => provider === 'local' && !archived.has(key)
  )?.[0]
  return { restored, leftBehind, undescribed, missing }
}

const tableExists = (sqlite: Database, table: string): boolean =>
  sqlite.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== null

/** Read the backup's settled rows, claims and owed deletes from its SQLite database. */
export const readSourceCatalog = (sqlite: Database): SourceCatalog => {
  const rows = tableExists(sqlite, FILE_CATALOG_SOURCE)
    ? sqlite
        .query<{ readonly key: string; readonly provider: string }, []>(
          `SELECT key, storage_provider AS provider FROM ${FILE_CATALOG_SOURCE}`
        )
        .all()
    : []
  const owed = tableExists(sqlite, 'system_owed_object_deletes')
    ? sqlite.query<{ readonly key: string }, []>('SELECT key FROM system_owed_object_deletes').all()
    : []
  return {
    settled: new Map(
      rows.filter((row) => isRestorableFileRow(row.provider)).map((row) => [row.key, row.provider])
    ),
    claimed: new Set(
      rows.filter((row) => !isRestorableFileRow(row.provider)).map((row) => row.key)
    ),
    owed: new Set(owed.map((row) => row.key)),
  }
}

interface FileRecord {
  readonly id: string
  readonly key: string
}

/**
 * Load the restored uploads (storage key → bytes) beside their file records,
 * as `plan` decided; resolves with how many. A settled local record without
 * its file stops the copy, naming the file; a left-behind or undescribed key
 * is skipped and never named.
 */
export const loadUploadsIntoDatabase = async (
  tx: Sql,
  uploads: ReadonlyMap<string, Uint8Array>,
  plan: UploadPlan
): Promise<number> => {
  if (plan.missing !== undefined) {
    throw new SqliteToPostgresCopyError(
      FILE_TABLE,
      `the file record for ${plan.missing} has no file in the backup's storage/ folder`
    )
  }
  const records = (await tx.unsafe(
    `SELECT id::text AS id, key FROM system.file_storage_metadata`
  )) as readonly FileRecord[]
  const byKey = new Map(records.map((record) => [record.key, record]))
  for (const key of plan.restored) {
    const record = byKey.get(key)
    if (record === undefined) continue
    await tx.unsafe(
      `INSERT INTO system.file_storage_bytea (metadata_id, content, write_count)
       VALUES ($1::text, $2::bytea, 1)`,
      [record.id, uploads.get(key) ?? new Uint8Array()]
    )
    await tx.unsafe(
      `UPDATE system.file_storage_metadata
          SET storage_provider = 'bytea', storage_path = NULL, store = 'bytea'
        WHERE id = $1::text`,
      [record.id]
    )
  }
  return plan.restored.length
}
