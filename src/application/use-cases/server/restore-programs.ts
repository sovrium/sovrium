/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Effect, Ref } from 'effect'
import {
  BackupWorkspace,
  type BackupIoError,
  type RestoredUploads,
  type RestoredUploadsInput,
} from '@/application/ports/services/backup-workspace'
import { RestoreProgress } from '@/application/ports/services/restore-progress'
import {
  KEY_ENTRY,
  POSTGRES_ENTRY,
  SQLITE_ENTRY,
  STORAGE_PREFIX,
  type BackupManifest,
} from './backup-manifest'
import {
  checkTarget,
  leaveOutProjectFiles,
  readManifest,
  targetOf,
  verifyChecksums,
} from './restore-checks'
import {
  emptyAgainOnInterrupt,
  emptyAgainThenStop,
  restoreSqliteIntoPostgres,
  type PostgresTarget,
} from './restore-cross-dialect'
import { checkDatabaseTarget } from './restore-database-target'
import { replayPostgresDump } from './restore-postgres-replay'
import {
  causeLines,
  restoreRefusal,
  restoreStopped,
  type RestoreRefusal,
  type RestoreStopped,
} from './restore-refusal'
import { sharedFileNotes } from './restore-shared-files'
import {
  isLeftBehind,
  isStoreMarkEntry,
  summarise,
  type RestoreRequest,
  type RestoreRoute,
  type RestoreSummary,
} from './restore-summary'

// Local on purpose: an exported Effect-returning helper must open a span (Effect Span Census).
const refuse = (reason: string, guidance: string, detail?: readonly string[]) =>
  Effect.fail(restoreRefusal(reason, guidance, detail))

/** The archive's uploads by storage key: each `storage/<key>` entry's bytes. */
const uploadsOf = (
  manifest: BackupManifest,
  entries: ReadonlyMap<string, Uint8Array>
): ReadonlyMap<string, Uint8Array> =>
  new Map(
    manifest.files
      .filter((file) => file.path.startsWith(STORAGE_PREFIX) && !isStoreMarkEntry(file.path))
      .map((file) => [
        file.path.slice(STORAGE_PREFIX.length),
        entries.get(file.path) ?? new Uint8Array(),
      ])
  )

/** Whether an entry is not written to disk: the copy put it in PostgreSQL, or it stays in the backup. */
const isWrittenElsewhere = (
  path: string,
  route: Pick<RestoreRoute, 'crossDialect' | 'uploadsInDatabase' | 'leftBehind' | 'undescribed'>
): boolean =>
  // The rows of a SQLite backup restored into PostgreSQL already live there...
  (route.crossDialect && path === SQLITE_ENTRY) ||
  // ...and so do the uploads, when the server will read them from the database.
  (route.uploadsInDatabase && path.startsWith(STORAGE_PREFIX)) ||
  // The store mark is the restore's to write, never the archive's copy of it.
  isStoreMarkEntry(path) ||
  // An upload in progress, bytes owed a delete, or bytes nothing describes, stay in the backup.
  isLeftBehind(path, route.leftBehind) ||
  isLeftBehind(path, route.undescribed)

/** What to do after a restore that stopped, never as a flag the operator forgot when it was given. */
const againWithForce = ({ force }: Readonly<RestoreRequest>): string =>
  force
    ? 'Fix the cause above, then run the same command again, --force included.'
    : "Fix the cause above, then run 'sovrium restore' again with --force."

/** How the uploads folder is written: the store it is marked with, and whether it is emptied first. */
interface FolderWrite {
  readonly folderStore?: string | undefined
  /** `--force`, unless the folder holds the project or the data directory (`checkTarget`). */
  readonly emptiesUploads: boolean
}

/**
 * Write every listed entry but the PostgreSQL dump, which is replayed first
 * ({@link replayPostgresDump}). Only reached once every check above has passed.
 */
const writeEntries = (
  request: RestoreRequest,
  manifest: BackupManifest,
  entries: ReadonlyMap<string, Uint8Array>,
  {
    crossDialect,
    uploadsInDatabase,
    leftBehind,
    undescribed,
    folderStore,
    emptiesUploads,
  }: Omit<RestoreRoute, 'replacePostgres'> & FolderWrite
) =>
  Effect.gen(function* () {
    const workspace = yield* BackupWorkspace
    const { mayHoldPart } = yield* RestoreProgress
    yield* Ref.set(mayHoldPart, true)
    const hasStorage = manifest.files.some((file) => file.path.startsWith(STORAGE_PREFIX))
    if (emptiesUploads && hasStorage && !uploadsInDatabase) {
      yield* workspace.removePath(request.storageDirectory)
    }
    const route = { crossDialect, uploadsInDatabase, leftBehind, undescribed }
    const writesUploads = manifest.files.some(
      ({ path }) => path.startsWith(STORAGE_PREFIX) && !isWrittenElsewhere(path, route)
    )
    // The folder names its store before any file is written into it, and only then.
    if (folderStore !== undefined && writesUploads) {
      yield* workspace.writeStoreMark(request.storageDirectory, folderStore)
    }
    // A stale write-ahead log beside a replaced database file would be replayed
    // INTO it at the next open — the one way a forced restore could corrupt.
    const databasePath = join(request.dataDirectory, 'database.db')
    yield* workspace.removePath(`${databasePath}-wal`)
    yield* workspace.removePath(`${databasePath}-shm`)
    yield* Effect.forEach(manifest.files, (file) => {
      const bytes = entries.get(file.path) ?? new Uint8Array()
      if (file.path === POSTGRES_ENTRY) return Effect.void
      if (isWrittenElsewhere(file.path, route)) return Effect.void
      const target = targetOf(file.path, request)
      if (target === undefined) return Effect.void
      return workspace.writeFile(target, bytes, file.path === KEY_ENTRY ? 0o600 : undefined)
    })
  })

/**
 * The files of a cross-dialect restore, written once the rows committed. A
 * failed write — or an interruption — empties the database again, so the
 * advised retry with `--force` is not refused for a database that is no
 * longer empty.
 */
const writeAfterCommit = (
  request: RestoreRequest,
  manifest: BackupManifest,
  entries: ReadonlyMap<string, Uint8Array>,
  {
    target,
    ...kept
  }: Pick<RestoreRoute, 'uploadsInDatabase' | 'leftBehind' | 'undescribed'> &
    FolderWrite & { readonly target: PostgresTarget }
) =>
  writeEntries(request, manifest, entries, {
    crossDialect: true,
    ...kept,
  }).pipe(
    Effect.catchTag('BackupIoError', (failure) =>
      emptyAgainThenStop(
        target,
        `Sovrium could not ${failure.action}, and the restore stopped there`,
        `A part of the files may be in the data directory and the project. ${againWithForce(request)}`,
        causeLines(failure.cause)
      )
    ),
    Effect.onInterrupt(() => emptyAgainOnInterrupt(target))
  )

/** The files of a same-dialect restore, written once its database is known. */
const writeSameDialect = (
  request: RestoreRequest,
  manifest: BackupManifest,
  ...write: readonly [
    entries: ReadonlyMap<string, Uint8Array>,
    route: Omit<RestoreRoute, 'replacePostgres'> & FolderWrite,
  ]
) =>
  writeEntries(request, manifest, ...write).pipe(
    Effect.catchTag('BackupIoError', (failure) =>
      Effect.fail(
        restoreStopped(
          `Sovrium could not ${failure.action}, and the restore stopped there`,
          `${
            manifest.database.path === POSTGRES_ENTRY
              ? 'The PostgreSQL database was restored, and a part of the files may be in the data directory and the project.'
              : 'A part of the backup may be in the data directory and the project.'
          } ${againWithForce(request)}`,
          causeLines(failure.cause)
        )
      )
    )
  )

/** The summary, with what the restore says about the shared files it left as they are. */
const withSharedNotes = (summary: RestoreSummary, notes: readonly string[]): RestoreSummary => ({
  ...summary,
  warnings: [...summary.warnings, ...notes],
})

/** No archived upload to decide: nothing restored, nothing left behind. */
const NO_UPLOADS: RestoredUploads = { restored: [], leftBehind: [], undescribed: [] }

/**
 * The database of a same-dialect restore, before the folder is written, and
 * what it decides of the archived uploads, read from the backup's own
 * database: a SQLite backup's archived file, in memory and before anything is
 * written (the entries come back with it re-keyed); a PostgreSQL backup's
 * database once its dump is replayed. A read that fails stops the restore,
 * saying what was and was not written.
 */
const restoreSameDialect = (
  request: RestoreRequest,
  manifest: BackupManifest,
  entries: ReadonlyMap<string, Uint8Array>,
  uploads: RestoredUploadsInput & { readonly replacePostgres: boolean }
) =>
  Effect.gen(function* () {
    const workspace = yield* BackupWorkspace
    const dump = entries.get(POSTGRES_ENTRY)
    if (dump !== undefined) {
      yield* replayPostgresDump(request.postgresUrl ?? '', dump, uploads.replacePostgres)
      if (uploads.archivedKeys.length === 0) return { entries, ...NO_UPLOADS }
      const plan = yield* workspace
        .settlePostgresRestoredUploads(request.postgresUrl ?? '', uploads)
        .pipe(
          Effect.catchTag('BackupIoError', (failure) =>
            Effect.fail(
              restoreStopped(
                `Sovrium could not ${failure.action}, so the restore stopped after the database`,
                `The PostgreSQL database was restored. The encryption key, the uploads and the project were not written. ${againWithForce(request)}`,
                causeLines(failure.cause)
              )
            )
          )
        )
      return { entries, ...plan }
    }
    const database = entries.get(SQLITE_ENTRY)
    if (database === undefined || uploads.archivedKeys.length === 0) {
      return { entries, ...NO_UPLOADS }
    }
    const settled = yield* workspace
      .settleSqliteBackupUploads(database, uploads)
      .pipe(
        Effect.catchTag('BackupIoError', (failure) =>
          refuse(
            `Sovrium could not ${failure.action}`,
            'Restore from another copy of the backup.',
            causeLines(failure.cause)
          )
        )
      )
    const { database: rekeyed, ...plan } = settled
    return { entries: new Map([...entries, [SQLITE_ENTRY, rekeyed]]), ...plan }
  })

/**
 * The restore itself. The refusals run in the documented order — not a backup, newer engine, live
 * server, occupied target, damaged entry — and the database target check after
 * them; every one of them precedes the first write.
 */
const restoreWritten = (request: RestoreRequest) =>
  Effect.gen(function* () {
    const { entries, manifest: listed } = yield* readManifest(request)
    const { written: manifest, leftOut } = yield* leaveOutProjectFiles(request, listed, entries)
    const emptiesUploads = yield* checkTarget(request, manifest)
    // Every listed entry is verified, the ones left out included.
    const verified = yield* verifyChecksums(entries, listed)
    const { crossDialect: target, replacePostgres } = yield* checkDatabaseTarget(request, manifest)
    const crossDialect = target !== undefined
    const uploadsInDatabase = crossDialect && request.storageDestination === 'database'
    const route = { crossDialect, uploadsInDatabase, replacePostgres }
    const folder = request.storageDestination === 'local' ? request.storageDirectory : undefined
    if (target === undefined) {
      const settled = yield* restoreSameDialect(request, manifest, entries, {
        archivedKeys: [...uploadsOf(manifest, entries).keys()],
        folder,
        replacePostgres,
      })
      // The uploads left in the backup are decided by the backup's own database:
      // the same rule as across dialects.
      const sameDialect = {
        ...route,
        leftBehind: new Set(settled.leftBehind),
        undescribed: new Set(settled.undescribed),
      }
      yield* writeSameDialect(request, manifest, settled.entries, {
        ...sameDialect,
        folderStore: settled.folderStore,
        emptiesUploads,
      })
      return summarise(request, manifest, entries, { ...sameDialect, verified, leftOut })
    }
    // The uploads left in the backup are decided once, by the copy, for the
    // database load and the folder write alike.
    const copied = yield* restoreSqliteIntoPostgres(target, manifest, entries, {
      files: uploadsOf(manifest, entries),
      intoDatabase: uploadsInDatabase,
      folder,
    })
    const kept = {
      leftBehind: new Set(copied.leftBehind),
      undescribed: new Set(copied.undescribed),
    }
    yield* writeAfterCommit(request, manifest, entries, {
      target,
      uploadsInDatabase,
      folderStore: copied.folderStore,
      emptiesUploads,
      ...kept,
    })
    return summarise(request, manifest, entries, { ...route, ...kept, verified, leftOut })
  })

/**
 * `sovrium restore`: put a backup back, or refuse with nothing written. A
 * `BackupIoError` is a file that could not be read before the first write; what
 * stops later is a `RestoreStopped`, which says what is where. Once the app's
 * files are written, it names the shared files it left as they are.
 */
export const restoreBackup = (
  request: RestoreRequest
): Effect.Effect<
  RestoreSummary,
  RestoreRefusal | RestoreStopped | BackupIoError,
  BackupWorkspace | RestoreProgress
> =>
  restoreWritten(request).pipe(
    Effect.flatMap((summary) =>
      Effect.map(sharedFileNotes(request.projectDirectory, summary.manifest), (notes) =>
        withSharedNotes(summary, notes)
      )
    ),
    Effect.withSpan('server.restore-backup')
  )
