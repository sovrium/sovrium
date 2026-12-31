/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { DATABASE_STORE_IDENTITY } from '@/domain/kernel/identity/store-identity'
import {
  MARK_SAMPLE_SIZE,
  decideFolderStore,
  readLocalMark,
  sampleKeysByMark,
  storeMarkPath,
} from '@/infrastructure/storage/store-mark'
import { FILE_CATALOG_SOURCE } from './sqlite-to-postgres-table-map'
import {
  isRestorableFileRow,
  planArchivedUploads,
  readSourceCatalog,
  type SourceCatalog,
  type UploadPlan,
} from './sqlite-to-postgres-uploads'
import type { Sql } from './sqlite-to-postgres-copy-statements'

/**
 * What a restore decides of the backup's uploads on the routes that keep the
 * database's dialect (SQLite → SQLite, PostgreSQL → PostgreSQL), read from the
 * backup's OWN database, and the store each file it writes records afterwards.
 *
 * The left-behind rule is the cross-dialect one ({@link planArchivedUploads}):
 * a settled row's file is restored; a claim's bytes, bytes owed a delete and
 * bytes nothing describes stay in the backup. Claims, holds and the owed
 * ledger travel as backed up: each debt keeps the store it was owed on.
 *
 * Every file a restore writes is RE-KEYED: its row records the store the
 * restore wrote it to (the folder's mark, or the database's own when the
 * bytes are loaded into it), so a delete of it after the restore is owed
 * where its bytes are. The folder's store is decided before anything is
 * written ({@link destinationStore}): the mark it keeps, the store whose files
 * it holds when it lost its mark, or a new store; the restore writes that
 * mark before the files. Files written to a folder for a server that reads an
 * object store record no store, which keeps the rule of rows written before
 * stores were recorded. Rows whose bytes the restore did not write keep
 * theirs. A backup taken before stores were recorded has no column to
 * re-key: the server's migration adds it, empty.
 */

/** The store the files a restore writes record: the database's, the folder's (`folderStore`), or none. */
export const restoredFileStore = (destination: {
  readonly intoDatabase: boolean
  readonly folderStore: string | undefined
}): string | null => {
  if (destination.intoDatabase) return DATABASE_STORE_IDENTITY
  return destination.folderStore ?? null
}

/**
 * The store a restore writes into `folder`, decided before anything is
 * written, against the catalog being restored (`keysByMark`, recent keys of
 * each local store it records): the mark the folder keeps; with none, the
 * store whose files it already holds (its mark lost in a copy), or a new
 * store. Throws when the folder's mark cannot be trusted, or when it holds
 * files of more than one store: nothing is written then.
 */
export const destinationStore = (
  folder: string,
  keysByMark: ReadonlyMap<string, readonly string[]>
): string => {
  const mark = readLocalMark(folder)
  if (mark.kind === 'mark') return mark.identity
  if (mark.kind === 'invalid') {
    throw new Error(`The store mark ${storeMarkPath(folder)} cannot be used: ${mark.problem}`)
  }
  const decision = decideFolderStore(folder, keysByMark)
  if (decision.kind === 'adopt') return decision.identity
  if (decision.kind === 'new') return `local:${crypto.randomUUID()}`
  throw new Error(
    `${folder} has no store mark and holds files of more than one store: ${decision.stores
      .map((store) => `${store.store} (${String(store.present)} file(s))`)
      .join(', ')}`
  )
}

/**
 * The newest keys of each local store a catalog records, through `query` (a
 * SQLite or PostgreSQL read of `table`); none when it has no `store` column.
 */
const newestKeysPerStoreSql = (table: string): string =>
  `SELECT store, key FROM (SELECT store, key, row_number() OVER (PARTITION BY store ORDER BY created_at DESC) AS n FROM ${table} WHERE store LIKE 'local:%') AS sampled WHERE n <= ${String(MARK_SAMPLE_SIZE)}`

/** The newest keys of each local store a SQLite catalog records. */
const sqliteKeysByMark = (sqlite: Database): ReadonlyMap<string, readonly string[]> =>
  hasStoreColumn(sqlite)
    ? sampleKeysByMark(
        sqlite
          .query<{ readonly store: string | null; readonly key: string }, []>(
            newestKeysPerStoreSql(FILE_CATALOG_SOURCE)
          )
          .all()
      )
    : new Map()

/** How many keys one re-key statement binds: well under every dialect's parameter limit. */
const REKEY_CHUNK = 500

const chunksOf = (keys: readonly string[]): readonly (readonly string[])[] =>
  Array.from({ length: Math.ceil(keys.length / REKEY_CHUNK) }, (_, n) =>
    keys.slice(n * REKEY_CHUNK, (n + 1) * REKEY_CHUNK)
  )

const placeholders = (count: number, from: number): string =>
  Array.from({ length: count }, (_, n) => `$${String(n + from)}`).join(', ')

/** Re-key the PostgreSQL rows of `keys` to `store`, through `sql` (a client or a transaction). */
export const rekeyPostgresRows = async (
  sql: Pick<Sql, 'unsafe'>,
  keys: readonly string[],
  store: string | null
): Promise<void> => {
  for (const chunk of chunksOf(keys)) {
    await sql.unsafe(
      `UPDATE system.file_storage_metadata SET store = $1::text WHERE key IN (${placeholders(chunk.length, 2)})`,
      [store, ...chunk]
    )
  }
}

function hasStoreColumn(sqlite: Database): boolean {
  return sqlite
    .query<{ readonly name: string }, []>(`PRAGMA table_info(${FILE_CATALOG_SOURCE})`)
    .all()
    .some((column) => column.name === 'store')
}

/**
 * The store of the folder a SQLite-to-PostgreSQL copy's files are written to,
 * decided before anything is written; none when they go to the database or to no folder.
 */
export const copyFolderStore = (
  sqlite: Database,
  uploads: { readonly intoDatabase: boolean; readonly folder?: string | undefined } | undefined
): string | undefined =>
  uploads === undefined || uploads.intoDatabase || uploads.folder === undefined
    ? undefined
    : destinationStore(uploads.folder, sqliteKeysByMark(sqlite))

/**
 * What one same-dialect restore decided of the archived uploads, and the store
 * of the folder it writes them to (whose mark it writes first), if any.
 */
export type RestoredUploadsPlan = Pick<UploadPlan, 'restored' | 'leftBehind' | 'undescribed'> & {
  readonly folderStore?: string | undefined
}

/**
 * Plan a SQLite backup's archived uploads (`archivedKeys`) against its own
 * database (`database`, the archive's bytes, read in memory before anything
 * is written), and answer the database to write with the restored files
 * re-keyed to the store of `folder` ({@link destinationStore}). The bytes come back unchanged when no row is
 * re-keyed. Throws when the database cannot be read: nothing is written then.
 */
export const settleSqliteBackupUploads = (
  database: Uint8Array,
  archivedKeys: readonly string[],
  folder: string | undefined
): { readonly plan: RestoredUploadsPlan; readonly database: Uint8Array } => {
  const sqlite = Database.deserialize(database)
  try {
    const folderStore =
      folder === undefined ? undefined : destinationStore(folder, sqliteKeysByMark(sqlite))
    const plan = {
      ...planArchivedUploads(archivedKeys, readSourceCatalog(sqlite)),
      folderStore,
    }
    if (plan.restored.length === 0 || !hasStoreColumn(sqlite)) return { plan, database }
    const store = restoredFileStore({ intoDatabase: false, folderStore })
    for (const chunk of chunksOf(plan.restored)) {
      sqlite.run(
        `UPDATE ${FILE_CATALOG_SOURCE} SET store = ? WHERE key IN (${chunk.map(() => '?').join(', ')})`,
        [store, ...chunk]
      )
    }
    return { plan, database: new Uint8Array(sqlite.serialize()) }
  } finally {
    sqlite.close()
  }
}

/** Whether the PostgreSQL relation `name` (`schema.table`) exists. */
const relationExists = async (sql: Bun.SQL, name: string): Promise<boolean> => {
  const rows = (await sql.unsafe('SELECT to_regclass($1) IS NOT NULL AS present', [
    name,
  ])) as readonly { readonly present: boolean }[]
  return rows[0]?.present === true
}

/** The replayed PostgreSQL database's settled rows, claims and owed deletes. */
const readPostgresCatalog = async (sql: Bun.SQL): Promise<SourceCatalog> => {
  const rows = (await relationExists(sql, 'system.file_storage_metadata'))
    ? ((await sql.unsafe(
        'SELECT key, storage_provider AS provider FROM system.file_storage_metadata'
      )) as readonly { readonly key: string; readonly provider: string }[])
    : []
  const owed = (await relationExists(sql, 'system.owed_object_deletes'))
    ? ((await sql.unsafe('SELECT key FROM system.owed_object_deletes')) as readonly {
        readonly key: string
      }[])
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

/** Whether the replayed catalog has the `store` column (a dump taken since stores are recorded). */
const postgresHasStoreColumn = async (sql: Bun.SQL): Promise<boolean> => {
  const rows = (await sql.unsafe(
    `SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'system' AND table_name = 'file_storage_metadata' AND column_name = 'store'`
  )) as readonly unknown[]
  return rows.length > 0
}

/**
 * Plan the archived uploads of a PostgreSQL backup against the database its
 * dump was just replayed into (`sql`), and re-key the restored files to
 * `folder`'s store, in one transaction. Run after the replay commits and
 * before the folder is written; rejects when the database cannot be read or
 * written.
 */
export const settlePostgresRestoredUploads = async (
  sql: Bun.SQL,
  archivedKeys: readonly string[],
  folder: string | undefined
): Promise<RestoredUploadsPlan> => {
  const hasStore = await postgresHasStoreColumn(sql)
  const keysByMark = hasStore
    ? sampleKeysByMark(
        (await sql.unsafe(newestKeysPerStoreSql('system.file_storage_metadata'))) as readonly {
          readonly store: string | null
          readonly key: string
        }[]
      )
    : new Map<string, readonly string[]>()
  const folderStore = folder === undefined ? undefined : destinationStore(folder, keysByMark)
  const plan = {
    ...planArchivedUploads(archivedKeys, await readPostgresCatalog(sql)),
    folderStore,
  }
  if (plan.restored.length > 0 && hasStore) {
    const store = restoredFileStore({ intoDatabase: false, folderStore })
    await sql.begin((tx) => rekeyPostgresRows(tx, plan.restored, store))
  }
  return plan
}
