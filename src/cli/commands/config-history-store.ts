/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Reading the config history back for `sovrium history`, and writing one
 * version over a project.
 *
 * The layout is the one `config-snapshot-history.ts` writes and the desktop
 * app and the config MCP's undo read: one directory per version, the graph at
 * its project-relative paths, and a `<name>.json` record beside it. A version
 * an older binary wrote has no record and is listed with the source `unknown`.
 *
 * Every path written into a project is confined to the project's own tree: a
 * version's paths come from walking its directory (never from text), a link
 * inside a version is refused, and a link on the way to a destination is
 * refused too, so a restore can only ever write plain files under the
 * directory of the config it was given.
 */

import { readFile, readdir } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { isPathWithin } from '@/domain/models/process-env/desktop'
import { readRegularFile, recordFileOf } from './config-history-copy'
import {
  bytesEqual,
  currentVersionIndex,
  parseVersionName,
  parseVersionRecord,
  trustedRoot,
  type ListedSource,
} from './config-history-versions'
import { historyDir, listVersionNames } from './config-snapshot-history'
import { isSharedVersionFile, livePathOf, versionListedFolders } from './history-shared-files'

/** One version the history keeps, as the list shows it. */
export interface KeptVersion {
  readonly name: string
  readonly directory: string
  readonly hash: string
  /** ISO-8601, or `undefined` for a name not in the writer's format. */
  readonly recordedAt: string | undefined
  readonly source: ListedSource
  readonly message: string | null
  /** The root config file, relative to the version; `undefined` when none can be found. */
  readonly root: string | undefined
  /** Every plain file the version holds, relative to it, sorted. */
  readonly files: readonly string[]
  /** Every symbolic link the version holds, relative to it. */
  readonly links: readonly string[]
  /** The absolute project directory the version was recorded for, when its record says. */
  readonly project: string | undefined
  /** Everything else that is neither a file nor a folder (a FIFO, a socket, a device). */
  readonly specials: readonly string[]
}

/** The plain files, the links and the special files under one directory, relative to it. */
interface WalkedTree {
  readonly files: readonly string[]
  readonly links: readonly string[]
  readonly specials: readonly string[]
}

const NOTHING: WalkedTree = { files: [], links: [], specials: [] }

/** Walk a version directory without following a link. */
const walkVersion = async (dir: string, prefix = ''): Promise<WalkedTree> => {
  const entries = await readdir(join(dir, prefix), { withFileTypes: true }).catch(() => [])
  const parts = await Promise.all(
    entries.map(async (entry): Promise<WalkedTree> => {
      const path = prefix === '' ? entry.name : join(prefix, entry.name)
      if (entry.isSymbolicLink()) return { ...NOTHING, links: [path] }
      if (entry.isDirectory()) return walkVersion(dir, path)
      return entry.isFile() ? { ...NOTHING, files: [path] } : { ...NOTHING, specials: [path] }
    })
  )
  return {
    files: parts.flatMap((part) => part.files),
    links: parts.flatMap((part) => part.links),
    specials: parts.flatMap((part) => part.specials),
  }
}

/** The record beside a version, or `undefined` when there is none it can read. */
const readRecord = async (dir: string, name: string) => {
  // Beside the version, or, for the instant between a writer's two renames,
  // still inside it.
  const text = await readFile(recordFileOf(dir, name), 'utf-8').catch(() =>
    readFile(join(dir, name, `${name}.json`), 'utf-8').catch(() => undefined)
  )
  if (text === undefined) return undefined
  const parsed = parseJsonText(text)
  return parsed === undefined ? undefined : parseVersionRecord(parsed)
}

/** One version, read from its directory and its record. */
const readVersion = async (dir: string, name: string): Promise<KeptVersion> => {
  const directory = join(dir, name)
  const [tree, record] = await Promise.all([walkVersion(directory), readRecord(dir, name)])
  // A record caught inside its version, between a writer's two renames, is not one of its files.
  const files = tree.files.filter((file) => file !== `${name}.json`).toSorted()
  const { recordedAt, hash } = parseVersionName(name)
  return {
    name,
    directory,
    hash,
    recordedAt,
    source: record?.source ?? 'unknown',
    message: record?.message ?? null,
    project: record?.project,
    root: trustedRoot(record?.root, files),
    files,
    links: tree.links,
    specials: tree.specials,
  }
}

/**
 * Every version the history keeps, NEWEST first, so a version's number in the
 * list is its position plus one.
 *
 * @public
 */
export const readKeptVersions = async (): Promise<readonly KeptVersion[]> => {
  const dir = historyDir()
  const names = (await listVersionNames()).toReversed()
  return Promise.all(names.map((name) => readVersion(dir, name)))
}

/**
 * The version's files whose bytes differ from the project's, relative to the
 * project: what a restore of it would write. A shared file's copy is compared
 * with that file where it lives; the restore names it and never writes it.
 *
 * @public
 */
export const differingFiles = async (
  version: Readonly<KeptVersion>,
  projectDir: string
): Promise<readonly string[]> => {
  const folders = await versionListedFolders(version.directory, version.root)
  const verdicts = await Promise.all(
    version.files.map(async (file) => {
      const [stored, live] = await Promise.all([
        readRegularFile(join(version.directory, file)),
        readRegularFile(livePathOf(folders, projectDir, file)),
      ])
      return bytesEqual(stored, live) ? [] : [file]
    })
  )
  return verdicts.flat()
}

/**
 * The files a restore writes, and the shared files it names instead, by their
 * absolute path: a restore never writes into a shared folder.
 *
 * @public
 */
export const splitDiffering = async (version: Readonly<KeptVersion>, projectDir: string) => {
  const differing = await differingFiles(version, projectDir)
  const folders = await versionListedFolders(version.directory, version.root)
  return {
    folders,
    files: differing.filter((file) => !isSharedVersionFile(folders, file)),
    shared: differing
      .filter((file) => isSharedVersionFile(folders, file))
      .map((file) => livePathOf(folders, projectDir, file)),
  }
}

/**
 * Which versions are `current`: the newest whose files are the project's own,
 * byte for byte, and which holds every file of the project's graph. Newest
 * first, like the list.
 *
 * @param graphFiles - The project's graph, relative to it, when it could be read
 * @public
 */
export const currentFlags = async (
  versions: readonly KeptVersion[],
  projectDir: string,
  graphFiles: readonly string[] | undefined
): Promise<readonly boolean[]> => {
  const equalities = await Promise.all(
    versions.map(async (version) => {
      if (version.files.length === 0) return false
      if (graphFiles !== undefined && graphFiles.some((file) => !version.files.includes(file))) {
        return false
      }
      return (await differingFiles(version, projectDir)).length === 0
    })
  )
  const current = currentVersionIndex(equalities)
  return versions.map((_, index) => index === current)
}

/** The project's graph files, relative to its directory, for the ones inside it. */
export const relativeGraphFiles = (
  projectDir: string,
  absoluteFiles: readonly string[]
): readonly string[] =>
  absoluteFiles
    .map((file) => resolve(file))
    .filter((file) => isPathWithin(projectDir, file))
    .map((file) => relative(projectDir, file))
