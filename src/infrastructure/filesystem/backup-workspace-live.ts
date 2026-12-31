/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Effect, Layer } from 'effect'
import {
  BackupIoError,
  BackupWorkspace,
  type BackupArchiveEntry,
} from '@/application/ports/services/backup-workspace'
import { parseJsonRecord } from '@/domain/kernel/format/json-text'
import { isEnvironmentFileName } from '@/domain/kernel/identity/environment-file'
import {
  addressProblem,
  openedPostgresNames,
  withoutOpenedPassword,
} from '@/infrastructure/database/postgres-address'
import { dumpPostgres } from '@/infrastructure/database/postgres-dump'
import { startReplay } from '@/infrastructure/database/postgres-replay'
import {
  dropRestoredObjects,
  inspectPostgresTarget,
} from '@/infrastructure/database/postgres-restore-target'
import { readPsqlAbility } from '@/infrastructure/database/psql-ability'
import {
  settlePostgresRestoredUploads,
  settleSqliteBackupUploads,
  type RestoredUploadsPlan,
} from '@/infrastructure/database/restored-uploads'
import { placesWithin } from '@/infrastructure/filesystem/folder-place'
import { listFilesBelow } from '@/infrastructure/filesystem/list-files-below'
import { PRIVATE_FILE_MODE } from '@/infrastructure/filesystem/private-modes'
import { heldWithin } from '@/infrastructure/filesystem/project-files'
import { serverPlacesIn } from '@/infrastructure/filesystem/server-places'
import { scanContentDirFiles } from '@/infrastructure/markdown/content-dir-enumerator'
import { findProgram } from '@/infrastructure/process/started-program'
import { isProcessRunning, lockFilePathIn } from '@/infrastructure/server/lock-file'
import { writeLocalMark } from '@/infrastructure/storage/store-mark'
import { streamGzippedTar } from './backup-archive-stream'
import { buildSchemaInChild, copyRows } from './backup-workspace-cross-dialect'
import { isMissing, withReadOnlySqlite, withShortLivedPostgres } from './install-store-clients'

/** The three lists of a restore's upload plan and its folder's store, and nothing else of it. */
const pickPlan = ({ restored, leftBehind, undescribed, folderStore }: RestoredUploadsPlan) => ({
  folderStore,
  restored,
  leftBehind,
  undescribed,
})

/** Run a promise thunk, mapping any rejection to a {@link BackupIoError} naming `action`. */
const attempt = <A>(action: string, run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => new BackupIoError({ action, cause }) })

/** {@link attempt} on the database at `databaseUrl`: its password is in no failure. */
const attemptOn = <A>(databaseUrl: string, action: string, run: () => Promise<A>) =>
  attempt(action, () =>
    run().catch((cause: unknown) => {
      const message = cause instanceof Error ? cause.message : String(cause)
      const shown = withoutOpenedPassword(databaseUrl, message)
      throw shown === message ? cause : new Error(shown)
    })
  )

const readIfExists = async (path: string): Promise<Uint8Array | undefined> => {
  try {
    return new Uint8Array(await readFile(path))
  } catch (cause) {
    if (isMissing(cause)) return undefined
    throw cause
  }
}

/** Every file below `directory`, never through a symlink; none when the folder is missing. */
const listFilesOrNone = (directory: string): Promise<readonly string[]> =>
  listFilesBelow(directory).catch((cause: unknown) => {
    if (isMissing(cause)) return []
    throw cause
  })

/** The files a `contentDir` reads below `directory`; none when the folder is missing. */
const contentDirFilesOrNone = (
  directory: string,
  include: string | undefined
): Promise<readonly string[]> =>
  scanContentDirFiles(directory, include).catch((cause: unknown) => {
    if (isMissing(cause)) return []
    throw cause
  })

/** `path` with its symbolic links resolved; `undefined` when nothing is there. */
const realPathIfExists = (path: string): Promise<string | undefined> =>
  realpath(path).catch((cause: unknown) => {
    if (isMissing(cause)) return undefined
    throw cause
  })

/**
 * `VACUUM INTO` a scratch file and read it back. SQLite's own copy: consistent
 * under WAL while the server keeps writing, and allowed on a read-only handle,
 * so the backup never takes a write lock on a live database.
 */
const snapshot = async (databasePath: string): Promise<Uint8Array> => {
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-backup-'))
  const target = join(scratch, 'database.db')
  try {
    withReadOnlySqlite(databasePath, (database) => {
      database.run('PRAGMA busy_timeout = 5000')
      database.run('VACUUM INTO ?', [target])
    })
    return new Uint8Array(await readFile(target))
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/** Hex sha256 of a file, hashed as it streams from disk. */
const sha256OfFile = async (path: string): Promise<string> => {
  const hasher = new Bun.CryptoHasher('sha256')
  for await (const chunk of Bun.file(path).stream()) hasher.update(chunk)
  return hasher.digest('hex')
}

/** A new `0700` directory inside `parent`, which is created when missing. */
const scratchDirectoryIn = async (parent: string): Promise<string> => {
  await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, '.sovrium-backup-'))
  await chmod(directory, 0o700)
  return directory
}

const countSqliteCatalogue = (path: string): number =>
  withReadOnlySqlite(path, (database) => {
    const row = database
      .query<{ readonly n: number }, []>('SELECT count(*) AS n FROM system_file_storage_metadata')
      .get()
    return row?.n ?? 0
  })

const countPostgresCatalogue = (url: string): Promise<number> =>
  withShortLivedPostgres(url, async (sql) => {
    const rows: readonly { readonly n: number }[] =
      await sql`SELECT count(*)::int AS n FROM system.file_storage_metadata`
    return rows[0]?.n ?? 0
  })

/**
 * The archive's permission bits: readable and writable by its owner only. It
 * carries every row and, usually, the encryption key, so the umask (`0644`
 * under the usual `022`) would hand it to every local account.
 */
export const ARCHIVE_FILE_MODE = PRIVATE_FILE_MODE

/**
 * Stream the archive into a sibling scratch name, then rename: a failed write
 * leaves nothing at `path`. The scratch file is CREATED with
 * {@link ARCHIVE_FILE_MODE} by the call that opens it, so no window exists in
 * which the archive is readable by anyone else — a `chmod` afterwards would
 * leave one. A stale scratch file is removed first: `wx` refuses to reuse it,
 * because an existing file would keep whatever mode it was created with. The
 * archive is gzipped into place as it is written, a file entry read from disk
 * as it goes, so its size never sets how much memory a backup holds.
 */
export const writeArchiveAtomically = async (
  path: string,
  entries: ReadonlyMap<string, BackupArchiveEntry>
): Promise<number> => {
  const partial = `${path}.partial-${process.pid}`
  try {
    await mkdir(dirname(path), { recursive: true })
    await rm(partial, { force: true })
    const handle = await open(partial, 'wx', ARCHIVE_FILE_MODE)
    try {
      await streamGzippedTar(handle, path, entries)
    } finally {
      await handle.close()
    }
    await rename(partial, path)
    return (await stat(path)).size
  } catch (cause) {
    await rm(partial, { force: true })
    throw cause
  }
}

/** The bytes of a tar or tar.gz as a path → bytes map; `undefined` when it is not one. */
const readArchiveEntries = async (
  path: string
): Promise<ReadonlyMap<string, Uint8Array> | undefined> => {
  const bytes = await readFile(path)
  const files = await new Bun.Archive(bytes).files().catch(() => undefined)
  if (files === undefined) return undefined
  const pairs = await Promise.all(
    [...files].map(async ([entry, file]): Promise<readonly [string, Uint8Array]> => [
      entry,
      new Uint8Array(await file.arrayBuffer()),
    ])
  )
  return new Map(pairs)
}

const writeOne = async (path: string, bytes: Uint8Array, mode: number | undefined) => {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, bytes, mode === undefined ? undefined : { mode })
  // `mode` on writeFile applies only when the file is CREATED; a forced restore
  // over an existing key must still leave it readable by its owner only.
  if (mode !== undefined) await chmod(path, mode)
}

const lockedByLiveServer = async (lockDirectory: string): Promise<boolean> => {
  const content = await readIfExists(lockFilePathIn(lockDirectory))
  if (content === undefined) return false
  const pid = parseJsonRecord(content)?.['pid']
  return typeof pid === 'number' && isProcessRunning(pid)
}

const loadGraph = async (configPath: string) => {
  const { loadSchemaGraphFromFile } = await import('@/infrastructure/config')
  const graph = await loadSchemaGraphFromFile(configPath)
  const { name } = graph.config as { readonly name?: unknown }
  return {
    name: typeof name === 'string' && name.length > 0 ? name : undefined,
    files: [...new Set(graph.files)],
    sharedFolders: (graph.sharedFolders ?? []).map(({ label, root }) => ({ label, root })),
  }
}

/** What starts another program, which is never one of `project`. */
const programsFor = (project: string) =>
  ({
    findProgram: (name) => Effect.sync(() => findProgram(name, project).kind),
    postgresAddressProblem: (databaseUrl) => Effect.sync(() => addressProblem(databaseUrl)),
    postgresNames: (databaseUrl) => Effect.sync(() => openedPostgresNames(databaseUrl)),
    psqlAbility: (timeoutMs) =>
      // effect-promise: total -- readPsqlAbility answers `no-answer` for every failure
      Effect.promise((signal) =>
        readPsqlAbility(project, AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]))
      ),
    dumpPostgresToFile: (databaseUrl, path) =>
      attemptOn(databaseUrl, 'dump the PostgreSQL database with pg_dump', () =>
        dumpPostgres({ databaseUrl, project }, path)
      ),
    startPostgresReplay: (databaseUrl, dump, replace) =>
      Effect.sync(() => {
        const replay = startReplay({ databaseUrl, project }, dump, replace)
        return {
          // effect-promise: total -- startReplay answers `stopped` for every failure
          ended: Effect.promise(() => replay.ended),
          stop: Effect.sync(replay.stop),
        }
      }),
    buildSchema: (request) => buildSchemaInChild(request, project),
  }) satisfies Partial<BackupWorkspace['Service']>

/**
 * The filesystem, SQLite, PostgreSQL-client and tar implementation of the
 * backup port. Nothing here leaves the machine except the PostgreSQL client
 * tools' own connection to the database Sovrium opens.
 *
 * `project` is the folder the command restores into, or reads its config from: no
 * program is started from it.
 */
export const backupWorkspaceFor = (project: string) =>
  Layer.succeed(BackupWorkspace, { ...withoutPrograms, ...programsFor(project) })

const withoutPrograms: Omit<BackupWorkspace['Service'], keyof ReturnType<typeof programsFor>> = {
  loadConfigGraph: (configPath: string) =>
    attempt(`read the config ${configPath}`, () => loadGraph(configPath)),
  readFileIfExists: (path: string) => attempt(`read ${path}`, () => readIfExists(path)),
  listFiles: (directory: string) => attempt(`list ${directory}`, () => listFilesOrNone(directory)),
  listContentDirFiles: (directory: string, include: string | undefined) =>
    attempt(`list ${directory}`, () => contentDirFilesOrNone(directory, include)),
  realPath: (path: string) => attempt(`resolve ${path}`, () => realPathIfExists(path)),
  placesWithin: (folder: string, inner: string) =>
    attempt(`compare ${folder} with ${inner}`, () => placesWithin(folder, inner)),
  serverPlacesIn: (project, paths, files) =>
    attempt(`read ${project}`, () => serverPlacesIn(project, paths, files)),
  isPageContent: (projectDir: string, path: string, env) =>
    attempt(`resolve ${path}`, async () => (await heldWithin(projectDir, path, env)) === undefined),
  isDirectoryOccupied: (directory: string) =>
    attempt(`list ${directory}`, () =>
      readdir(directory).then(
        (entries) => entries.some((name) => !isEnvironmentFileName(name)),
        (cause: unknown) => {
          if (isMissing(cause)) return false
          throw cause
        }
      )
    ),
  pathExists: (path: string) =>
    attempt(`read ${path}`, () =>
      lstat(path).then(
        () => true,
        (cause: unknown) => {
          if (isMissing(cause)) return false
          throw cause
        }
      )
    ),
  snapshotSqlite: (databasePath: string) =>
    attempt(`copy the SQLite database ${databasePath}`, () => snapshot(databasePath)),
  settleSqliteBackupUploads: (database, uploads) =>
    Effect.try({
      try: () => {
        const settled = settleSqliteBackupUploads(database, uploads.archivedKeys, uploads.folder)
        return { ...pickPlan(settled.plan), database: settled.database }
      },
      catch: (cause) => new BackupIoError({ action: "read the backup's SQLite database", cause }),
    }),
  settlePostgresRestoredUploads: (databaseUrl, uploads) =>
    attemptOn(databaseUrl, 'read the restored PostgreSQL database', () =>
      withShortLivedPostgres(
        databaseUrl,
        (sql) => settlePostgresRestoredUploads(sql, uploads.archivedKeys, uploads.folder),
        { connectionTimeout: 10 }
      ).then(pickPlan)
    ),
  countCatalogueFiles: (database) =>
    database.dialect === 'sqlite'
      ? Effect.try({
          try: () => countSqliteCatalogue(database.path),
          catch: (cause) => new BackupIoError({ action: 'count the stored files', cause }),
        })
      : attemptOn(database.url, 'count the stored files', () =>
          countPostgresCatalogue(database.url)
        ),
  sha256: (bytes: Uint8Array) =>
    Effect.sync(() => new Bun.CryptoHasher('sha256').update(bytes).digest('hex')),
  sha256File: (path: string) => attempt(`hash ${path}`, () => sha256OfFile(path)),
  writeArchive: (path: string, entries: ReadonlyMap<string, BackupArchiveEntry>) =>
    attempt(`write ${path}`, () => writeArchiveAtomically(path, entries)),
  readArchive: (path: string) => attempt(`read ${path}`, () => readArchiveEntries(path)),
  writeFile: (path: string, bytes: Uint8Array, mode?: number) =>
    attempt(`write ${path}`, () => writeOne(path, bytes, mode)),
  removePath: (path: string) =>
    attempt(`remove ${path}`, () => rm(path, { recursive: true, force: true })),
  writeStoreMark: (folder: string, store: string) =>
    attempt(`write the store mark of ${folder}`, async () => {
      const written = await writeLocalMark(folder, store)
      if (written.kind !== 'mark' || written.identity !== store) {
        throw new Error(`${folder} already keeps the mark of another store`)
      }
    }),
  createPrivateDirectory: attempt('create a private temporary directory', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'sovrium-restore-'))
    await chmod(directory, 0o700)
    return directory
  }),
  createScratchDirectory: (parent: string) =>
    attempt(`create a private directory in ${parent}`, () => scratchDirectoryIn(parent)),
  inspectPostgresTarget: (databaseUrl: string) =>
    // effect-promise: total -- inspectPostgresTarget catches every failure into `reachable: false`
    Effect.promise(() => inspectPostgresTarget(databaseUrl)),
  copySqliteToPostgres: copyRows,
  dropCreatedObjects: (
    databaseUrl: string,
    preExistingSchemas: readonly string[],
    preExistingRoutines: readonly string[]
  ) =>
    attemptOn(databaseUrl, 'empty the PostgreSQL database again', () =>
      dropRestoredObjects(databaseUrl, preExistingSchemas, preExistingRoutines)
    ),
  isServerRunning: (lockDirectory: string) =>
    attempt(`read the lock in ${lockDirectory}`, () => lockedByLiveServer(lockDirectory)),
}
