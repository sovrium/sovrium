/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The files requests created in the project a config write is for: read from,
 * and kept in, the app's own config history (`config-history-made.ts`).
 */

import { dirname, relative, resolve } from 'node:path'
import { printJournalWarning } from '@/infrastructure/logging/cli-output'
import { inAppEnv } from './app-prelude-record-counts'
import { readMadeFiles, saveMadeFiles } from './config-history-made'
import { historyDir } from './config-snapshot-history'
import type { MadeFiles } from './config-history-versions'
import type { ConfigWriteContext } from './mcp-config-write'

const placesOf = async (context: Readonly<ConfigWriteContext>) => {
  const { env } = await inAppEnv(context)
  return { dir: historyDir(env), rootDir: dirname(resolve(context.configPath)) }
}

const renamed = (made: MadeFiles, pathOf: (path: string) => string): MadeFiles =>
  Object.fromEntries(Object.entries(made).map(([path, digest]) => [pathOf(path), digest]))

/** The files requests created in the project, by path from the root config's folder. */
export const madeFilesIn = async (context: Readonly<ConfigWriteContext>): Promise<MadeFiles> => {
  const { dir, rootDir } = await placesOf(context)
  return readMadeFiles(dir, rootDir)
}

/**
 * Keep `made` as the files requests created in the project. A record that
 * cannot be written stops no change: a going back then takes no file away.
 */
export const keepMadeFiles = async (
  context: Readonly<ConfigWriteContext>,
  made: MadeFiles
): Promise<void> => {
  const { dir, rootDir } = await placesOf(context)
  try {
    await saveMadeFiles(dir, rootDir, made)
  } catch (error) {
    printJournalWarning(
      'history',
      `Could not record the files this change creates, so going back will leave them in place.\n` +
        (error instanceof Error ? error.message : String(error))
    )
  }
}

/** The files requests created, by path in the project, as a request names its files. */
export const madeInProject = async (context: Readonly<ConfigWriteContext>): Promise<MadeFiles> =>
  renamed(await madeFilesIn(context), (path) =>
    relative(context.projectDir, resolve(dirname(context.configPath), path))
  )

/** A record by path in the project, by path from the root config's folder instead. */
export const fromRootFolder = (context: Readonly<ConfigWriteContext>, made: MadeFiles): MadeFiles =>
  renamed(made, (path) =>
    relative(dirname(resolve(context.configPath)), resolve(context.projectDir, path))
  )
