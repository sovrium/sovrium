/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Effect } from 'effect'
import {
  BackupIoError,
  BackupWorkspace,
  type RestoredUploads,
  type RestoredUploadsInput,
} from '@/application/ports/services/backup-workspace'
import { compareVersions } from '@/domain/kernel/markdown/release-notes-selection'
import {
  KEY_ENTRY,
  MANIFEST_ENTRY,
  POSTGRES_ENTRY,
  PROJECT_PREFIX,
  SQLITE_ENTRY,
  STORAGE_PREFIX,
  parseBackupManifest,
  type BackupManifest,
} from './backup-manifest'
import {
  emptyAgainOnInterrupt,
  emptyAgainThenRefuse,
  restoreSqliteIntoPostgres,
  type PostgresTarget,
} from './restore-cross-dialect'
import { checkDatabaseTarget } from './restore-database-target'
import { restoreRefusal, type RestoreRefusal } from './restore-refusal'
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

/** Where one manifest entry lands on disk; `undefined` for the PostgreSQL dump. */
const targetOf = (path: string, request: RestoreRequest): string | undefined => {
  if (path === SQLITE_ENTRY) return join(request.dataDirectory, 'database.db')
  if (path === KEY_ENTRY) return join(request.dataDirectory, KEY_ENTRY)
  if (path.startsWith(PROJECT_PREFIX)) {
    return join(request.projectDirectory, path.slice(PROJECT_PREFIX.length))
  }
  if (path.startsWith(STORAGE_PREFIX)) {
    return join(request.storageDirectory, path.slice(STORAGE_PREFIX.length))
  }
  return undefined
}

/** Steps 1 and 2: a readable manifest, taken by this engine or an older one. */
const readManifest = (request: RestoreRequest) =>
  Effect.gen(function* () {
    const workspace = yield* BackupWorkspace
    const entries = yield* workspace.readArchive(request.archivePath)
    const manifest = parseBackupManifest(entries?.get(MANIFEST_ENTRY))
    if (entries === undefined || manifest === undefined) {
      return yield* refuse(
        `The file ${request.archivePath} is not a Sovrium backup`,
        "Pass a file written by 'sovrium backup'."
      )
    }
    if (compareVersions(manifest.engineVersion, request.engineVersion) > 0) {
      return yield* refuse(
        `The backup was taken by Sovrium v${manifest.engineVersion} and this is Sovrium v${request.engineVersion}`,
        `Restore it with sovrium v${manifest.engineVersion} or later ('sovrium update').`
      )
    }
    return { entries, manifest }
  })

/** Steps 3 and 4: no live server on the target, and nothing to overwrite unless forced. */
const checkTarget = (request: RestoreRequest, manifest: BackupManifest) =>
  Effect.gen(function* () {
    const workspace = yield* BackupWorkspace
    if (yield* workspace.isServerRunning(request.lockDirectory)) {
      return yield* refuse(
        `A server is running on ${request.dataDirectory}`,
        "Stop it with 'sovrium stop', then run 'sovrium restore' again."
      )
    }
    if (request.force) return undefined
    if (yield* workspace.isDirectoryOccupied(request.dataDirectory)) {
      return yield* refuse(
        `The data directory ${request.dataDirectory} is not empty`,
        'Pass --force to replace what it holds, or restore into an empty directory with --data-dir.'
      )
    }
    const configTargets = manifest.files
      .filter((file) => file.path.startsWith(PROJECT_PREFIX))
      .flatMap((file) => targetOf(file.path, request) ?? [])
    const existing = yield* Effect.filter(configTargets, (target) => workspace.pathExists(target))
    if (existing[0] !== undefined) {
      return yield* refuse(
        `The config file ${existing[0]} already exists`,
        "Pass --force to replace it, or run 'sovrium restore' from an empty directory."
      )
    }
    return undefined
  })

/** Step 5: every listed entry present, at its recorded size and sha256. */
const verifyChecksums = (entries: ReadonlyMap<string, Uint8Array>, manifest: BackupManifest) =>
  Effect.gen(function* () {
    const workspace = yield* BackupWorkspace
    const verdicts = yield* Effect.forEach(manifest.files, (file) => {
      const bytes = entries.get(file.path)
      if (bytes === undefined) return Effect.succeed({ path: file.path, ok: false })
      return Effect.map(workspace.sha256(bytes), (sha256) => ({
        path: file.path,
        ok: sha256 === file.sha256 && bytes.byteLength === file.size,
      }))
    })
    const damaged = verdicts.find((verdict) => !verdict.ok)
    if (damaged !== undefined) {
      return yield* refuse(
        `The entry ${damaged.path} does not match its checksum in the manifest, so the archive is damaged`,
        'Restore from another copy of the backup.'
      )
    }
    return verdicts.length
  })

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

/** Replay the PostgreSQL dump, in one transaction: a failure leaves the database as it was. */
const replayPostgres = (request: RestoreRequest, dump: Uint8Array, replace: boolean) =>
  Effect.gen(function* () {
    const workspace = yield* BackupWorkspace
    return yield* workspace.restorePostgres(request.postgresUrl ?? '', dump, replace).pipe(
      Effect.mapError(
        (failure) =>
          new BackupIoError({
            action: failure.action,
            cause: failure.cause,
            aftermath:
              'The PostgreSQL database was left as it was: the replay runs in one transaction.',
          })
      )
    )
  })

/**
 * Write every listed entry but the PostgreSQL dump, which is replayed first
 * ({@link replayPostgres}). Only reached once every check above has passed.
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
  }: Omit<RestoreRoute, 'replacePostgres'> & { readonly folderStore?: string | undefined }
) =>
  Effect.gen(function* () {
    const workspace = yield* BackupWorkspace
    const hasStorage = manifest.files.some((file) => file.path.startsWith(STORAGE_PREFIX))
    if (request.force && hasStorage && !uploadsInDatabase) {
      yield* workspace.removePath(request.storageDirectory)
    }
    // The folder names its store before any file is written into it.
    if (folderStore !== undefined && !uploadsInDatabase) {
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
      const route = { crossDialect, uploadsInDatabase, leftBehind, undescribed }
      if (isWrittenElsewhere(file.path, route)) {
        return Effect.void
      }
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
  }: Pick<RestoreRoute, 'uploadsInDatabase' | 'leftBehind' | 'undescribed'> & {
    readonly target: PostgresTarget
    readonly folderStore?: string | undefined
  }
) =>
  writeEntries(request, manifest, entries, {
    crossDialect: true,
    ...kept,
  }).pipe(
    Effect.catchTag('BackupIoError', (failure) =>
      emptyAgainThenRefuse(
        target,
        `Sovrium could not ${failure.action}, and the restore stopped there`,
        // The retry needs --force again (the files may be half-written): never
        // phrased as a flag the operator forgot when it was given.
        request.force
          ? 'Fix the cause above, then run the same command again, --force included.'
          : "Fix the cause above, then run 'sovrium restore' again with --force.",
        [failure.cause instanceof Error ? failure.cause.message : String(failure.cause)]
      )
    ),
    Effect.onInterrupt(() => emptyAgainOnInterrupt(target))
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
      yield* replayPostgres(request, dump, uploads.replacePostgres)
      if (uploads.archivedKeys.length === 0) return { entries, ...NO_UPLOADS }
      const plan = yield* workspace
        .settlePostgresRestoredUploads(request.postgresUrl ?? '', uploads)
        .pipe(
          Effect.catchTag('BackupIoError', (failure) =>
            refuse(
              `Sovrium could not ${failure.action}, so the restore stopped after the database`,
              "The PostgreSQL database was restored and the uploads folder was not written. Fix the cause above, then run 'sovrium restore' again with --force.",
              [failure.cause instanceof Error ? failure.cause.message : String(failure.cause)]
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
            `Sovrium could not ${failure.action}, so nothing was restored`,
            'Restore from another copy of the backup.',
            [failure.cause instanceof Error ? failure.cause.message : String(failure.cause)]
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
    const { entries, manifest } = yield* readManifest(request)
    yield* checkTarget(request, manifest)
    const verified = yield* verifyChecksums(entries, manifest)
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
      yield* writeEntries(request, manifest, settled.entries, {
        ...sameDialect,
        folderStore: settled.folderStore,
      })
      return summarise(request, manifest, entries, { ...sameDialect, verified })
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
      ...kept,
    })
    return summarise(request, manifest, entries, { ...route, ...kept, verified })
  })

/**
 * `sovrium restore`: put a backup back, or refuse with nothing written. Once
 * the app's files are written, it names the shared files it left as they are.
 */
export const restoreBackup = (
  request: RestoreRequest
): Effect.Effect<RestoreSummary, RestoreRefusal | BackupIoError, BackupWorkspace> =>
  restoreWritten(request).pipe(
    Effect.flatMap((summary) =>
      Effect.map(sharedFileNotes(request.projectDirectory, summary.manifest), (notes) =>
        withSharedNotes(summary, notes)
      )
    ),
    Effect.withSpan('server.restore-backup')
  )
