/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'
import type { PostgresNames } from './restore-progress'
import type { ServerPlaces } from '@/domain/kernel/identity/left-out-path'

/** A filesystem, archive, database-tool or lock read/write that did not complete. */
export class BackupIoError extends Data.TaggedError('BackupIoError')<{
  /** What was being done, as an operator reads it: `read /srv/app/.sovrium/database.db`. */
  readonly action: string
  readonly cause: unknown
}> {}

/**
 * How the replay of a PostgreSQL dump ended. `leftAsItWas` is `true` only when
 * the database says nothing of it was kept.
 */
export type PostgresReplayEnd =
  | { readonly kind: 'replayed' }
  | { readonly kind: 'stopped'; readonly cause: unknown; readonly leftAsItWas: boolean }

/** A replay under way. */
export interface PostgresReplay {
  /** Waits for its end, whatever it is. */
  readonly ended: Effect.Effect<PostgresReplayEnd>
  /** Ends it early; nothing when it has ended. */
  readonly stop: Effect.Effect<void>
}

/**
 * A SQLite or PostgreSQL schema build (`sovrium migrate`) that did not
 * complete. `output` is what the build reported, for the operator.
 */
export class SchemaBuildFailure extends Data.TaggedError('SchemaBuildFailure')<{
  readonly dialect: 'sqlite' | 'postgres'
  readonly output: string
}> {}

/**
 * The copy of a SQLite database into PostgreSQL stopped. `table` is always
 * named; `column` and `rowId` when one value is at fault. Nothing was kept: the
 * copy runs in one transaction.
 */
export class CrossDialectCopyFailure extends Data.TaggedError('CrossDialectCopyFailure')<{
  readonly table: string
  readonly column: string | undefined
  readonly rowId: string | undefined
  readonly problem: string
}> {}

/** What a restore found in the PostgreSQL database `DATABASE_URL` names. */
export type PostgresTargetState =
  | { readonly reachable: false }
  | {
      readonly reachable: true
      /** `schema.name` of every relation outside the catalogue, tables first; empty when empty. */
      readonly relations: readonly string[]
      /**
       * Which of the engine's schemas (`auth`, `system`, `drizzle`) already
       * exist, so a cleanup removes only the ones the restore created.
       */
      readonly preExistingSchemas: readonly string[]
      /**
       * Every routine (function, procedure, aggregate) that already exists in
       * `public` and in those engine schemas, as its drop signature
       * (`"schema"."name"(identity argument types)`), so a cleanup removes only
       * the routines the restore created.
       */
      readonly preExistingRoutines: readonly string[]
    }

/**
 * Why an address Sovrium opens cannot be given to the PostgreSQL programs: a socket
 * file with another name than the one they look for in a folder, or the passphrase of
 * a key, which they would read in an argument.
 */
export type PostgresAddressProblem =
  { readonly kind: 'socket-name'; readonly file: string } | { readonly kind: 'key-passphrase' }

/**
 * Whether the `psql` on `PATH` has the mode a dump is replayed in, as it says
 * itself: `too-old` has not, or does not report enough, with the version it gives
 * when it gives one; `no-answer` could not be started, failed, or said nothing
 * readable in time.
 */
export type PsqlAbility =
  | { readonly kind: 'replays-sql-only' }
  | { readonly kind: 'too-old'; readonly version: string | undefined }
  | { readonly kind: 'no-answer' }

/** The archive's uploads handed to a cross-dialect copy (storage key → bytes). */
export interface ArchivedUploadsInput {
  readonly files: ReadonlyMap<string, Uint8Array>
  /** Whether the restored server keeps them in the database, so the copy loads them. */
  readonly intoDatabase: boolean
  /**
   * The folder the files are written to, when the restored server reads its
   * uploads from it: what their rows record as their store. `undefined` when
   * it reads them from elsewhere (an object store), and they record none.
   */
  readonly folder: string | undefined
}

/** The archived uploads of a same-dialect restore, by storage key, and where they are written. */
export interface RestoredUploadsInput {
  readonly archivedKeys: readonly string[]
  /** As {@link ArchivedUploadsInput.folder}. */
  readonly folder: string | undefined
}

/** What a restore decided of the archived uploads, from the backup's own database. */
export interface RestoredUploads {
  /** The uploads written back, their rows re-keyed to the store they are written to. */
  readonly restored: readonly string[]
  /** Uploads still in progress or still owed a delete: never written. */
  readonly leftBehind: readonly string[]
  /** Uploads nothing in the backup describes: never written, never named. */
  readonly undescribed: readonly string[]
  /**
   * The store of the folder the uploads are written to, decided before
   * anything is written: the restore writes its mark before the files.
   */
  readonly folderStore?: string | undefined
}

/** What a cross-dialect copy did: rows copied, and the archived uploads left in the backup. */
export interface CrossDialectCopy {
  readonly rows: number
  /** Uploads still in progress or still owed a delete: never loaded, never written. */
  readonly leftBehind: readonly string[]
  /** As {@link RestoredUploads.folderStore}. */
  readonly folderStore?: string | undefined
  /** Uploads nothing in the backup describes: never loaded, never written, never named. */
  readonly undescribed: readonly string[]
}

/** One schema build: the database, the config it builds, and a private scratch directory. */
export interface SchemaBuildRequest {
  readonly dialect: 'sqlite' | 'postgres'
  /** `file:<path>` for SQLite, `DATABASE_URL` otherwise. */
  readonly databaseUrl: string
  readonly configPath: string
  readonly scratchDirectory: string
}

/**
 * One entry of an archive being written: its bytes, or a file on disk read as
 * the archive is written, `size` being its length when it was measured.
 */
export type BackupArchiveEntry = Uint8Array | { readonly path: string; readonly size: number }

/** The config a backup starts from: its declared name and every file it was read from. */
export interface BackupConfigGraph {
  /** `name` as the config declares it, when it declares one. */
  readonly name: string | undefined
  /** Absolute paths, root first, each file once. */
  readonly files: readonly string[]
  /**
   * The folders outside the app its root lists under `sharedFolders` (real
   * paths, each with the name archives label it by); empty without the key.
   */
  readonly sharedFolders: readonly { readonly label: string; readonly root: string }[]
}

/**
 * Everything `sovrium backup` and `sovrium restore` touch outside the process.
 *
 * ### Why one port and not five
 *
 * The two programs ask small questions of many systems: the config loader, the
 * filesystem, SQLite's own copy, the PostgreSQL client tools, the tar reader
 * and the server lock. Each answer is one call, and the ORDER of those calls is
 * the whole contract (every refusal before the first write). Keeping
 * them behind one service lets the programs hold that order in plain sight,
 * and lets a test replace the whole outside world with one value.
 *
 * Paths are absolute. Directory listings are relative to the directory asked
 * about, `/`-separated, files only.
 */
export class BackupWorkspace extends Context.Service<
  BackupWorkspace,
  {
    /** Load the config graph — the files `sovrium validate` resolves. */
    readonly loadConfigGraph: (
      configPath: string
    ) => Effect.Effect<BackupConfigGraph, BackupIoError>
    /** A file's bytes, or `undefined` when there is no file at that path. */
    readonly readFileIfExists: (
      path: string
    ) => Effect.Effect<Uint8Array | undefined, BackupIoError>
    /** Every file below a directory, recursively; empty when the directory is missing. */
    readonly listFiles: (directory: string) => Effect.Effect<readonly string[], BackupIoError>
    /**
     * The files below a directory that a `contentDir` include glob matches —
     * every `.md` file, recursively, when `include` is `undefined` — exactly as
     * the server reads them. Symbolic links are never listed; empty when the
     * directory is missing.
     */
    readonly listContentDirFiles: (
      directory: string,
      include: string | undefined
    ) => Effect.Effect<readonly string[], BackupIoError>
    /** A path with every symbolic link resolved, or `undefined` when nothing is there. */
    readonly realPath: (path: string) => Effect.Effect<string | undefined, BackupIoError>
    /**
     * Every place `inner`, a folder or a file, has inside `folder`,
     * `/`-separated: the one its path is written with, and the one it leads to
     * when a link is on the way. `''` when they are the same folder, none when
     * `folder` does not hold it. Judged by what the two are on the disk, never by
     * how their paths are written; what does not exist yet by its nearest existing
     * parent.
     */
    readonly placesWithin: (
      folder: string,
      inner: string
    ) => Effect.Effect<readonly string[], BackupIoError>
    /**
     * The places inside `project`, relative to it, where the settings of a server
     * put its files (`files`, absolute), its `.sovrium` included. Judged on the disk
     * as {@link placesWithin} does, along both the path a place is written with and
     * the one its links lead to, and through any link of the project one of `paths`
     * goes through. A place that cannot be read is none.
     */
    readonly serverPlacesIn: (
      project: string,
      paths: readonly string[],
      files: ServerPlaces
    ) => Effect.Effect<ServerPlaces, BackupIoError>
    /** Whether a page of the project may read `path`: no hidden name, nor the data directory. */
    readonly isPageContent: (
      projectDir: string,
      path: string,
      env: Readonly<Record<string, string | undefined>>
    ) => Effect.Effect<boolean, BackupIoError>
    /** Whether a directory exists and holds anything but environment files, which no restore writes. */
    readonly isDirectoryOccupied: (directory: string) => Effect.Effect<boolean, BackupIoError>
    /** Whether anything exists at a path. */
    readonly pathExists: (path: string) => Effect.Effect<boolean, BackupIoError>
    /** A consistent copy of a live SQLite database, taken with SQLite's own `VACUUM INTO`. */
    readonly snapshotSqlite: (databasePath: string) => Effect.Effect<Uint8Array, BackupIoError>
    /**
     * Whether the machine has a program of that name, never started here:
     * `only-in-project` when the one `PATH` leads to is of the project.
     */
    readonly findProgram: (name: string) => Effect.Effect<'found' | 'only-in-project' | 'missing'>
    /** What of a PostgreSQL address its programs cannot be given; connects to nothing. */
    readonly postgresAddressProblem: (
      databaseUrl: string
    ) => Effect.Effect<PostgresAddressProblem | undefined>
    /** The database and the role Sovrium's own connection resolves; connects to nothing. */
    readonly postgresNames: (databaseUrl: string) => Effect.Effect<PostgresNames>
    /**
     * Ask the machine's `psql` what it can do, for at most `timeoutMs`. It is
     * asked for its version and its list of commands, and connects to nothing.
     */
    readonly psqlAbility: (timeoutMs: number) => Effect.Effect<PsqlAbility>
    /**
     * Write a plain-SQL logical dump of a PostgreSQL database, made by
     * `pg_dump`, to a new file at `path` readable by its owner only, without
     * holding it in memory. Resolves with its size in bytes; a failed dump
     * leaves no file.
     */
    readonly dumpPostgresToFile: (
      databaseUrl: string,
      path: string
    ) => Effect.Effect<number, BackupIoError>
    /**
     * Start replaying a plain-SQL dump into a PostgreSQL database with `psql`,
     * in one transaction that is kept only once the whole dump has arrived. With
     * `replace`, the app's own objects are dropped first in that same transaction.
     */
    readonly startPostgresReplay: (
      databaseUrl: string,
      dump: Uint8Array,
      replace: boolean
    ) => Effect.Effect<PostgresReplay>
    /**
     * Decide a SQLite backup's archived uploads from its own database (the
     * archive's bytes, read in memory, nothing written), and answer the
     * database to write with the restored files re-keyed to their store.
     */
    readonly settleSqliteBackupUploads: (
      database: Uint8Array,
      uploads: RestoredUploadsInput
    ) => Effect.Effect<RestoredUploads & { readonly database: Uint8Array }, BackupIoError>
    /**
     * Decide a PostgreSQL backup's archived uploads from the database its dump
     * was just replayed into, and re-key the restored files to their store.
     */
    readonly settlePostgresRestoredUploads: (
      databaseUrl: string,
      uploads: RestoredUploadsInput
    ) => Effect.Effect<RestoredUploads, BackupIoError>
    /** How many stored files the database's file catalogue lists. */
    readonly countCatalogueFiles: (
      database:
        | { readonly dialect: 'sqlite'; readonly path: string }
        | { readonly dialect: 'postgres'; readonly url: string }
    ) => Effect.Effect<number, BackupIoError>
    /** Hex sha256 of some bytes. */
    readonly sha256: (bytes: Uint8Array) => Effect.Effect<string>
    /** Hex sha256 of a file's bytes, read from disk as a stream. */
    readonly sha256File: (path: string) => Effect.Effect<string, BackupIoError>
    /**
     * Write a gzipped tar holding exactly these entries, atomically: a failure
     * leaves no file at `path`. A file entry is read from disk as the archive
     * is written, and refused when its size is no longer the one given.
     * Resolves with the archive's size in bytes.
     */
    readonly writeArchive: (
      path: string,
      entries: ReadonlyMap<string, BackupArchiveEntry>
    ) => Effect.Effect<number, BackupIoError>
    /** Every entry of a tar or tar.gz, or `undefined` when the file is not a readable one. */
    readonly readArchive: (
      path: string
    ) => Effect.Effect<ReadonlyMap<string, Uint8Array> | undefined, BackupIoError>
    /** Write a file, creating its parent directories. `mode` applies to the file. */
    readonly writeFile: (
      path: string,
      bytes: Uint8Array,
      mode?: number
    ) => Effect.Effect<void, BackupIoError>
    /** Remove a file or a directory tree; nothing to remove is not an error. */
    readonly removePath: (path: string) => Effect.Effect<void, BackupIoError>
    /**
     * Write the mark naming `store` into the uploads `folder`, created
     * exclusively; a mark already there must name the same store.
     */
    readonly writeStoreMark: (folder: string, store: string) => Effect.Effect<void, BackupIoError>
    /**
     * A new directory readable by its owner only (`0700`), for what a
     * cross-dialect restore holds in clear while it works; each run creates a
     * new one. The caller removes it.
     */
    readonly createPrivateDirectory: Effect.Effect<string, BackupIoError>
    /**
     * A new directory readable by its owner only (`0700`) INSIDE `parent`,
     * `parent` created when missing: scratch space on the archive's own disk,
     * never a temporary file system whose pages count as memory. Each call
     * creates a new one. The caller removes it.
     */
    readonly createScratchDirectory: (parent: string) => Effect.Effect<string, BackupIoError>
    /**
     * Whether the PostgreSQL database is reachable, and every relation it holds
     * outside the catalogue and the installed extensions. Read-only.
     */
    readonly inspectPostgresTarget: (databaseUrl: string) => Effect.Effect<PostgresTargetState>
    /**
     * Build a database's schema exactly as `sovrium migrate` does — the
     * engine's migrations, then the config's tables — in a child process, so
     * the two dialects of one restore never share the process-wide database
     * layer.
     */
    readonly buildSchema: (request: SchemaBuildRequest) => Effect.Effect<void, SchemaBuildFailure>
    /**
     * Copy every row of a SQLite database into a PostgreSQL database whose
     * schema was built from the same config, in one transaction, sequences
     * continued past the highest number ever issued. An upload still in
     * progress is not copied, and its bytes, like bytes still owed a delete,
     * are left in the backup: `leftBehind` names them for the caller, which
     * must not write them either. So are bytes nothing in the backup describes,
     * named apart in `undescribed`. When `uploads.intoDatabase`, each stored
     * file is loaded into the database's file table beside its file record, in
     * the same transaction, and the record rewritten to say the database holds
     * it; a locally stored record without its file stops the copy.
     */
    readonly copySqliteToPostgres: (
      sqlitePath: string,
      databaseUrl: string,
      uploads: ArchivedUploadsInput
    ) => Effect.Effect<CrossDialectCopy, CrossDialectCopyFailure>
    /**
     * Return a PostgreSQL database a failed restore built into to empty: drop
     * only the schemas, relations and routines the restore created (the
     * `preExistingSchemas` and `preExistingRoutines` from
     * {@link inspectPostgresTarget} are kept), never an extension's objects,
     * under a short lock timeout. Fails when it cannot.
     */
    readonly dropCreatedObjects: (
      databaseUrl: string,
      preExistingSchemas: readonly string[],
      preExistingRoutines: readonly string[]
    ) => Effect.Effect<void, BackupIoError>
    /**
     * Whether a live server holds the lock in `lockDirectory` — the lock
     * `sovrium stop` reads. A lock whose process has gone is not a live server.
     */
    readonly isServerRunning: (lockDirectory: string) => Effect.Effect<boolean, BackupIoError>
  }
>()('BackupWorkspace') {}
