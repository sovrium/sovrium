/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The records an app holds, counted in the database the app runs on: the one
 * `DATABASE_URL` names as the app would read it (its environment, then the
 * project's `.env.local` and `.env`), else the app's own SQLite file in its data folder.
 *
 * A change that would open records to more people, or delete some, is asked
 * about with these counts. Part of the CLI's database seam (`app-prelude*`):
 * the reading itself is the engine's read-only adapter, which never creates a
 * database and writes nothing. A count that cannot be made is `null`; so is
 * every count when the database these settings name does not exist while an
 * instance of the app is running: it runs on another database than the one
 * named here, so the records are an unknown number, never none.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { Effect } from 'effect'
import { defaultLockDir } from '@/domain/models/process-env/data-dir'
import {
  parseDatabaseDialectConfig,
  type DatabaseDialectConfig,
} from '@/domain/models/process-env/database/database-dialect'
import {
  countLiveRecords,
  type RecordCount,
  type RecordCountTarget,
} from '@/infrastructure/database/live-record-counts'
import { logWarning } from '@/infrastructure/logging/logger'
import { isProcessRunning, readLockFile } from '@/infrastructure/server/lock-file'

export type { RecordCount, RecordCountTarget } from '@/infrastructure/database/live-record-counts'

type Env = Readonly<Record<string, string | undefined>>

/** The project's `.env.local` variables over its `.env` ones, as the runtime reads them; none of a file it cannot read. */
const dotenvOf = async (projectDir: string): Promise<Env> => {
  const [shared, local] = await Promise.all(
    ['.env', '.env.local'].map(async (name) =>
      parseEnv(
        await Bun.file(join(projectDir, name))
          .text()
          .catch(() => '')
      )
    )
  )
  return { ...shared, ...local }
}

/** The folders of an app its environment names; empty is not set, as everywhere they are read. */
const FOLDER_KEYS = ['SOVRIUM_DATA_DIR', 'SOVRIUM_LOCK_DIR'] as const

/** A `.env` value with the `$NAME` and `${NAME}` it holds filled in, as the runtime fills them. */
export const filledIn = (value: string, from: Env): string =>
  value.replace(/\$(?:\{(\w+)\}|(\w+))/g, (_, braced?: string, bare?: string) => {
    return from[braced ?? bare ?? ''] ?? ''
  })

/**
 * The environment the app in `projectDir` runs in: its `.env` files under the
 * environment given (which wins, as at start), placed in that project. It names
 * the app's database and its folders, wherever the caller was started from.
 */
export const appDatabaseEnv = async (projectDir: string, env: Env): Promise<Env> => {
  const written = await dotenvOf(projectDir)
  const merged: Env = { ...written, ...env, SOVRIUM_PROJECT_DIR: projectDir }
  const folders = FOLDER_KEYS.map((key) => [
    key,
    env[key] || filledIn(written[key] ?? '', merged) || undefined,
  ])
  return { ...merged, ...Object.fromEntries(folders) }
}

/** A project in the environment its app runs in ({@link appDatabaseEnv}), over the process's when it names none. */
export const inAppEnv = async <
  C extends { readonly projectDir: string; readonly env?: Env | undefined },
>(
  context: C
): Promise<C & { readonly env: Env }> => ({
  ...context,
  env: await appDatabaseEnv(context.projectDir, context.env ?? process.env),
})

/** Whether an instance of the app runs now, by the lock file it keeps in its project. */
const instanceRuns = async (appEnv: Env): Promise<boolean> => {
  const lock = await readLockFile(appEnv['SOVRIUM_LOCK_DIR'] || defaultLockDir(appEnv))
  return lock !== undefined && isProcessRunning(lock.pid)
}

/** Whether the settings name a SQLite file that does not exist. */
const namesNoDatabase = (config: DatabaseDialectConfig): boolean =>
  config.dialect === 'sqlite' && config.path !== ':memory:' && !existsSync(config.path)

/**
 * The count of each target in the app's database, in order; `null` where it
 * could not be counted, including a `DATABASE_URL` that names no database.
 */
export const countAppRecords = async (
  projectDir: string,
  env: Env,
  targets: readonly RecordCountTarget[]
): Promise<readonly RecordCount[]> => {
  if (targets.length === 0) return []
  const appEnv = await appDatabaseEnv(projectDir, env)
  const config = (() => {
    try {
      return parseDatabaseDialectConfig(appEnv)
    } catch {
      logWarning('The app names a database Sovrium cannot read; its records are an unknown number')
      return undefined
    }
  })()
  if (config === undefined) return targets.map(() => null)
  if (namesNoDatabase(config) && (await instanceRuns(appEnv))) return targets.map(() => null)
  // Awaited by the guarded writer and the builder, which are no commands: the run stays here.
  return Effect.runPromise(countLiveRecords(config, targets))
}
