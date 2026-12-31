/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where the settings of a server put its own files: what a project made from
 * somebody else's files never gets there.
 *
 * Read from the environment the command runs in and from the environment files
 * the project folder already holds, since a server started there reads them.
 * Each is looked at on its own: which one would win depends on how that server
 * is started. A relative value counts from the folder the command runs in and
 * from the project, so both places are named. A value no server could start with
 * names no place.
 */

import { readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { filledIn } from '@/cli/commands/app-prelude-record-counts'
import { isEnvironmentFileName } from '@/domain/kernel/identity/environment-file'
import { sqliteFileOf } from '@/domain/models/process-env/database/database-dialect'
import { parseProjectDir } from '@/domain/models/process-env/desktop'
import type { ServerPlaces } from '@/domain/kernel/identity/left-out-path'

type Env = Readonly<Record<string, string | undefined>>

/** The variables of each environment file `project` holds; none for one that cannot be read. */
const environmentFilesOf = async (project: string, env: Env): Promise<readonly Env[]> => {
  const names = await readdir(project).catch(() => [])
  return Promise.all(
    names.filter(isEnvironmentFileName).map(async (name): Promise<Env> => {
      const written = parseEnv(
        await Bun.file(join(project, name))
          .text()
          .catch(() => '')
      )
      const all: Env = { ...written, ...env }
      return Object.fromEntries(
        Object.entries(written).map(([key, value]) => [key, filledIn(value ?? '', all)])
      )
    })
  )
}

/** The absolute places a server of `project` keeps its files in, each once. */
export const serverFilesOf = async (
  project: string,
  env: Env = process.env
): Promise<ServerPlaces> => {
  const settings = [env, ...(await environmentFilesOf(project, env))]
  const placesOf = (named: (from: Env) => string | undefined): readonly string[] => [
    ...new Set(
      settings.flatMap((from) => {
        const place = named(from) ?? ''
        return place === ''
          ? []
          : [resolve(project), resolve('.'), parseProjectDir(from)].map((base) =>
              resolve(base, place)
            )
      })
    ),
  ]
  return {
    dataFolders: placesOf((from) => from['SOVRIUM_DATA_DIR']),
    lockFolders: placesOf((from) => from['SOVRIUM_LOCK_DIR']),
    databases: placesOf((from) => sqliteFileOf(from['DATABASE_URL'] ?? '')),
    // The default one, `storage` in the data folder, is known by that name.
    uploadsFolders: placesOf((from) => from['STORAGE_LOCAL_DIRECTORY']),
  }
}
