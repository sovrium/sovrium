/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The project's passwords and keys: the values `sovrium secret set` keeps for
 * the variables an app declares under `env:`, read by the app started from
 * that project.
 *
 * Kept in `.sovrium/secrets.json` beside the config, readable by its owner
 * alone (mode 600), in a folder whose own `.gitignore` ignores everything in
 * it: no file git would keep ever holds a value, whether or not the project
 * has a `.gitignore` of its own. A value is never printed and never logged.
 *
 * At start, a variable the environment already sets wins over the store, as a
 * deployment's environment wins over a project's `.env`.
 */

import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { parseJsonOr } from '@/domain/kernel/format/json-text'

/** The folder beside the config that holds what git never keeps. */
const PRIVATE_DIR = '.sovrium'

/** The store's file name inside it. */
const STORE_FILE = 'secrets.json'

/** The store of the project in `projectDir`. */
export const secretStorePath = (projectDir: string): string =>
  join(projectDir, PRIVATE_DIR, STORE_FILE)

type Secrets = Readonly<Record<string, string>>

const isSecrets = (value: unknown): value is Secrets =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  Object.values(value).every((entry) => typeof entry === 'string')

/** The values kept for `projectDir`; none when it keeps none or its store cannot be read. */
export const readSecretStore = async (projectDir: string): Promise<Secrets> => {
  const text = await readFile(secretStorePath(projectDir), 'utf-8').catch(() => undefined)
  if (text === undefined) return {}
  const parsed = parseJsonOr(text, {})
  return isSecrets(parsed) ? parsed : {}
}

/**
 * Keep `secrets` for `projectDir`, replacing what was kept: written beside the
 * store, closed to anyone but its owner, then renamed over it. An empty store
 * is removed.
 */
export const writeSecretStore = async (projectDir: string, secrets: Secrets): Promise<void> => {
  const path = secretStorePath(projectDir)
  const folder = dirname(path)
  await mkdir(folder, { recursive: true, mode: 0o700 })
  // Ignores the folder's whole content, itself included: nothing in it is ever committed.
  await writeFile(join(folder, '.gitignore'), '*\n', { flag: 'wx' }).catch(() => undefined)
  if (Object.keys(secrets).length === 0) {
    await rm(path, { force: true })
    return
  }
  const pending = `${path}.${String(process.pid)}.tmp`
  await writeFile(pending, `${JSON.stringify(secrets, undefined, 2)}\n`, { mode: 0o600 })
  await chmod(pending, 0o600)
  await rename(pending, path)
}

/**
 * Put the project's kept values into the environment of the app starting from
 * `configFile`, where the environment does not already set them.
 */
export const loadProjectSecrets = async (configFile: string): Promise<void> => {
  const secrets = await readSecretStore(dirname(configFile))
  Object.entries(secrets)
    .filter(([name]) => process.env[name] === undefined || process.env[name] === '')
    .forEach(([name, value]) => {
      process.env[name] = value
    })
}
