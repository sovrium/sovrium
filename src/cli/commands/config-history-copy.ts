/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Copying one config graph into a version directory of the history, and the
 * record written beside it. The writer that decides WHEN to copy, and how many
 * versions to keep, is `config-snapshot-history.ts`.
 */

import {
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { isPathWithin } from '@/domain/models/process-env/desktop'
import {
  PRIVATE_DIRECTORY_MODE,
  PRIVATE_FILE_MODE,
} from '@/infrastructure/filesystem/private-modes'
import { getSovriumVersionSync } from '@/infrastructure/process/version'
import {
  exceedsSizeCeiling,
  normaliseReloadMessage,
  type MadeFiles,
  type VersionLabel,
  type VersionRecord,
} from './config-history-versions'
import { locateSharedFolders, versionPathOfShared } from './history-shared-files'

/**
 * A path with every symbolic link resolved, or merely made absolute when it
 * cannot be (a file deleted between the read and the snapshot).
 */
const realPathOf = (path: string): Promise<string> => realpath(path).catch(() => resolve(path))

/**
 * Where a graph file goes inside a snapshot, relative to the project, or
 * `undefined` when it is not part of the project.
 *
 * Asked twice, as typed and then with links resolved, because a graph names its
 * files both ways. A `$ref` arrives as typed, so `content/pages.yaml` under a
 * `content/` linked to a shared folder is inside the project — the config write
 * tool's jail judges it the same way and will edit it, so a version has to hold it.
 * A TypeScript graph names its modules by their real path while the root
 * arrives as the user typed it, so a project opened through a link (every one
 * under the macOS temporary directory, where `/var` leads to `/private/var`)
 * is only recognised once both sides are resolved. Either answer stays under
 * the snapshot directory, so neither can make the copy escape it.
 */
export const snapshotRelativePath = async (
  rootFile: string,
  file: string
): Promise<string | undefined> => {
  const typedRoot = dirname(resolve(rootFile))
  const typedFile = resolve(file)
  if (isPathWithin(typedRoot, typedFile)) return relative(typedRoot, typedFile)
  const [realRoot, realFile] = await Promise.all([realPathOf(typedRoot), realPathOf(typedFile)])
  return isPathWithin(realRoot, realFile) ? relative(realRoot, realFile) : undefined
}

/** The record file of one version, beside its directory. */
export const recordFileOf = (directory: string, name: string): string =>
  join(directory, `${name}.json`)

/** The copy of the values a write after this version dropped, kept beside its record. */
export const dataCopyFileOf = (directory: string, name: string): string =>
  join(directory, `${name}.data.json`)

/** One file of a graph as a version holds it: its project-relative path and its bytes. */
export interface GraphFile {
  readonly inProject: string
  readonly bytes: Uint8Array
}

/**
 * The bytes of a regular file, without following a link at `path` itself;
 * `undefined` for anything else (absent, a directory, a FIFO, a socket, a
 * device). `lstat` comes first, so nothing that could block is ever opened.
 */
export const readRegularFile = async (path: string): Promise<Uint8Array | undefined> => {
  const info = await lstat(path).catch(() => undefined)
  if (info === undefined || !info.isFile()) return undefined
  return readFile(path).catch(() => undefined)
}

/**
 * The graph's files that belong to the project, with their bytes, in path
 * order. A `$ref` reaching above the config's own directory would otherwise be
 * copied OUTSIDE the version directory, which is both wrong and destructive;
 * skipping it leaves the version incomplete, a much smaller problem than a copy
 * that escapes. The containment test is the `$ref` jail's own, imported rather
 * than re-typed. A file in a folder the root lists under `sharedFolders` is
 * kept under `shared/<folder name>/`.
 *
 * The REAL file is read: a file that is itself a link would otherwise be kept
 * as the link, and a version pointing at the live file holds nothing to go back
 * to. `captured` holds bytes already read (by absolute path), which win over
 * the disk: a boot records what it read, not what is there afterwards.
 */
export const readGraphFiles = async (
  rootFile: string,
  files: ReadonlyArray<string>,
  captured?: ReadonlyMap<string, Uint8Array>
): Promise<readonly GraphFile[]> => {
  const folders = await locateSharedFolders(resolve(rootFile), captured)
  const read = await Promise.all(
    [...new Set(files.map((file) => resolve(file)))].map(async (file) => {
      const inProject =
        (await snapshotRelativePath(rootFile, file)) ?? (await versionPathOfShared(folders, file))
      if (inProject === undefined) return []
      const bytes = captured?.get(file) ?? (await readRegularFile(await realPathOf(file)))
      return bytes === undefined ? [] : [{ inProject, bytes }]
    })
  )
  return read.flat().toSorted((a, b) => (a.inProject < b.inProject ? -1 : 1))
}

/** Write a version's files into `target`, owner-only. */
export const writeGraphFiles = async (
  target: string,
  files: readonly GraphFile[]
): Promise<void> => {
  await Promise.all(
    files.map(async ({ inProject, bytes }) => {
      const destination = join(target, inProject)
      await mkdir(dirname(destination), { recursive: true, mode: PRIVATE_DIRECTORY_MODE })
      await writeFile(destination, bytes, { mode: PRIVATE_FILE_MODE })
    })
  )
}

/** Write a version's record beside its directory. */
export const writeRecord = async (
  dir: string,
  name: string,
  facts: {
    readonly root: string
    readonly label: VersionLabel
    readonly project: string
    readonly made: MadeFiles
  }
): Promise<void> => {
  const record: VersionRecord = {
    root: facts.root,
    source: facts.label.source,
    message: normaliseReloadMessage(facts.label.message),
    engine: getSovriumVersionSync(),
    project: facts.project,
    made: facts.made,
  }
  await writeFile(recordFileOf(dir, name), `${JSON.stringify(record, null, 2)}\n`, {
    encoding: 'utf-8',
    mode: PRIVATE_FILE_MODE,
  })
}

/** Whether the files total more than servers record on their own. */
export const tooLarge = (files: readonly GraphFile[]): boolean =>
  exceedsSizeCeiling(files.map(({ bytes }) => bytes.byteLength))

/** How old an abandoned `.incoming-` folder must be before a writer removes it. */
const INCOMING_MAX_AGE_MS = 60 * 60 * 1000

/** The prefix of a version being written; it can never match a version's name. */
export const INCOMING_PREFIX = '.incoming-'

/**
 * Remove the `.incoming-` folders older than an hour that an interrupted
 * writer left: the one name under `history/` Sovrium deletes that is not a
 * version. A younger one may be another writer's copy in progress.
 *
 * @public
 */
export const sweepIncoming = async (dir: string, now: number): Promise<void> => {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  await Promise.all(
    entries
      .filter((entry) => entry.isDirectory() && entry.name.startsWith(INCOMING_PREFIX))
      .map(async (entry) => {
        const path = join(dir, entry.name)
        const info = await stat(path).catch(() => undefined)
        if (info !== undefined && now - info.mtimeMs > INCOMING_MAX_AGE_MS) {
          await rm(path, { recursive: true, force: true })
        }
      })
  )
}

/**
 * Rename the incoming folder to the version's name. When a version of that
 * name already exists (the same graph recorded in the same millisecond), it is
 * kept untouched and only the incoming folder is removed. Answers whether the
 * incoming folder became the version.
 *
 * @public
 */
export const placeIncoming = async (incoming: string, target: string): Promise<boolean> => {
  const taken = async (): Promise<false> => {
    await rm(incoming, { recursive: true, force: true })
    return false
  }
  if (
    await stat(target).then(
      () => true,
      () => false
    )
  )
    return taken()
  return rename(incoming, target).then(
    () => true,
    (error: unknown) => {
      const code = (error as { readonly code?: unknown } | undefined)?.code
      if (code === 'EEXIST' || code === 'ENOTEMPTY') return taken()
      throw error
    }
  )
}
