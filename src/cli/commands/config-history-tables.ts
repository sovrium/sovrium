/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The configs of the versions a project saved. Their kinds of thing are read so
 * that what is added to its app takes no name nor number one of them had, whether
 * the app's database can be read or not (`added-identity-service.ts`); and they
 * stand for what the database last took when it cannot be read
 * (`last-taken-service.ts`).
 *
 * A version that cannot be read is left out, said once with how many there are,
 * and so is a TypeScript one, which is never run to be read; the others still
 * count, and so does the latest one's name.
 */

import { tablesOfConfig } from '@/domain/models/app/tables/last-taken-service'
import { logWarning } from '@/infrastructure/logging/logger'
import { readKeptVersions, type KeptVersion } from './config-history-store'
import { isTypeScriptRoot } from './history-text-diff'
import { readVersionConfig } from './history-version-config'
import type { SavedVersions } from '@/domain/models/app/tables/added-identity-service'

/** The config of one version, as parsed; `unread` for one that cannot be read. */
const configOf = async (version: KeptVersion): Promise<{ readonly config: unknown } | 'unread'> => {
  if (version.root === undefined || isTypeScriptRoot(version.root)) return { config: undefined }
  try {
    return { config: await readVersionConfig(version) }
  } catch {
    return 'unread'
  }
}

/** The configs of the versions kept in `dir`, as parsed, newest first, and the latest one's name. */
const readConfigs = async (dir: string) => {
  const kept = await readKeptVersions(dir)
  // Two versions of one hash hold the same files: one reading answers for both.
  const distinct = [...new Map(kept.map((version) => [version.hash, version])).values()]
  const read = await Promise.all(distinct.map(configOf))
  const unread = read.filter((one) => one === 'unread').length
  if (unread > 0)
    logWarning(
      unread === 1
        ? 'One saved version of the app could not be read; what it held is unknown'
        : `${String(unread)} saved versions of the app could not be read; what they held is unknown`
    )
  return {
    configs: read.flatMap((one) => (one === 'unread' ? [] : [one.config])),
    latest: kept[0]?.name,
  }
}

/** What the versions kept in `dir` hold; nothing when it keeps none. */
export const readSavedVersions = async (dir: string): Promise<SavedVersions | undefined> => {
  const { configs, latest } = await readConfigs(dir)
  return latest === undefined ? undefined : { versions: configs.map(tablesOfConfig), latest }
}

/** The config of each version kept in `dir`, as parsed, newest first. */
export const readSavedConfigs = async (dir: string): Promise<readonly unknown[]> =>
  (await readConfigs(dir)).configs
