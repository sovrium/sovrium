/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The config a kept version holds, read from the version alone: every `$ref` is
 * resolved among its own files, `$env` references are left as written, and
 * nothing is run. For YAML and JSON versions; a TypeScript one is never loaded.
 */

import { join, resolve } from 'node:path'
import { lazyImportSchema } from '@/cli/runtime/lazy-modules'
import { readRegularFile } from './config-history-copy'
import { livePathOf, versionListedFolders } from './history-shared-files'
import type { KeptVersion } from './config-history-store'

/**
 * The stand-in bytes of a version's files: every `$ref` is read from what was
 * read here (regular files only), and a path the version holds no plain file at
 * reads as empty, so the loader never opens anything itself.
 */
const versionOverlay = async (version: KeptVersion, placed: Placement) => {
  const texts = new Map(
    await Promise.all(
      version.files.map(async (file) => {
        const bytes = await readRegularFile(join(version.directory, file))
        return [placed.pathOf(file), Buffer.from(bytes ?? []).toString('utf-8')] as const
      })
    )
  )
  // Every path is answered here, so the loader never reads the disk: a path the
  // version holds no plain file at, one outside it included, reads as empty.
  return (absolutePath: string): string => texts.get(absolutePath) ?? ''
}

/** Where a version's files stand while it is read, and its root among them. */
interface Placement {
  readonly rootFile: string
  readonly pathOf: (file: string) => string
}

/**
 * A version is read from its own folder. One whose root lists shared folders
 * is read at the project's paths instead, each shared copy standing at its
 * folder's place, since the listed folders are judged where they live.
 */
const versionPlacement = async (version: KeptVersion, root: string): Promise<Placement> => {
  const folders = await versionListedFolders(version.directory, root)
  const { project } = version
  if (folders.length === 0 || project === undefined) {
    return {
      rootFile: join(version.directory, root),
      pathOf: (file) => resolve(version.directory, file),
    }
  }
  return { rootFile: join(project, root), pathOf: (file) => livePathOf(folders, project, file) }
}

/** The config of a YAML or JSON version. Rejects when it holds none that loads. */
export const readVersionConfig = async (version: KeptVersion): Promise<unknown> => {
  if (version.root === undefined) throw new Error('it holds no root config file')
  const { loadSchemaGraphFromFile } = await lazyImportSchema()
  const placed = await versionPlacement(version, version.root)
  const loaded = await loadSchemaGraphFromFile(placed.rootFile, {
    readFile: await versionOverlay(version, placed),
  })
  return loaded.config
}
