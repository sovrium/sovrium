/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where, inside a project about to be written, a server keeps its own files.
 *
 * The settings name absolute places; what a source brings is named by its path
 * in the project. The two meet on the disk: a place is looked for as it is
 * written and where its links lead (`placesWithin`), and through every link
 * already in the project that a path of the source goes through, so a file is
 * known for a server's own whichever way it would reach it.
 */

import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { NO_SERVER_PLACES, type ServerPlaces } from '@/domain/kernel/identity/left-out-path'
import { DEFAULT_DATA_DIR } from '@/domain/models/process-env/data-dir'
import {
  placeWithin,
  placesWithin,
  realDisk,
  type FolderDisk,
} from '@/infrastructure/filesystem/folder-place'

/** What is at a path, a link not followed; a test answers in the disk's place. */
export interface LinkedDisk extends FolderDisk {
  readonly kindOf: (path: string) => Promise<'link' | 'other' | 'absent'>
}

const disk: LinkedDisk = {
  ...realDisk,
  kindOf: (path) =>
    lstat(path).then(
      (info) => (info.isSymbolicLink() ? 'link' : 'other'),
      () => 'absent'
    ),
}

/** Every folder on the way to `paths`, the ones nearest the project first. */
const foldersOf = (paths: readonly string[]): readonly string[] =>
  [
    ...new Set(
      paths.flatMap((path) => {
        const steps = path.split(/[/\\]/).slice(0, -1)
        return steps.map((_, index) => steps.slice(0, index + 1).join('/'))
      })
    ),
  ].toSorted((one, other) => one.length - other.length)

/** The folders on the way to `paths` that are links already in the project. */
const linksOnTheWay = async (
  project: string,
  paths: readonly string[],
  on: LinkedDisk
): Promise<readonly string[]> => {
  const links = new Set<string>()
  const absent = new Set<string>()
  for (const folder of foldersOf(paths)) {
    const parent = folder.slice(0, Math.max(0, folder.lastIndexOf('/')))
    // Nothing is below a folder the source is about to make.
    const kind = absent.has(parent) ? 'absent' : await on.kindOf(join(project, folder))
    if (kind === 'absent') absent.add(folder)
    if (kind === 'link') links.add(folder)
  }
  return [...links]
}

/** A place that cannot be read is no place: it stops nothing. */
const none = (): readonly string[] => []

/**
 * The places inside `project`, relative to it, of the absolute ones `files`
 * names and of `.sovrium`. `paths` are what the source brings, by project path.
 */
export const serverPlacesIn = async (
  project: string,
  paths: readonly string[],
  files: ServerPlaces,
  on: LinkedDisk = disk
): Promise<ServerPlaces> => {
  const links = await linksOnTheWay(project, paths, on)
  const throughLink = async (link: string, place: string): Promise<readonly string[]> => {
    const below = await placeWithin(join(project, link), place, on)
    return below === undefined ? [] : [below === '' ? link : `${link}/${below}`]
  }
  const placesOf = async (places: readonly string[]): Promise<readonly string[]> => {
    const found = await Promise.all(
      places.flatMap((place) => [
        placesWithin(project, place, on).catch(none),
        ...links.map((link) => throughLink(link, place).catch(none)),
      ])
    )
    return [...new Set(found.flat())]
  }
  return {
    ...NO_SERVER_PLACES,
    dataFolders: await placesOf([...files.dataFolders, join(project, DEFAULT_DATA_DIR)]),
    lockFolders: await placesOf(files.lockFolders),
    databases: await placesOf(files.databases),
    uploadsFolders: await placesOf(files.uploadsFolders),
  }
}
