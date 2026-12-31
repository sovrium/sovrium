/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { dirname, join, relative } from 'node:path'
import { Data, Effect } from 'effect'
import {
  BackupWorkspace,
  type BackupArchiveEntry,
  type BackupIoError,
} from '@/application/ports/services/backup-workspace'
import { isEnvironmentFileOfProject } from '@/domain/kernel/identity/left-out-path'
import {
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  ENV_FILE_EXCLUSION,
  KEY_ENTRY,
  KEY_ENVIRONMENT_VARIABLE,
  MANIFEST_ENTRY,
  POSTGRES_ENTRY,
  PROJECT_PREFIX,
  SQLITE_ENTRY,
  STORAGE_PREFIX,
  defaultArchiveName,
  type BackupManifest,
  type BackupManifestStorage,
} from './backup-manifest'
import { collectConfigEntries, toEntryPath } from './config-tree-entries'
import { missingPostgresTool, unusablePostgresAddress } from './postgres-tools'

/** Where the database lives, as the process environment resolved it. */
export type BackupDatabaseSource =
  | { readonly dialect: 'sqlite'; readonly path: string }
  | { readonly dialect: 'postgres'; readonly url: string }

/** Where the encryption key comes from, as the process environment resolved it. */
export type BackupKeySource =
  { readonly source: 'file'; readonly path: string } | { readonly source: 'environment' }

/** Where uploaded files live, as the process environment resolved it. */
export type BackupStorageSource =
  | { readonly provider: 'local'; readonly directory: string }
  | { readonly provider: 's3'; readonly bucket: string }
  | { readonly provider: 'database' }

/** Everything `sovrium backup` was asked, resolved to absolute paths. */
export interface BackupRequest {
  readonly configPath: string
  /** `--output`, absolute; `undefined` names a dated file in `workingDirectory`. */
  readonly outputPath: string | undefined
  readonly workingDirectory: string
  readonly engineVersion: string
  readonly now: Readonly<Date>
  readonly database: BackupDatabaseSource
  readonly encryptionKey: BackupKeySource
  readonly storage: BackupStorageSource
}

/** What was written. */
export interface BackupSummary {
  readonly archivePath: string
  readonly archiveBytes: number
  readonly manifest: BackupManifest
}

/**
 * A condition that stops the backup before the archive exists. `reason` is
 * the clause the CLI completes with "— nothing was written."
 */
export class BackupRefusal extends Data.TaggedError('BackupRefusal')<{
  readonly reason: string
  readonly guidance: string
}> {}

const refuse = (reason: string, guidance: string) =>
  Effect.fail(new BackupRefusal({ reason, guidance }))

/** The `project/<relative>` entries, or a refusal for a `$ref` outside the config directory. */
const collectProjectEntries = (configPath: string) =>
  collectConfigEntries(
    configPath,
    PROJECT_PREFIX,
    (outside, configDir) =>
      new BackupRefusal({
        reason: `The $ref target ${outside} is outside the config directory ${configDir}, so it could not be restored to the same place`,
        guidance: `Move it under ${configDir} and point the $ref at its new path, then run 'sovrium backup' again.`,
      })
  )

/** The one database entry, and the manifest path naming it. */
interface DatabaseEntry {
  readonly path: BackupManifest['database']['path']
  readonly content: BackupArchiveEntry
}

/** The name of the PostgreSQL dump inside the backup's private scratch directory. */
const DUMP_FILE_NAME = 'dump.sql'

/** Refuse a SQLite database that is not there, before anything is read. */
const refuseMissingSqlite = (database: BackupDatabaseSource) =>
  Effect.gen(function* () {
    if (database.dialect !== 'sqlite') return undefined
    const workspace = yield* BackupWorkspace
    if (yield* workspace.pathExists(database.path)) return undefined
    return yield* refuse(
      `There is no database at ${database.path}`,
      "Start the app once with 'sovrium start' so it creates its database, or point SOVRIUM_DATA_DIR at the data directory to back up."
    )
  })

/** An online SQLite copy, taken with SQLite's own `VACUUM INTO`. */
const snapshotEntry = (databasePath: string) =>
  Effect.gen(function* () {
    const workspace = yield* BackupWorkspace
    const copy: DatabaseEntry = {
      path: SQLITE_ENTRY,
      content: yield* workspace.snapshotSqlite(databasePath),
    }
    return copy
  })

/** A `pg_dump` plain-SQL dump written into `scratch`, archived from there, never held in memory. */
const dumpEntry = (databaseUrl: string, scratch: string) =>
  Effect.gen(function* () {
    const workspace = yield* BackupWorkspace
    const dumpPath = join(scratch, DUMP_FILE_NAME)
    const size = yield* workspace.dumpPostgresToFile(databaseUrl, dumpPath)
    const dump: DatabaseEntry = { path: POSTGRES_ENTRY, content: { path: dumpPath, size } }
    return dump
  })

/**
 * Run `use` with the database entry. A PostgreSQL dump goes into a private
 * directory created beside the archive, on the archive's own disk rather than
 * a temporary file system whose pages may count as the process's memory, and
 * that directory is removed whatever `use` ends with.
 */
const withDatabaseEntry = <A, E, R>(
  database: BackupDatabaseSource,
  archivePath: string,
  use: (entry: DatabaseEntry) => Effect.Effect<A, E, R>
) =>
  Effect.gen(function* () {
    if (database.dialect === 'sqlite')
      return yield* Effect.flatMap(snapshotEntry(database.path), use)
    const workspace = yield* BackupWorkspace
    return yield* Effect.acquireUseRelease(
      workspace.createScratchDirectory(dirname(archivePath)),
      (scratch) => Effect.flatMap(dumpEntry(database.url, scratch), use),
      (scratch) =>
        workspace.removePath(scratch).pipe(
          Effect.tapCause((cause) =>
            Effect.logWarning(
              `backup: the temporary directory ${scratch} could not be removed`,
              cause
            )
          ),
          // Swallowed on purpose: the backup's outcome stands; the warning names the leftover.
          Effect.ignore
        )
    )
  })

/** An entry's size and sha256, a file entry hashed from disk. */
const describeEntry = (entry: { readonly path: string; readonly content: BackupArchiveEntry }) =>
  Effect.gen(function* () {
    const workspace = yield* BackupWorkspace
    const { content } = entry
    if (content instanceof Uint8Array) {
      return {
        path: entry.path,
        size: content.byteLength,
        sha256: yield* workspace.sha256(content),
      }
    }
    return {
      path: entry.path,
      size: content.size,
      sha256: yield* workspace.sha256File(content.path),
    }
  })

/** The key entry when the key is a file; nothing when the environment supplies it. */
const collectKeyEntries = (encryptionKey: BackupKeySource) =>
  Effect.gen(function* () {
    if (encryptionKey.source === 'environment') return []
    const workspace = yield* BackupWorkspace
    const bytes = yield* workspace.readFileIfExists(encryptionKey.path)
    if (bytes === undefined) {
      return yield* refuse(
        `There is no encryption key at ${encryptionKey.path}`,
        `Start the app once with 'sovrium start' so it generates its key, or set ${KEY_ENVIRONMENT_VARIABLE}.`
      )
    }
    return [{ path: KEY_ENTRY, bytes }]
  })

/**
 * Whether a file of the uploads folder is an environment file of the project,
 * which that folder is or holds: never included. `projects` are the places of
 * the project inside the uploads folder, none when it is elsewhere.
 * An upload of that name, in a folder of its own, is kept like any other.
 */
const isProjectEnvironmentFile = (file: string, projects: readonly string[]): boolean =>
  projects.some((place) => isEnvironmentFileOfProject(file, place))

/** The uploads entries and the manifest's storage record. */
const collectStorage = ({ storage, database, configPath, workingDirectory }: BackupRequest) =>
  Effect.gen(function* () {
    const workspace = yield* BackupWorkspace
    if (storage.provider === 'local') {
      const projects = (yield* Effect.forEach([dirname(configPath), workingDirectory], (project) =>
        workspace.placesWithin(storage.directory, project)
      )).flat()
      const files = (yield* workspace.listFiles(storage.directory)).filter(
        (file) => !isProjectEnvironmentFile(file, projects)
      )
      const entries = yield* Effect.forEach(files, (file) =>
        Effect.map(workspace.readFileIfExists(join(storage.directory, file)), (bytes) => ({
          path: `${STORAGE_PREFIX}${file}`,
          bytes: bytes ?? new Uint8Array(),
        }))
      )
      const record: BackupManifestStorage = { provider: 'local', path: STORAGE_PREFIX }
      return { entries, record }
    }
    const count = yield* workspace.countCatalogueFiles(database)
    const record: BackupManifestStorage =
      storage.provider === 's3'
        ? { provider: 's3', bucket: storage.bucket, files: count, included: false }
        : { provider: 'database', files: count, included: false }
    return { entries: [], record }
  })

/** Refuse what cannot be backed up BEFORE anything is read or any connection opened. */
const preflight = (database: BackupDatabaseSource) =>
  Effect.gen(function* () {
    if (database.dialect === 'postgres') {
      const problem =
        (yield* unusablePostgresAddress('backup', database.url)) ??
        (yield* missingPostgresTool('backup'))
      return problem === undefined ? undefined : yield* refuse(problem.reason, problem.guidance)
    }
    if (database.path === ':memory:') {
      return yield* refuse(
        'The database is in memory and has nothing on disk to copy',
        'Point DATABASE_URL at a file, or leave it unset for the default SQLite file.'
      )
    }
    return undefined
  })

/** What a backup's manifest records beyond the request itself. */
interface ManifestParts {
  readonly appName: string
  readonly configRel: string
  readonly databasePath: BackupManifest['database']['path']
  readonly storage: BackupManifestStorage
  readonly files: BackupManifest['files']
}

/** The manifest of a backup: what it holds, and every entry's size and sha256. */
const buildManifest = (request: BackupRequest, parts: ManifestParts): BackupManifest => ({
  format: BACKUP_FORMAT,
  formatVersion: BACKUP_FORMAT_VERSION,
  engineVersion: request.engineVersion,
  createdAt: request.now.toISOString(),
  app: { name: parts.appName, config: `${PROJECT_PREFIX}${toEntryPath(parts.configRel)}` },
  database: { dialect: request.database.dialect, path: parts.databasePath },
  encryptionKey:
    request.encryptionKey.source === 'file'
      ? { source: 'file', path: KEY_ENTRY }
      : { source: 'environment', variable: KEY_ENVIRONMENT_VARIABLE, included: false },
  storage: parts.storage,
  excluded: [ENV_FILE_EXCLUSION],
  files: parts.files,
})

/**
 * `sovrium backup`: one gzipped tar holding the database, the key, the config
 * tree and the local uploads, with a manifest of every entry's sha256.
 *
 * Every refusal happens before the archive exists, and the archive is written
 * atomically, so a failed backup never leaves a file an operator might trust.
 */
export const createBackup = (
  request: BackupRequest
): Effect.Effect<BackupSummary, BackupRefusal | BackupIoError, BackupWorkspace> =>
  Effect.gen(function* () {
    yield* preflight(request.database)
    const workspace = yield* BackupWorkspace
    const config = yield* collectProjectEntries(request.configPath)
    yield* refuseMissingSqlite(request.database)
    const keyEntries = yield* collectKeyEntries(request.encryptionKey)
    const configRel = relative(dirname(request.configPath), request.configPath)
    const appName = config.name ?? configRel.replace(/\.[^.]+$/, '')
    const archivePath =
      request.outputPath ?? join(request.workingDirectory, defaultArchiveName(appName, request.now))
    return yield* withDatabaseEntry(request.database, archivePath, (database) =>
      Effect.gen(function* () {
        const storage = yield* collectStorage(request)
        const entries = [
          database,
          ...[...keyEntries, ...config.entries, ...storage.entries].map((entry) => ({
            path: entry.path,
            content: entry.bytes,
          })),
        ]
        const files = yield* Effect.forEach(entries, describeEntry)
        const manifest = buildManifest(request, {
          appName,
          configRel,
          databasePath: database.path,
          storage: storage.record,
          files,
        })
        const manifestBytes = new TextEncoder().encode(
          `${JSON.stringify(manifest, undefined, 2)}\n`
        )
        const archiveBytes = yield* workspace.writeArchive(
          archivePath,
          new Map<string, BackupArchiveEntry>([
            [MANIFEST_ENTRY, manifestBytes],
            ...entries.map((entry): readonly [string, BackupArchiveEntry] => [
              entry.path,
              entry.content,
            ]),
          ])
        )
        const summary: BackupSummary = { archivePath, archiveBytes, manifest }
        return summary
      })
    )
  }).pipe(Effect.withSpan('server.create-backup'))
