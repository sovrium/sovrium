/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The records an app holds, counted in the database the app runs on: the one
 * `DATABASE_URL` names as the app would read it (its environment, then the
 * project's `.env.local` and `.env`, then those of the folder the command runs
 * in), else the app's own SQLite file in its data folder. A file is named from
 * the project's folder.
 *
 * A change that would open records to more people, or delete some, is asked
 * about with these counts. Part of the CLI's database seam (`app-prelude*`):
 * the reading itself is the engine's read-only adapter, which never creates a
 * database and writes nothing. A count that cannot be made is `null`; so is
 * every count when the database these settings name does not exist while an
 * instance of the app is running: it runs on another database than the one
 * named here, so the records are an unknown number, never none.
 */

import { isAbsolute, join, resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { Effect } from 'effect'
import { readAppParts } from '@/domain/models/app/edit-operation-app-parts-service'
import { defaultLockDir } from '@/domain/models/process-env/data-dir'
import {
  parseDatabaseDialectConfig,
  sqliteFileOf,
  type DatabaseDialectConfig,
} from '@/domain/models/process-env/database/database-dialect'
import { hasNoFileYet } from '@/infrastructure/database/live-database-read'
import { readLiveOwner } from '@/infrastructure/database/live-owner-address'
import {
  countLiveRecords,
  type RecordCount,
  type RecordCountTarget,
} from '@/infrastructure/database/live-record-counts'
import { logWarning } from '@/infrastructure/logging/logger'
import { isProcessRunning, readLockFile } from '@/infrastructure/server/lock-file'
import type { OwnerRead } from '@/domain/models/app/edit-operation-plan-service'

export type { RecordCount, RecordCountTarget } from '@/infrastructure/database/live-record-counts'
export { withinOneChange } from '@/infrastructure/database/unanswered-database'

type Env = Readonly<Record<string, string | undefined>>

/** The variables of each of the files `names` of `folder`, as the runtime reads them; none of a file it cannot read. */
const dotenvFiles = async (folder: string, names: readonly string[]): Promise<readonly Env[]> =>
  Promise.all(
    names.map(async (name) =>
      parseEnv(
        await Bun.file(join(folder, name))
          .text()
          .catch(() => '')
      )
    )
  )

/** The project's `.env.local` variables over its `.env` ones. */
const dotenvOf = async (projectDir: string): Promise<Env> => {
  const [shared, local] = await dotenvFiles(projectDir, ['.env', '.env.local'])
  return { ...shared, ...local }
}

/** The settings that place an app's database and folders; empty is not set, as everywhere they are read. */
const PLACE_KEYS = ['DATABASE_URL', 'SOVRIUM_DATA_DIR', 'SOVRIUM_LOCK_DIR'] as const

/** A `.env` value with the `$NAME` and `${NAME}` it holds filled in, as the runtime fills them. */
export const filledIn = (value: string, from: Env): string =>
  value.replace(/\$(?:\{(\w+)\}|(\w+))/g, (_, braced?: string, bare?: string) => {
    return from[braced ?? bare ?? ''] ?? ''
  })

/**
 * Whether a variable of `env` only repeats what the `.env` files of the folder
 * the command runs in write, when that is not the project's: the runtime loads
 * them before the command starts, whichever project it is about.
 */
const callersOwn = async (projectDir: string, env: Env): Promise<(key: string) => boolean> => {
  const folder = process.cwd()
  if (resolve(folder) === resolve(projectDir)) return () => false
  const mode = env['NODE_ENV'] || 'development'
  const files = await dotenvFiles(folder, ['.env', `.env.${mode}`, '.env.local'])
  return (key) =>
    files.some((file) => file[key] !== undefined && filledIn(file[key], env) === env[key])
}

/** A database address with the file it names, if any, placed from `folder`. */
const placedAddress = (address: string, folder: string): string => {
  const file = sqliteFileOf(address)
  return file === undefined || isAbsolute(file) ? address : `file:${resolve(folder, file)}`
}

/**
 * The environment the app in `projectDir` runs in: its `.env` files under the
 * environment given (which wins, as at start) but over the `.env` files of the
 * folder the command runs in, placed in that project. It names the app's
 * database and its folders, wherever the caller was started from.
 */
export const appDatabaseEnv = async (projectDir: string, env: Env): Promise<Env> => {
  const [written, isCallers] = await Promise.all([
    dotenvOf(projectDir),
    callersOwn(projectDir, env),
  ])
  const given: Env = Object.fromEntries(
    Object.entries(env).filter(([key]) => !written[key] || !isCallers(key))
  )
  const merged: Env = { ...written, ...given, SOVRIUM_PROJECT_DIR: projectDir }
  const places: Env = Object.fromEntries(
    PLACE_KEYS.map((key) => [key, given[key] || filledIn(written[key] ?? '', merged) || undefined])
  )
  const address = places['DATABASE_URL']
  if (address === undefined) return { ...merged, ...places }
  const from = given['DATABASE_URL'] && isCallers('DATABASE_URL') ? process.cwd() : projectDir
  return { ...merged, ...places, DATABASE_URL: placedAddress(address, from) }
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

/**
 * The database the settings of `appEnv` name; or `undefined` when they name none
 * Sovrium can read, `unread` logged, or one that does not exist while the app
 * runs: it then runs on another.
 */
export const knownDatabaseOf = async (
  appEnv: Env,
  unread: string
): Promise<DatabaseDialectConfig | undefined> => {
  const config = (() => {
    try {
      return parseDatabaseDialectConfig(appEnv)
    } catch {
      logWarning(unread)
      return undefined
    }
  })()
  if (config === undefined) return undefined
  return hasNoFileYet(config) && (await instanceRuns(appEnv)) ? undefined : config
}

/** What the log says of a database whose records cannot be counted. */
const RECORDS_UNREAD =
  'The app names a database Sovrium cannot read; its records are an unknown number'

/**
 * `targets` with the number each kind of thing has in the configuration
 * `parsed`: a name changed while the app is stopped is then known for one.
 */
export const withTableIds = (
  targets: readonly RecordCountTarget[],
  parsed: unknown
): readonly RecordCountTarget[] => {
  const ids = new Map(readAppParts(parsed).entities.map(({ name, id }) => [name, id] as const))
  return targets.map((target) =>
    'table' in target ? { ...target, tableId: ids.get(target.table) } : target
  )
}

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
  const config = await knownDatabaseOf(await appDatabaseEnv(projectDir, env), RECORDS_UNREAD)
  if (config === undefined) return targets.map(() => null)
  // Awaited by the guarded writer and the builder, which are no commands: the run stays here.
  return Effect.runPromise(countLiveRecords(config, targets))
}

/**
 * The owner of the app, its first administrator account, read in the app's
 * database; unknown when the settings name none that can be read.
 */
export const readAppOwner = async (projectDir: string, env: Env): Promise<OwnerRead> => {
  const config = await knownDatabaseOf(
    await appDatabaseEnv(projectDir, env),
    'The app names a database Sovrium cannot read; its owner is unknown'
  )
  // Awaited by the guarded writer, which is no command: the run stays here.
  return config === undefined ? { kind: 'unknown' } : Effect.runPromise(readLiveOwner(config))
}
