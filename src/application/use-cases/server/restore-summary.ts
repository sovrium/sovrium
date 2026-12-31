/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What `sovrium restore` is asked, and the report of a restore that completed:
 * which entries it counted as restored, left in the backup, or described by
 * nothing, and the warnings the operator must act on.
 */

import { join } from 'node:path'
import { isStoreMarkName } from '@/domain/kernel/identity/storage-key'
import {
  KEY_ENTRY,
  KEY_ENVIRONMENT_VARIABLE,
  PROJECT_PREFIX,
  SQLITE_ENTRY,
  STORAGE_PREFIX,
  type BackupManifest,
} from './backup-manifest'
import type { LeftOutPath, ServerPlaces } from '@/domain/kernel/identity/left-out-path'

/** Everything `sovrium restore` was asked, resolved to absolute paths. */
export interface RestoreRequest {
  readonly archivePath: string
  /** Where the config tree goes: the current directory. */
  readonly projectDirectory: string
  /** `--data-dir`, else `SOVRIUM_DATA_DIR`, else `./.sovrium`. */
  readonly dataDirectory: string
  /** `SOVRIUM_LOCK_DIR`, else the data directory — the lock `sovrium stop` reads. */
  readonly lockDirectory: string
  /** The absolute places the settings give a server's files, from the environment and the folder's own files. */
  readonly serverFiles: ServerPlaces
  /** Where local uploads go: `STORAGE_LOCAL_DIRECTORY`, else `<data dir>/storage`. */
  readonly storageDirectory: string
  /**
   * Where the restored server will look for uploads, resolved from the
   * environment the way the server resolves it at boot: in the PostgreSQL
   * database, in a local folder, or in an S3 bucket.
   */
  readonly storageDestination: 'database' | 'local' | 's3'
  readonly force: boolean
  readonly engineVersion: string
  /** `DATABASE_URL` when it names a PostgreSQL database. */
  readonly postgresUrl: string | undefined
  /** `SOVRIUM_ENCRYPTION_KEY` when set and non-empty. */
  readonly environmentKey: string | undefined
}

/** What was restored, for the report. */
export interface RestoreSummary {
  readonly manifest: BackupManifest
  /** `SQLite (<path>)` or `PostgreSQL`. */
  readonly database: string
  /** The written key file, or `undefined` when the backup carries no key. */
  readonly keyPath: string | undefined
  /** The config files written, what was left out not among them. */
  readonly configFiles: number
  /** The project files the archive holds that no restore writes, by project path. */
  readonly leftOut: readonly LeftOutPath[]
  /** The uploads restored. */
  readonly storageFiles: number
  /** The uploads left in the backup: still being uploaded, or still owed a delete. */
  readonly storageFilesLeft: number
  /** The uploads left in the backup because nothing in it describes them. */
  readonly storageFilesUndescribed: number
  /** `PostgreSQL database`, or the folder the uploads were written to. */
  readonly storageLocation: string
  readonly verified: number
  /** Things the operator must act on, one sentence each. */
  readonly warnings: readonly string[]
}

/** The operator's two key hazards: no key in the archive, or an environment key that overrides it. */
const keyWarnings = (
  request: RestoreRequest,
  manifest: BackupManifest,
  archivedKey: Uint8Array | undefined
): readonly string[] => {
  if (manifest.encryptionKey.source === 'environment') {
    return [
      `The backup holds no encryption key: set ${KEY_ENVIRONMENT_VARIABLE} to the value it was taken with before 'sovrium start'.`,
    ]
  }
  const fileKey = archivedKey === undefined ? '' : new TextDecoder().decode(archivedKey).trim()
  return request.environmentKey !== undefined && request.environmentKey !== fileKey
    ? [
        `${KEY_ENVIRONMENT_VARIABLE} is set and differs from the restored key, so the stored credentials will not decrypt while it is set.`,
      ]
    : []
}

/** Which way the restore went: across dialects, with the uploads in the database, replacing. */
export interface RestoreRoute {
  readonly crossDialect: boolean
  readonly uploadsInDatabase: boolean
  readonly replacePostgres: boolean
  /** The archived uploads (storage keys) left in the backup: never written anywhere. */
  readonly leftBehind: ReadonlySet<string>
  /** The archived uploads nothing in the backup describes: never written anywhere either. */
  readonly undescribed: ReadonlySet<string>
}

/** The warning for uploads an S3-configured server will not find in the local folder. */
const storageWarnings = (request: RestoreRequest, storageFiles: number): readonly string[] =>
  request.storageDestination === 's3' && storageFiles > 0
    ? [
        `The uploads were written to ${request.storageDirectory}, not to the S3 bucket STORAGE_PROVIDER=s3 names: upload them there before 'sovrium start'.`,
      ]
    : []

/** The report of a restore that completed; `manifest` lists what it wrote or kept in the backup. */
export const summarise = (
  request: RestoreRequest,
  manifest: BackupManifest,
  entries: ReadonlyMap<string, Uint8Array>,
  route: RestoreRoute & Pick<RestoreSummary, 'verified' | 'leftOut'>
): RestoreSummary => {
  const archivedKey = entries.get(KEY_ENTRY)
  // The store mark names the store the uploads were kept in; it is no upload.
  const count = (prefix: string): number =>
    manifest.files.filter((file) => file.path.startsWith(prefix) && !isStoreMarkEntry(file.path))
      .length
  const storageFilesLeft = manifest.files.filter((file) =>
    isLeftBehind(file.path, route.leftBehind)
  ).length
  const storageFilesUndescribed = manifest.files.filter((file) =>
    isLeftBehind(file.path, route.undescribed)
  ).length
  const storageFiles = count(STORAGE_PREFIX) - storageFilesLeft - storageFilesUndescribed
  const sqliteDatabase =
    manifest.database.path === SQLITE_ENTRY
      ? `SQLite (${join(request.dataDirectory, 'database.db')})`
      : 'PostgreSQL'
  return {
    manifest,
    database: route.crossDialect ? 'SQLite backup → PostgreSQL' : sqliteDatabase,
    keyPath: archivedKey === undefined ? undefined : join(request.dataDirectory, KEY_ENTRY),
    configFiles: count(PROJECT_PREFIX),
    leftOut: route.leftOut,
    storageFiles,
    storageFilesLeft,
    storageFilesUndescribed,
    storageLocation: route.uploadsInDatabase ? 'PostgreSQL database' : request.storageDirectory,
    verified: route.verified,
    warnings: [
      ...keyWarnings(request, manifest, archivedKey),
      ...storageWarnings(request, storageFiles),
    ],
  }
}

/** Whether an archive entry is the store mark a local uploads folder keeps (`storage/.sovrium-store`). */
export const isStoreMarkEntry = (path: string): boolean =>
  path.startsWith(STORAGE_PREFIX) && isStoreMarkName(path.slice(STORAGE_PREFIX.length))

/** Whether an archive entry is an upload the restore leaves in the backup. */
export const isLeftBehind = (path: string, leftBehind: ReadonlySet<string>): boolean =>
  path.startsWith(STORAGE_PREFIX) && leftBehind.has(path.slice(STORAGE_PREFIX.length))
