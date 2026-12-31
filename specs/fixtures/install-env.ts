/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The environment a CLI verb needs to work on the SAME install a test server
 * runs on: its database, its data directory and its storage.
 *
 * Storage is part of it because an uploaded file's bytes are deleted, or read,
 * on the store that holds them. A verb started without the server's settings
 * works on the default store: `sovrium organizations erase` then removes the
 * file's row, leaves its bytes, and keeps the delete owed on the other store,
 * under a key holding the file's own name (`system.owed_object_deletes`).
 */

import type { StartedServer } from './types'

type Settings = Readonly<Record<string, string>>

const STORAGE_PREFIX = 'STORAGE_'

/**
 * The storage settings a server boots with: the fixture's store unless the boot
 * left it out, then whatever the spec's own `env` says, which wins.
 */
export const storageSettingsOf = (
  fixtureStore: Settings | undefined,
  env: Settings | undefined
): Settings => ({
  ...fixtureStore,
  ...Object.fromEntries(
    Object.entries(env ?? {}).filter(([name]) => name.startsWith(STORAGE_PREFIX))
  ),
})

/** What to hand a CLI verb so that it works on `server`'s install. */
export const installEnvOf = ({
  databaseUrl,
  dataDir,
  storageEnv,
}: Pick<StartedServer, 'databaseUrl' | 'dataDir' | 'storageEnv'>): Record<string, string> => ({
  ...(databaseUrl === undefined ? {} : { DATABASE_URL: databaseUrl }),
  ...(dataDir === undefined ? {} : { SOVRIUM_DATA_DIR: dataDir }),
  ...storageEnv,
})
