/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the config MCP does with the folders an app lists under
 * `sharedFolders`: it reads them and never writes them. A shared folder
 * belongs to every app that lists it, so an edit made for one app would
 * change the others; and the list itself is the app's boundary, so an AI
 * may not widen it.
 *
 * Every comparison is made on real paths: an entry is relative to the
 * config's own folder (not the project's, which may be an ancestor of it),
 * and a case variant or a link of a path names the same file on disk.
 */

import { basename, dirname, resolve } from 'node:path'
import { detectFormat } from '@/domain/kernel/config-parsing/format-detection'
import { parseJsonContent, parseYamlContent } from '@/domain/models/app/app-content-parsing'
import { isPathWithin as isWithin } from '@/domain/models/process-env/desktop'
import { readRootConfig } from '@/infrastructure/config/landing-read'
import { landingPathOf } from '@/infrastructure/config/shared-folders'
import { isSameFile } from './mcp-config-write-target'
import type { ConfigRefAdmission } from '@/infrastructure/config'

/** One listed folder: the entry as written and the real path it names. */
export interface ListedSharedRoot {
  readonly entry: string
  readonly root: string
}

/** The entries of a resolved config's `sharedFolders`, or none. */
export const sharedFolderEntriesOf = (parsed: unknown): readonly string[] => {
  if (typeof parsed !== 'object' || parsed === null) return []
  const value = (parsed as Readonly<Record<string, unknown>>)['sharedFolders']
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : []
}

/**
 * The listed folders by real path: each entry resolved against the folder
 * holding the root config, which is where the loader resolves it too.
 */
export const sharedRootsOf = async (
  configPath: string,
  entries: readonly string[]
): Promise<readonly ListedSharedRoot[]> => {
  const configDir = dirname(resolve(configPath))
  return Promise.all(
    entries.map(async (entry) => ({ entry, root: await landingPathOf(resolve(configDir, entry)) }))
  )
}

/**
 * The refusal for a write into a listed shared folder, or `undefined` when
 * `path` (relative to the project) does not land in one. Judged before
 * anything is read, on where the path lands on disk.
 */
export const sharedFolderWriteRefusal = async (
  projectDir: string,
  roots: readonly ListedSharedRoot[],
  path: string
): Promise<string | undefined> => {
  const target = await landingPathOf(resolve(projectDir, path))
  const folder = roots.find(({ root }) => isWithin(root, target))
  if (folder === undefined) return undefined
  return (
    `Refused: ${path} is in the shared folder ${basename(folder.root)} ` +
    `(${folder.entry}), which other apps may read too. The config MCP never writes into a ` +
    'shared folder; edit it there by hand, or copy the file into this app. Nothing was written.'
  )
}

/**
 * The refusal for a candidate whose `sharedFolders` differs from the one on
 * disk, or `undefined` when the list is unchanged.
 */
export const sharedFoldersChangeRefusal = (
  before: readonly string[],
  after: readonly string[]
): string | undefined =>
  before.length === after.length && before.every((entry, index) => entry === after[index])
    ? undefined
    : 'Refused: the write changes sharedFolders, the folders outside this app it may read. ' +
      'The config MCP never changes that list; edit it by hand. Nothing was written.'

/** The `sharedFolders` written in a root config's text; none when it does not parse. */
const entriesOfRootText = (text: string, configPath: string): readonly string[] => {
  const format = detectFormat(configPath)
  if (format !== 'yaml' && format !== 'json') return []
  try {
    return sharedFolderEntriesOf(
      format === 'json' ? parseJsonContent(text) : parseYamlContent(text, Bun.YAML)
    )
  } catch {
    return []
  }
}

/** The `sharedFolders` the root config on disk lists today; none when it is not read. */
export const listedSharedFolders = async (
  configPath: string,
  env: Readonly<Record<string, string | undefined>> = process.env
): Promise<readonly string[]> =>
  entriesOfRootText(
    (await readRootConfig(configPath, env).catch(() => undefined)) ?? '',
    configPath
  )

/** The real folders the config on disk lists, resolved from its own folder. */
export const listedSharedRoots = async (
  configPath: string,
  env: Readonly<Record<string, string | undefined>> = process.env
): Promise<readonly ListedSharedRoot[]> =>
  sharedRootsOf(configPath, await listedSharedFolders(configPath, env))

/**
 * The refusal for a write the shared folders forbid: one into a listed
 * folder, or one to the root config that changes the list.
 */
export const sharedFoldersWriteRefusal = async (
  {
    projectDir,
    configPath,
    env,
  }: {
    readonly projectDir: string
    readonly configPath: string
    readonly env?: Readonly<Record<string, string | undefined>> | undefined
  },
  request: { readonly path: string; readonly content: string }
): Promise<string | undefined> => {
  const listed = await listedSharedFolders(configPath, env)
  const into = await sharedFolderWriteRefusal(
    projectDir,
    await sharedRootsOf(configPath, listed),
    request.path
  )
  if (into !== undefined) return into
  const [target, root] = await Promise.all([
    landingPathOf(resolve(projectDir, request.path)),
    landingPathOf(resolve(configPath)),
  ])
  return isSameFile(target, root)
    ? sharedFoldersChangeRefusal(listed, entriesOfRootText(request.content, configPath))
    : undefined
}

/**
 * `readOnly: true` for a listed config file read from a shared folder: one
 * outside the project, or one landing in a listed folder the project holds.
 */
export const readOnlyMark = async (
  projectDir: string,
  roots: readonly ListedSharedRoot[],
  file: string
): Promise<{ readonly readOnly?: true }> => {
  if (!isWithin(projectDir, file)) return { readOnly: true }
  const landing = await landingPathOf(file)
  return roots.some(({ root }) => isWithin(root, landing)) ? { readOnly: true } : {}
}

/** Whether `admitRef` lets the config point at `file`, a file it already does. */
export const admittedBy = async (
  admitRef: ConfigRefAdmission,
  roots: readonly ListedSharedRoot[],
  file: string
): Promise<boolean> => {
  const landing = await landingPathOf(file)
  return admitRef(file, landing, roots.find(({ root }) => isWithin(root, landing))?.root).then(
    () => true,
    () => false
  )
}
