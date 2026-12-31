/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One root config per app: a start reads the first of
 * `DEFAULT_CONFIG_FILENAMES` it finds in the project folder, so a second file
 * of such a name beside the current root would decide which app runs without
 * changing the one the tools judge. No config write, and no going back, puts one
 * there, nor beside the app's own root when the project folder is above it.
 * The same name in any other folder is a partial like any other.
 *
 * A session keeps the root it started with. Once that file is gone (renamed,
 * most often), no write puts its name back: the app may have another root now.
 */

import { existsSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { DEFAULT_CONFIG_FILENAMES } from '@/domain/kernel/config-parsing/default-config-files'
import { landingPathOf } from '@/infrastructure/config/shared-folders'
import { namesComparedAt } from '@/infrastructure/filesystem/name-comparison'
import { isSameFile } from './mcp-config-write-target'
import type { LocatedTarget } from './mcp-config-write-guards'

/**
 * The file the app is most likely read from now that `root` is gone: one a start
 * finds beside it, by the first name it looks for.
 */
const rootBeside = (root: string): string | undefined =>
  DEFAULT_CONFIG_FILENAMES.map((name) => join(dirname(root), name)).find((path) => existsSync(path))

/**
 * Why `opened`, the file a write really opens, may not be written: it would be
 * a root config beside the one at `configPath`, or stand in for that one once
 * it is gone. Names are compared as the volume compares them.
 */
export const secondRootRefusal = async (
  configPath: string,
  opened: Readonly<LocatedTarget>
): Promise<string | undefined> => {
  const { projectDir, absolutePath, relativePath } = opened
  const folder = dirname(absolutePath)
  const [compared, root] = await Promise.all([
    namesComparedAt(folder),
    landingPathOf(resolve(configPath)),
  ])
  const isRoot = isSameFile(absolutePath, root, compared)
  const name = compared(basename(absolutePath))
  const isSecond =
    (folder === projectDir || folder === dirname(root)) &&
    DEFAULT_CONFIG_FILENAMES.some((rootName) => compared(rootName) === name)
  if (!isRoot && !isSecond) return undefined
  const current = relative(projectDir, root)
  if (!existsSync(root)) {
    const now = rootBeside(root)
    const gone = `Refused: ${current}, the file this session reads the app from, is no longer there`
    if (now !== undefined) {
      return (
        `${gone}, and ${relative(projectDir, now)} is beside it: an app has one root config. ` +
        `Restart the session to work on ${relative(projectDir, now)}. Nothing was written.`
      )
    }
    return (
      `${gone}. Restart the session to work on the app's root config as it is named now, or put ` +
      `${current} back yourself. Nothing was written.`
    )
  }
  if (isRoot) return undefined
  return (
    `Refused: ${relativePath} is a name a start reads the whole app from, and this app is read ` +
    `from ${current}. An app has one root config: write ${current}, or give the new file ` +
    `another name and point at it with a $ref.`
  )
}
