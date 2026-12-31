/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Effect } from 'effect'
import { BackupWorkspace } from '@/application/ports/services/backup-workspace'
import {
  everythingServersKeep,
  isKnownByContent,
  leftOutPathOf,
  sortOutPaths,
  type LeftOutPath,
  type ServerPlaces,
} from '@/domain/kernel/identity/left-out-path'
import { BundleRefusal } from './bundle-refusal'

/** A folder whose files a bundle carries, and where they go in the archive (`public/`, `seed/`). */
interface CarriedTree {
  readonly directory: string
  readonly prefix: string
}

/** Places of `directory` named as the archive names them: the folder itself is its prefix. */
const placesInArchive = (places: ServerPlaces, prefix: string): ServerPlaces => {
  const inArchive = (found: readonly string[]): readonly string[] =>
    found.map((place) => (place === '' ? prefix.slice(0, -1) : `${prefix}${place}`))
  return {
    dataFolders: inArchive(places.dataFolders),
    lockFolders: inArchive(places.lockFolders),
    databases: inArchive(places.databases),
    uploadsFolders: inArchive(places.uploadsFolders),
  }
}

/**
 * The files below a folder a bundle carries and the ones it leaves out, each
 * judged by its archive path, `<prefix><file>`, and by where the settings of a
 * server put its files (`serverFiles`, absolute). Only a file that is known by
 * its content is read here. When the folder is where the uploads go, nothing
 * tells an upload from a file of the site, so the bundle is refused.
 */
export const sortOutTree = Effect.fn('server.bundle-sort-out-tree')(function* (
  { directory, prefix }: CarriedTree,
  files: readonly string[],
  serverFiles: ServerPlaces
) {
  const workspace = yield* BackupWorkspace
  const places = yield* workspace.serverPlacesIn(directory, files, serverFiles)
  if (places.uploadsFolders.includes('')) {
    return yield* new BundleRefusal({
      reason: `STORAGE_LOCAL_DIRECTORY sends the uploads to ${directory}, whose files a bundle carries`,
      guidance:
        "Set STORAGE_LOCAL_DIRECTORY to a folder of its own, such as ./uploads, then run 'sovrium bundle' again.",
    })
  }
  const read = new Map(
    yield* Effect.forEach(files.filter(isKnownByContent), (file) =>
      Effect.map(
        workspace.readFileIfExists(join(directory, file)),
        (bytes) => [file, bytes] as const
      )
    )
  )
  return sortOutPaths(
    files,
    { pathOf: (file) => `${prefix}${file}`, bytesOf: (file) => read.get(file) },
    everythingServersKeep(placesInArchive(places, prefix))
  )
})

/** A file a page reads: its path in the project, the one it leads to, and what the page itself names. */
interface PageRead {
  readonly page: string
  readonly path: string
  readonly leadsTo: string
  /** The file, or the folder it was found in. */
  readonly names: string
}

/**
 * The files the pages read a bundle carries and, by project path, the ones it
 * leaves out: found in a folder of content, but a server's own. When what the
 * page names is itself a server's own, the bundle is refused: the page would
 * show nothing without it.
 */
export const sortOutPageFiles = Effect.fn('server.bundle-sort-out-page-files')(function* <
  T extends PageRead,
>(projectDir: string, files: readonly T[], serverFiles: ServerPlaces) {
  const workspace = yield* BackupWorkspace
  const paths = files.flatMap(({ path, leadsTo }) => [path, leadsTo])
  const places = everythingServersKeep(
    yield* workspace.serverPlacesIn(projectDir, paths, serverFiles)
  )
  const judged = files.map((file) => ({
    file,
    out: leftOutPathOf(file.path, places) ?? leftOutPathOf(file.leadsTo, places),
  }))
  const held = judged.flatMap(({ file, out }) => (out === undefined ? [] : [{ file, out }]))
  const refused = held.find(
    ({ file }) => file.names === file.path || leftOutPathOf(file.names, places) !== undefined
  )
  if (refused !== undefined) {
    const { file, out } = refused
    return yield* new BundleRefusal({
      reason: `The page "${file.page}" reads "${file.path}", which ${heldBecause(file.path, out)}`,
      guidance:
        "Keep what the page shows in another folder and point the page at it, then run 'sovrium bundle' again.",
    })
  }
  return {
    kept: judged.filter(({ out }) => out === undefined).map(({ file }) => file),
    leftOut: held.map(({ out }) => out),
  }
})

/** Why no bundle carries a file the config names by `path`: the end of the sentence that refuses it. */
export const heldBecause = (path: string, held: LeftOutPath): string => {
  switch (held.kind) {
    case 'environment-file':
      return `is an environment file, which holds one server's own settings, so a bundle never carries it`
    case 'data-directory':
      return held.path === path
        ? `holds one server's own data, so a bundle never carries it`
        : `lies in "${held.path}", which holds one server's own data, so a bundle never carries it`
    case 'version-control':
      return held.path === path
        ? `is a file a version control tool reads its settings from, so a bundle never carries it`
        : `lies in "${held.path}", which a version control tool reads its settings from, so a bundle never carries it`
  }
}
