/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Landing read - Infrastructure Layer
 *
 * Reads a config file at the real path it was judged by, so the bytes read are
 * those of the file judged.
 */

import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { resolve } from 'node:path'
import { isPathWithin, parseProjectDirJail } from '@/domain/models/process-env/desktop'
import { landingPathOf } from './shared-folders'

/**
 * A config file named inside the declared project folder that really lands
 * outside it.
 *
 * @public
 */
export class ConfigFileOutsideProjectError extends Error {
  override readonly name = 'ConfigFileOutsideProjectError'
}

/**
 * The real path a ROOT config file is read from, judged against the declared
 * project folder before anything is opened.
 *
 * A config named inside the project folder (by `SOVRIUM_CONFIG_FILE`, by
 * discovery, or by a path that happens to sit there) must really land inside
 * it, as every `$ref` of its graph must. A config named OUTSIDE the folder (a
 * positional path elsewhere, which wins over the folder) is read where it is.
 * "Inside" accepts the folder under its declared name and under its real path,
 * since the engine runs in the folder and may name a file by either.
 *
 * @throws ConfigFileOutsideProjectError when a config named inside lands outside
 * @public
 */
export const rootConfigLanding = async (
  filePath: string,
  env: Readonly<Record<string, string | undefined>>
): Promise<string> => {
  const absolutePath = resolve(filePath)
  const landing = await landingPathOf(absolutePath)
  const root = parseProjectDirJail(env)
  if (root === undefined) return landing
  const realRoot = await landingPathOf(root)
  const namedInside = isPathWithin(root, absolutePath) || isPathWithin(realRoot, absolutePath)
  if (!namedInside || isPathWithin(realRoot, landing)) return landing
  throw new ConfigFileOutsideProjectError(
    `Config file resolves outside the project directory: ${absolutePath}\n` +
      `The project directory is ${root}, and the whole config graph must stay inside it.`
  )
}

/**
 * The text of a ROOT config file, judged by {@link rootConfigLanding} and read
 * at its landing; `undefined` when nothing is there.
 *
 * @throws ConfigFileOutsideProjectError when a config named inside lands outside
 * @public
 */
export const readRootConfig = async (
  filePath: string,
  env: Readonly<Record<string, string | undefined>>
): Promise<string | undefined> => readLanding(await rootConfigLanding(filePath, env), filePath)

/**
 * The root config file alone, absolute, when {@link rootConfigLanding} accepts
 * it; none when it lands outside the declared project folder.
 *
 * @public
 */
export const rootConfigAlone = async (
  filePath: string,
  env: Readonly<Record<string, string | undefined>>
): Promise<ReadonlyArray<string>> =>
  rootConfigLanding(filePath, env).then(
    () => [resolve(filePath)],
    () => []
  )

/** What opening a file that is not there answers: the path names nothing (yet). */
const ABSENT_CODES: ReadonlySet<string> = new Set(['ENOENT', 'ENOTDIR', 'ELOOP'])

const codeOf = (error: unknown): string | undefined => {
  const { code } = (error ?? {}) as { readonly code?: unknown }
  return typeof code === 'string' ? code : undefined
}

/** A folder where a file was expected, named as the config wrote it. */
const refuseFolder =
  (named: string) =>
  (error: unknown): never => {
    if (codeOf(error) === 'EISDIR') {
      throw new Error(`${named} is a folder, not a file`, { cause: error })
    }
    throw error
  }

/**
 * The text at `landing`, the real path a config file was judged by, or
 * `undefined` when nothing is there. The last step is opened without following
 * a link, so the file read is the file judged: a link put in its place after
 * the judgement is not followed. `named` is the path as the config wrote it,
 * for the one refusal this raises itself (a folder where a file was expected).
 *
 * @public
 */
export const readLanding = async (landing: string, named: string): Promise<string | undefined> => {
  const handle = await open(landing, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(
    (error: unknown) => {
      if (ABSENT_CODES.has(codeOf(error) ?? '')) return undefined
      return refuseFolder(named)(error)
    }
  )
  if (handle === undefined) return undefined
  return handle
    .readFile('utf8')
    .catch(refuseFolder(named))
    .finally(() => handle.close())
}
