/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an app's database holds, read in the database the app runs on
 * (`app-prelude-record-counts.ts` says which one that is): its names, with those
 * the versions the project saved hold, for the edit operations and the import,
 * so that what they add takes one nothing had; and the tables it last took, which
 * a change is compared with before it is written, or those saved versions when it
 * cannot say. Part of the CLI's database seam
 * (`app-prelude*`): it never creates a database and writes nothing, whether the
 * app runs or not.
 */

import { Effect } from 'effect'
import { readStoredNames } from '@/infrastructure/database/live-stored-names'
import { readTakenTables } from '@/infrastructure/database/live-taken-schema'
import { appDatabaseEnv, knownDatabaseOf } from './app-prelude-record-counts'
import { readSavedConfigs, readSavedVersions } from './config-history-tables'
import { historyDir } from './config-snapshot-history'
import type { StoredNames } from '@/domain/models/app/tables/added-identity-service'
import type { LastTakenTables } from '@/domain/models/app/tables/last-taken-service'

/** The names the database of the app in `projectDir` holds, in the environment `env`. */
const namesInDatabase = async (
  projectDir: string,
  env: Readonly<Record<string, string | undefined>>
): Promise<StoredNames> => {
  const config = await knownDatabaseOf(
    await appDatabaseEnv(projectDir, env),
    'The app names a database Sovrium cannot read; the names it holds are unknown'
  )
  if (config === undefined) return { kind: 'unread' }
  // Awaited by the edit workspace and the import, which run no program here: the run stays here.
  return Effect.runPromise(readStoredNames(config))
}

/** The names held by the database of the app in `projectDir` and by the versions the project saved. */
export const readAppStoredNames = async (
  projectDir: string,
  env: Readonly<Record<string, string | undefined>>
): Promise<StoredNames> => {
  const [names, saved] = await Promise.all([
    namesInDatabase(projectDir, env),
    readSavedVersions(historyDir(await appDatabaseEnv(projectDir, env))),
  ])
  return saved === undefined ? names : { ...names, saved }
}

/**
 * The tables the database of the app in `projectDir` last took, or the versions
 * the project saved when it cannot be read.
 */
export const readAppTakenTables = async (
  projectDir: string,
  env: Readonly<Record<string, string | undefined>>
): Promise<LastTakenTables> => {
  const config = await knownDatabaseOf(
    await appDatabaseEnv(projectDir, env),
    'The app names a database Sovrium cannot read; the tables it last took are unknown'
  )
  // Awaited by the guarded writer, which is no command: the run stays here.
  const taken = config && (await Effect.runPromise(readTakenTables(config)))
  if (taken !== undefined && taken.kind !== 'unread') return taken
  const history = historyDir(await appDatabaseEnv(projectDir, env))
  return { kind: 'unread', versions: await readSavedConfigs(history) }
}
