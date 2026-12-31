/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isAbsolute, join, relative } from 'node:path'
import { Effect } from 'effect'
import { BackupWorkspace } from '@/application/ports/services/backup-workspace'
import { findSharedPublicCollision } from '@/domain/kernel/config-parsing/shared-folder-rules'
import { sortOutTree } from './bundle-left-out'
import type { SharedPublicLayer } from '@/domain/kernel/config-parsing/shared-folder-rules'
import type { LeftOutPath, ServerPlaces } from '@/domain/kernel/identity/left-out-path'

/** A folder the config lists under `sharedFolders`, by its real path. */
interface ListedFolder {
  readonly label: string
  readonly root: string
}

/** The listed folders, and where the settings of a server put its own files, absolute. */
interface SharedFolders {
  readonly folders: readonly ListedFolder[]
  readonly serverFiles: ServerPlaces
}

interface ArchiveEntry {
  readonly path: string
  readonly bytes: Uint8Array
}

/** Public files as archive entries, and the ones no bundle carries, by archive path. */
interface PublicFiles {
  readonly entries: readonly ArchiveEntry[]
  readonly leftOut: readonly LeftOutPath[]
}

/** What to do when two listed folders serve one public path. */
const SHARED_PUBLIC_GUIDANCE =
  "Keep the file in one shared folder, or give the app its own copy, then run 'sovrium bundle' again."

/**
 * The config document a bundle carries: what the listed shared folders
 * contribute is inlined already, so the list itself is dropped and a host
 * never needs the folders.
 */
export const withoutSharedFolders = (
  document: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> =>
  Object.fromEntries(Object.entries(document).filter(([key]) => key !== 'sharedFolders'))

const staysInside = (root: string, candidate: string): boolean => {
  const rel = relative(root, candidate)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

/**
 * One listed folder's `public/` files, as `sovrium start` would serve them: a
 * file whose real path leaves that `public/` (a link to elsewhere) is not one of
 * them. What no bundle carries is named apart.
 */
const layerOf = (folder: ListedFolder, serverFiles: ServerPlaces) =>
  Effect.gen(function* () {
    const workspace = yield* BackupWorkspace
    const directory = join(folder.root, 'public')
    const root = yield* workspace.realPath(directory)
    if (root === undefined) return { directory, files: [], leftOut: [] }
    const { kept: listed, leftOut } = yield* sortOutTree(
      { directory: root, prefix: 'public/' },
      yield* workspace.listFiles(root),
      serverFiles
    )
    const kept = yield* Effect.filter(listed, (file) =>
      Effect.map(workspace.realPath(join(root, file)), (real) =>
        real === undefined ? false : staysInside(root, real)
      )
    )
    return { directory: root, files: kept, leftOut }
  })

/**
 * The app's own `public/` entries, then the listed folders' public files
 * flattened under `public/`: the app's file wins a path silently, and two listed folders
 * serving one path refuse the bundle (`refuse` words it, naming both files).
 */
export const withSharedPublicEntries = Effect.fn('server.bundle-shared-public')(function* <E>(
  own: PublicFiles,
  { folders, serverFiles }: SharedFolders,
  refuse: (refusal: { readonly reason: string; readonly guidance: string }) => E
) {
  const workspace = yield* BackupWorkspace
  const taken = new Set(own.entries.map((entry) => entry.path))
  const layers: readonly (SharedPublicLayer & Pick<PublicFiles, 'leftOut'>)[] =
    yield* Effect.forEach(folders, (folder) => layerOf(folder, serverFiles))
  const collision = findSharedPublicCollision(layers)
  if (collision !== undefined)
    return yield* Effect.fail(refuse({ reason: collision, guidance: SHARED_PUBLIC_GUIDANCE }))
  const wanted = layers.flatMap((layer) =>
    layer.files
      .filter((file) => !taken.has(`public/${file}`))
      .map((file) => ({ path: `public/${file}`, absolute: join(layer.directory, file) }))
  )
  const shared = yield* Effect.forEach(wanted, ({ path, absolute }) =>
    Effect.map(workspace.readFileIfExists(absolute), (bytes): ArchiveEntry => ({
      path,
      bytes: bytes ?? new Uint8Array(),
    }))
  )
  return {
    entries: [...own.entries, ...shared],
    leftOut: [...own.leftOut, ...layers.flatMap((layer) => layer.leftOut)],
  } satisfies PublicFiles
})
