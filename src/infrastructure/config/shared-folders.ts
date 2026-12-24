/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Shared folders - Infrastructure Layer
 *
 * Reads an app's `sharedFolders` list from its ROOT config, checks each folder
 * on disk, and answers the one question every command asks before opening a
 * file of the config graph: may this app read it?
 */

import { lstat, readdir, readlink, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import {
  findSharedPublicCollision,
  formatSharedFolderProblems,
  isReadableFromApp,
  judgeSharedFolders,
  outsideFileMessage,
} from '@/domain/kernel/config-parsing/shared-folder-rules'
import { isPathWithin } from '@/domain/models/process-env/desktop'
import type {
  SharedFolder,
  SharedFolderProbe,
  SharedPublicLayer,
} from '@/domain/kernel/config-parsing/shared-folder-rules'

/**
 * What a config may read once it lists shared folders: its own folder and
 * the listed ones, all as real paths.
 *
 * @public
 */
export interface ConfigConfinement {
  /** Real path of the folder holding the root config. */
  readonly appDir: string
  readonly folders: ReadonlyArray<SharedFolder>
}

/** The real path of `path`, or `undefined` when nothing exists there. */
const realPathOf = async (path: string): Promise<string | undefined> =>
  realpath(path).catch(() => undefined)

/** How many links a landing follows before it stops, as the system itself does. */
const MAX_LINK_HOPS = 40

/**
 * Where a link that leads nowhere yet points, or `undefined` when `path` is no
 * link. A relative target is taken from the folder the link REALLY sits in,
 * as the system takes it, not from the folder named on the way to it.
 */
const danglingLinkTarget = async (path: string, hops: number): Promise<string | undefined> => {
  const info = await lstat(path).catch(() => undefined)
  if (info === undefined || !info.isSymbolicLink()) return undefined
  const target = await readlink(path).catch(() => undefined)
  if (target === undefined) return undefined
  return resolve(await landingPathOf(dirname(path), hops + 1), target)
}

/**
 * The real path a file WOULD have: its own when it exists, otherwise its
 * nearest existing parent's real path joined with the rest. A missing file
 * is still judged by where it would land, so a refusal never depends on
 * whether the file happens to exist; a link that leads nowhere yet is
 * judged by where it points.
 */
export const landingPathOf = async (path: string, hops = 0): Promise<string> => {
  const own = await realPathOf(path)
  if (own !== undefined) return own
  const target = hops < MAX_LINK_HOPS ? await danglingLinkTarget(path, hops) : undefined
  if (target !== undefined) return landingPathOf(target, hops + 1)
  const parent = dirname(path)
  if (parent === path) return path
  return resolve(await landingPathOf(parent, hops), path.slice(parent.length + 1))
}

/**
 * A refusal of the shared-folder boundary: a list that does not hold, or a
 * file outside it. Named so a command can say what was refused rather than
 * call it a file it could not parse.
 *
 * @public
 */
export class SharedFolderRefusal extends Error {
  override readonly name = 'SharedFolderRefusal'
}

const isRefNode = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && '$ref' in value

const holdsSharedFolders = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && 'sharedFolders' in value

const reachedThroughRef = (configPath: string): SharedFolderRefusal =>
  new SharedFolderRefusal(
    `sharedFolders in ${configPath} is reached through a $ref; write the list in the root config file itself, so it is known before any file outside the app is opened.`
  )

/**
 * The `sharedFolders` entries written in a parsed root document.
 *
 * `undefined` when the key is absent (the app behaves exactly as before) or
 * holds something other than a list of strings (the schema refuses that at
 * decode, naming the key). A `$ref` in its place is refused here: the list
 * must be known before any outside file is opened.
 *
 * @public
 */
export const readSharedFolderEntries = (
  parsedRoot: unknown,
  configPath: string
): ReadonlyArray<string> | undefined => {
  if (typeof parsedRoot !== 'object' || parsedRoot === null || Array.isArray(parsedRoot)) {
    return undefined
  }
  const value = (parsedRoot as Record<string, unknown>)['sharedFolders']
  if (value === undefined) return undefined
  if (isRefNode(value) || (Array.isArray(value) && value.some(isRefNode))) {
    throw reachedThroughRef(configPath)
  }
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === 'string')) return undefined
  return value as ReadonlyArray<string>
}

/**
 * Refuse a resolved config that holds `sharedFolders` its root file does not
 * write: a root that is itself a `$ref` took the list from a partial, and a
 * partial must never widen the list that admitted it.
 *
 * @throws SharedFolderRefusal naming the root config
 * @public
 */
export const refuseSharedFoldersFromPartial = (
  parsedRoot: unknown,
  resolved: unknown,
  configPath: string
): void => {
  if (!holdsSharedFolders(parsedRoot) && holdsSharedFolders(resolved)) {
    throw reachedThroughRef(configPath)
  }
}

/** The folders the app holds under its own `shared/`: the config history's names for listed folders. */
const appSharedFolderNames = async (appDir: string): Promise<ReadonlySet<string>> =>
  new Set(
    (await readdir(join(appDir, 'shared'), { withFileTypes: true }).catch(() => []))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
  )

const probe = async (appDir: string, entry: string): Promise<SharedFolderProbe> => {
  const realPath = await realPathOf(resolve(appDir, entry))
  const isDirectory =
    realPath === undefined
      ? false
      : await stat(realPath).then(
          (s) => s.isDirectory(),
          () => false
        )
  return { entry, realPath, isDirectory }
}

/**
 * Check a list of shared folders on disk and return what the app may read.
 *
 * @throws Error naming every refused entry and why
 * @public
 */
export const confinementFor = async (
  configPath: string,
  entries: ReadonlyArray<string>
): Promise<ConfigConfinement> => {
  const appDir = await landingPathOf(dirname(resolve(configPath)))
  const home = (await realPathOf(homedir())) ?? homedir()
  const probes = await Promise.all(entries.map((entry) => probe(appDir, entry)))
  const verdict = judgeSharedFolders(appDir, home, probes, await appSharedFolderNames(appDir))
  if (!verdict.ok) {
    throw new SharedFolderRefusal(formatSharedFolderProblems(configPath, verdict.problems))
  }
  return { appDir, folders: verdict.folders }
}

/**
 * The confinement a parsed root declares, or `undefined` without the key.
 *
 * @public
 */
export const confinementOfRoot = async (
  parsedRoot: unknown,
  configPath: string
): Promise<ConfigConfinement | undefined> => {
  const entries = readSharedFolderEntries(parsedRoot, configPath)
  return entries === undefined ? undefined : confinementFor(configPath, entries)
}

/**
 * Refuse a file the confined app may not read, naming it.
 *
 * @throws Error when `absolutePath` lands outside the app and every listed folder
 * @public
 */
export const assertReadable = async (
  confinement: ConfigConfinement,
  absolutePath: string,
  knownLanding?: string | undefined
): Promise<void> => {
  const landing = knownLanding ?? (await landingPathOf(absolutePath))
  if (!isReadableFromApp(confinement.appDir, confinement.folders, landing)) {
    throw new SharedFolderRefusal(outsideFileMessage(landing, absolutePath))
  }
}

/** Every regular file below `directory` whose real path stays inside it, relative. */
const filesStayingInside = async (directory: string): Promise<ReadonlyArray<string>> => {
  const root = await realPathOf(directory)
  if (root === undefined) return []
  const names = await readdir(root, { recursive: true }).catch(() => [] as string[])
  const kept = await Promise.all(
    names.map(async (name) => {
      const real = await realPathOf(join(root, name))
      if (real === undefined || !isPathWithin(root, real)) return undefined
      const isFile = await stat(real).then(
        (s) => s.isFile(),
        () => false
      )
      return isFile ? name.split(sep).join('/') : undefined
    })
  )
  return kept.filter((name): name is string => name !== undefined)
}

/**
 * The `public/` folders of the folders a config lists, in list order, with
 * the files each would serve. A file whose real path leaves its own `public/`
 * (a link to elsewhere) is not one of them.
 *
 * @throws Error when two listed folders serve a file at the same path
 * @public
 */
export const sharedPublicLayers = async (
  configPath: string,
  entries: ReadonlyArray<string> | undefined
): Promise<ReadonlyArray<SharedPublicLayer>> => {
  if (entries === undefined || entries.length === 0) return []
  const { folders } = await confinementFor(configPath, entries)
  const layers = await Promise.all(
    folders.map(async (folder) => {
      const directory = join(folder.root, 'public')
      return { directory, files: await filesStayingInside(directory) }
    })
  )
  const collision = findSharedPublicCollision(layers)
  if (collision !== undefined) throw new SharedFolderRefusal(collision)
  return layers.filter((layer) => layer.files.length > 0)
}
