/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The project one listed app of the several-apps form is written through: its
 * folder as the jail and an environment derived from that folder alone.
 */

import type { ServedApp } from './mcp-apps-list'
import type { ConfigWriteContext } from './mcp-config-write'

/**
 * The variables that place a project's files. The process's own values name ONE
 * project, so none of them is passed to a call for an app: each app's are
 * derived from its folder alone.
 */
const PROJECT_PLACING_KEYS: ReadonlySet<string> = new Set([
  'SOVRIUM_PROJECT_DIR',
  'SOVRIUM_DATA_DIR',
  'SOVRIUM_LOCK_DIR',
  'SOVRIUM_CONFIG_FILE',
  'DATABASE_URL',
])

/**
 * The environment one call for one app runs in: the process's own, read and
 * never written, minus what places a project, plus the app's folder as its
 * project directory. A new object per call, so nothing outlives the call.
 */
const appEnvironment = (folder: string): Readonly<Record<string, string | undefined>> => ({
  ...Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !PROJECT_PLACING_KEYS.has(key))
  ),
  SOVRIUM_PROJECT_DIR: folder,
})

/** The project one listed app is written through: its folder as the jail, its own environment. */
export const writeContextOf = (
  app: Readonly<ServedApp>,
  configPath: string
): ConfigWriteContext => ({
  appName: app.appName ?? app.listed.id,
  projectDir: app.folder,
  configPath,
  env: appEnvironment(app.folder),
})
