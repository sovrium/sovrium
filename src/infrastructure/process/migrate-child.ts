/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { isBunfsPath } from './package-paths'
import { startedEnvironment, type StartedFor } from './started-program'

/**
 * Build a database's schema by running `sovrium migrate` in a child process of
 * this same program.
 *
 * ### Why a child and not a function call
 *
 * The database layer is process-wide and dialect-locked: the dialect is read
 * from `DATABASE_URL` once, cached, and every repository, the migrator and the
 * shared connection follow it. A SQLite → PostgreSQL restore needs BOTH
 * schemas built in one command — the backup's SQLite copy brought forward, then
 * the PostgreSQL target — and switching dialect inside one process would mean
 * resetting state nothing was written to reset. A child per database gets each
 * build exactly as `sovrium migrate` builds it, migrations then config tables,
 * with nothing shared.
 *
 * The child is the running program itself: `process.execPath` is the compiled
 * binary, or `bun` followed by the entry script when running from source (the
 * rule `sovrium restart` follows).
 */

/** Ten minutes: a large SQLite copy brought forward rebuilds tables in place. */
const MIGRATE_TIMEOUT_MS = 10 * 60 * 1000

/**
 * One schema build: which database, which config, and where the child keeps its
 * own files. The config is given by its path: the child never starts in its
 * folder, which holds whatever the backup's project held.
 */
export interface MigrateChildRequest {
  /** `file:<path>` for SQLite, the whole address of the PostgreSQL database otherwise. */
  readonly databaseUrl: string
  readonly configPath: string
  /** A private scratch directory: the child's data directory, and the folder it starts in. */
  readonly dataDirectory: string
  /** The folder of the project the restore writes: no program of its own is started. */
  readonly project: string
}

/** How the child ended: `ok`, or its combined output for the operator. */
export type MigrateChildOutcome =
  { readonly ok: true } | { readonly ok: false; readonly output: string }

/**
 * The child's temporary directory: inside its data directory, and so inside the
 * restore's scratch directory, which is removed in every outcome.
 *
 * The compiled binary unpacks its embedded migrations into a temporary folder
 * and removes it when the build ends. A child stopped part-way — the restore
 * interrupted, or the build timing out — is ended by a signal before that
 * removal runs, and a folder under the operator's own `TMPDIR` stayed there for
 * good. Kept inside the scratch directory, it goes with it.
 */
export const migrateChildTemporaryDirectory = (dataDirectory: string): string =>
  join(dataDirectory, 'tmp')

/** What the child is started for, and the settings the build gives it over its list's. */
export const migrateChildStart = ({
  databaseUrl,
  dataDirectory,
  project,
}: Omit<MigrateChildRequest, 'configPath'>): StartedFor => ({
  project,
  own: {
    DATABASE_URL: databaseUrl,
    SOVRIUM_DATA_DIR: dataDirectory,
    SOVRIUM_LOCK_DIR: dataDirectory,
    TMPDIR: migrateChildTemporaryDirectory(dataDirectory),
    NO_COLOR: '1',
  },
})

/** A running schema build: the child process, and how it will end. */
export interface MigrateChild {
  readonly process: ReturnType<typeof Bun.spawn>
  readonly outcome: Promise<MigrateChildOutcome>
}

/**
 * Start `sovrium migrate <config>` against one database. The caller owns the
 * child: `stopMigrateChild` ends it and waits, for an interrupted restore.
 */
export const startMigrateChild = (request: MigrateChildRequest): MigrateChild => {
  const entry = process.argv[1]
  const viaScript = entry !== undefined && !isBunfsPath(entry)
  mkdirSync(migrateChildTemporaryDirectory(request.dataDirectory), {
    recursive: true,
    mode: 0o700,
  })
  const child = Bun.spawn(
    [process.execPath, ...(viaScript ? [entry] : []), 'migrate', request.configPath],
    {
      cwd: request.dataDirectory,
      env: startedEnvironment('sovrium-migrate', migrateChildStart(request)),
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: MIGRATE_TIMEOUT_MS,
    }
  )
  const outcome = Promise.all([
    new Response(child.stdout as ReadableStream).text(),
    new Response(child.stderr as ReadableStream).text(),
    child.exited,
  ]).then(([stdout, stderr, exitCode]): MigrateChildOutcome =>
    exitCode === 0 ? { ok: true } : { ok: false, output: `${stderr}\n${stdout}`.trim() }
  )
  return { process: child, outcome }
}

/**
 * End a child that is still running and wait until it has exited, so nothing
 * it holds (a lock on the database being emptied) outlives it.
 *
 * @total
 */
export const stopMigrateChild = async (child: MigrateChild): Promise<void> => {
  if (child.process.exitCode === null && child.process.signalCode === null) {
    child.process.kill('SIGTERM')
  }
  await child.process.exited
}
