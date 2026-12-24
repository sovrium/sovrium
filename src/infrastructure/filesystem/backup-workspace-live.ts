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
import {
  dropRestoredObjects,
  inspectPostgresTarget,
  withAppObjectsReplaced,
} from '@/infrastructure/database/postgres-restore-target'
import {
  settlePostgresRestoredUploads,
  settleSqliteBackupUploads,
  type RestoredUploadsPlan,
} from '@/infrastructure/database/restored-uploads'
import { listFilesBelow } from '@/infrastructure/filesystem/list-files-below'
import { PRIVATE_FILE_MODE } from '@/infrastructure/filesystem/private-modes'
import { heldWithin } from '@/infrastructure/filesystem/project-files'
import { scanContentDirFiles } from '@/infrastructure/markdown/content-dir-enumerator'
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

/** Run a PostgreSQL client tool to completion, refusing on a non-zero exit. */
const runClientTool = async (
  argv: readonly string[],
  stdin: Uint8Array | undefined
): Promise<Uint8Array> => {
  const child = Bun.spawn([...argv], {
    stdin: stdin === undefined ? 'ignore' : new Blob([new Uint8Array(stdin)]),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [output, errors, exitCode] = await Promise.all([
    new Response(child.stdout).arrayBuffer(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  if (exitCode !== 0) {
    throw new Error(`${argv[0]} exited with code ${exitCode}: ${errors.trim()}`)
  }
  return new Uint8Array(output)
}

/**
 * Run a PostgreSQL client tool with its output sent straight to a new file at
 * `path`, readable by its owner only and created exclusively: the operating
 * system writes the bytes, so none of them pass through this process. Resolves
 * with the file's size; a non-zero exit removes the file and refuses with what
 * the tool reported.
 */
export const runClientToolToFile = async (
  argv: readonly string[],
  path: string
): Promise<number> => {
  const handle = await open(path, 'wx', PRIVATE_FILE_MODE)
  try {
    const child = Bun.spawn([...argv], { stdin: 'ignore', stdout: handle.fd, stderr: 'pipe' })
    const [errors, exitCode] = await Promise.all([new Response(child.stderr).text(), child.exited])
    if (exitCode !== 0) {
      throw new Error(`${argv[0]} exited with code ${exitCode}: ${errors.trim()}`)
    }
    await handle.close()
    return (await stat(path)).size
  } catch (cause) {
    await handle.close().catch(() => undefined)
    await rm(path, { force: true })
    throw cause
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

/**
 * The filesystem, SQLite, PostgreSQL-client and tar implementation of the
 * backup port. Nothing here leaves the machine except the PostgreSQL client
 * tools' own connection to the database `DATABASE_URL` names.
 */
export const BackupWorkspaceLive = Layer.succeed(BackupWorkspace, {
  loadConfigGraph: (configPath: string) =>
    attempt(`read the config ${configPath}`, () => loadGraph(configPath)),
  readFileIfExists: (path: string) => attempt(`read ${path}`, () => readIfExists(path)),
  listFiles: (directory: string) => attempt(`list ${directory}`, () => listFilesOrNone(directory)),
  listContentDirFiles: (directory: string, include: string | undefined) =>
    attempt(`list ${directory}`, () => contentDirFilesOrNone(directory, include)),
  realPath: (path: string) => attempt(`resolve ${path}`, () => realPathIfExists(path)),
  isPageContent: (projectDir: string, path: string, env) =>
    attempt(`resolve ${path}`, async () => (await heldWithin(projectDir, path, env)) === undefined),
  isDirectoryOccupied: (directory: string) =>
    attempt(`list ${directory}`, () =>
      readdir(directory).then(
        (entries) => entries.length > 0,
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
  hasExecutable: (name: string) => Effect.sync(() => Bun.which(name) !== null),
  dumpPostgresToFile: (databaseUrl: string, path: string) =>
    attempt('dump the PostgreSQL database with pg_dump', () =>
      runClientToolToFile(
        ['pg_dump', '--no-owner', '--no-privileges', '--format=plain', `--dbname=${databaseUrl}`],
        path
      )
    ),
  restorePostgres: (databaseUrl: string, dump: Uint8Array, replace: boolean) =>
    attempt('replay the PostgreSQL dump with psql', () =>
      runClientTool(
        [
          'psql',
          '--quiet',
          '--single-transaction',
          '--set=ON_ERROR_STOP=1',
          `--dbname=${databaseUrl}`,
        ],
        replace ? withAppObjectsReplaced(dump) : dump
      ).then(() => undefined)
    ),
  settleSqliteBackupUploads: (database, uploads) =>
    Effect.try({
      try: () => {
        const settled = settleSqliteBackupUploads(database, uploads.archivedKeys, uploads.folder)
        return { ...pickPlan(settled.plan), database: settled.database }
      },
      catch: (cause) => new BackupIoError({ action: "read the backup's SQLite database", cause }),
    }),
  settlePostgresRestoredUploads: (databaseUrl, uploads) =>
    attempt('read the restored PostgreSQL database', () =>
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
      : attempt('count the stored files', () => countPostgresCatalogue(database.url)),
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
  buildSchema: buildSchemaInChild,
  copySqliteToPostgres: copyRows,
  dropCreatedObjects: (
    databaseUrl: string,
    preExistingSchemas: readonly string[],
    preExistingRoutines: readonly string[]
  ) =>
    attempt('empty the PostgreSQL database again', () =>
      dropRestoredObjects(databaseUrl, preExistingSchemas, preExistingRoutines)
    ),
  isServerRunning: (lockDirectory: string) =>
    attempt(`read the lock in ${lockDirectory}`, () => lockedByLiveServer(lockDirectory)),
})
