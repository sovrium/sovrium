/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { dirname, isAbsolute, relative, sep } from 'node:path'
import { Effect } from 'effect'
import { BackupWorkspace } from '@/application/ports/services/backup-workspace'
import { SHARED_PREFIX } from './backup-manifest'

/** `a/b/c` regardless of the platform separator. */
export const toEntryPath = (path: string): string => path.split(sep).join('/')

/** `absolute` measured from `root`, or `undefined` when it is not inside it. */
const inside = (root: string, absolute: string): string | undefined => {
  const rel = relative(root, absolute)
  return rel === '' || rel.startsWith('..') || isAbsolute(rel) ? undefined : toEntryPath(rel)
}

/**
 * The listed folder holding a config file, and the file's path inside it. The
 * loader already refused any file outside the app and those folders, so this
 * only names where a file came from. Its real path is tried too: the folders
 * are recorded by real path.
 */
const sharedFolderHolding = (
  folders: readonly { readonly label: string; readonly root: string }[],
  file: string,
  real: string
): { readonly label: string; readonly rest: string } | undefined =>
  folders.flatMap((folder) => {
    const rest = inside(folder.root, file) ?? inside(folder.root, real)
    return rest === undefined ? [] : [{ label: folder.label, rest }]
  })[0]

/** The first file of a config graph that sits outside the config's own directory. */
export const findFileOutsideDirectory = (
  directory: string,
  files: readonly string[]
): string | undefined =>
  files.find((file) => {
    const rel = relative(directory, file)
    return rel.startsWith('..') || isAbsolute(rel)
  })

/**
 * The config file and every `$ref` target it reads, as `<prefix><relative>`
 * archive entries — the tree `sovrium backup` carries and `sovrium bundle`
 * checks — or the caller's refusal when one target lies outside the config
 * directory, since an archive could not put it back in the same place.
 *
 * The refusal is the caller's because its wording is: each archive names its
 * own verb in the guidance.
 */
export const collectConfigEntries = Effect.fn('server.collect-config-entries')(function* <E>(
  configPath: string,
  prefix: string,
  refuseOutside: (outside: string, configDir: string) => E
) {
  const workspace = yield* BackupWorkspace
  const graph = yield* workspace.loadConfigGraph(configPath)
  // Measured from the root AS THE LOADER RESOLVED IT, not from `configPath`:
  // a TypeScript root comes back through its real path (`/tmp` is
  // `/private/tmp` on macOS), and comparing the two spellings would call the
  // config file itself "outside" its own directory.
  const configDir = dirname(graph.files[0] ?? configPath)
  // A file of a folder the root lists under `sharedFolders` is read from that
  // folder: it is labelled `shared/<folder name>/`, never refused as outside.
  const located = yield* Effect.forEach(graph.files, (file) =>
    Effect.map(workspace.realPath(file), (real) => ({
      file,
      shared:
        inside(configDir, file) === undefined
          ? sharedFolderHolding(graph.sharedFolders, file, real ?? file)
          : undefined,
    }))
  )
  const outside = findFileOutsideDirectory(
    configDir,
    located.filter((entry) => entry.shared === undefined).map((entry) => entry.file)
  )
  if (outside !== undefined) return yield* Effect.fail(refuseOutside(outside, configDir))
  const entries = yield* Effect.forEach(located, ({ file, shared }) =>
    Effect.map(workspace.readFileIfExists(file), (bytes) => ({
      path:
        shared === undefined
          ? `${prefix}${toEntryPath(relative(configDir, file))}`
          : `${SHARED_PREFIX}${shared.label}/${shared.rest}`,
      bytes: bytes ?? new Uint8Array(),
    }))
  )
  return { name: graph.name, entries, sharedFolders: graph.sharedFolders }
})
