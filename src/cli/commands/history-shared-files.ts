/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The config history and the folders an app lists under `sharedFolders`.
 *
 * A version records each shared file the config read under
 * `shared/<folder name>/<path in the folder>`, beside the app's own files.
 * Reading a version maps a `$ref` into a listed folder onto that copy; a
 * restore compares the copy with the file where it lives today and never
 * writes it, since a shared folder belongs to every app that lists it.
 */

import { readFile, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'
import { detectFormat } from '@/domain/kernel/config-parsing/format-detection'
import { parseJsonContent, parseYamlContent } from '@/domain/models/app/app-content-parsing'
import { isPathWithin as isWithin } from '@/domain/models/process-env/desktop'
import { confinementFor } from '@/infrastructure/config/shared-folders'

/** Where shared files sit inside a version. */
export const VERSION_SHARED_PREFIX = 'shared/'

/** One listed folder, as the root config writes it and as a version names it. */
export interface ListedFolder {
  /** The entry as written, relative to the app's folder. */
  readonly entry: string
  /** The folder's name, which is its directory inside `shared/`. */
  readonly label: string
}

/** A listed folder located on disk. */
interface LocatedFolder extends ListedFolder {
  readonly root: string
}

/** The `sharedFolders` written in a root config's text; none for a TypeScript or unreadable root. */
export const entriesOfRootText = (text: string, rootFile: string): readonly string[] => {
  const format = detectFormat(rootFile)
  if (format !== 'yaml' && format !== 'json') return []
  try {
    const parsed: unknown =
      format === 'json' ? parseJsonContent(text) : parseYamlContent(text, Bun.YAML)
    const value =
      typeof parsed === 'object' && parsed !== null
        ? (parsed as Readonly<Record<string, unknown>>)['sharedFolders']
        : undefined
    return Array.isArray(value)
      ? value.filter((entry): entry is string => typeof entry === 'string')
      : []
  } catch {
    return []
  }
}

const listedOf = (entries: readonly string[]): readonly ListedFolder[] =>
  entries.map((entry) => ({ entry, label: basename(normalize(entry)) }))

/**
 * The folders the root config at `rootFile` lists, located on disk; none when
 * it lists none or the list does not hold (the load refuses that on its own).
 */
export const locateSharedFolders = async (
  rootFile: string,
  captured?: ReadonlyMap<string, Uint8Array>
): Promise<readonly LocatedFolder[]> => {
  const bytes = captured?.get(rootFile) ?? (await readFile(rootFile).catch(() => undefined))
  if (bytes === undefined) return []
  const entries = entriesOfRootText(Buffer.from(bytes).toString('utf-8'), rootFile)
  if (entries.length === 0) return []
  const confinement = await confinementFor(rootFile, entries).catch(() => undefined)
  return (confinement?.folders ?? []).map((folder) => ({
    entry: folder.entry,
    label: folder.label,
    root: folder.root,
  }))
}

/** Where a shared file sits in a version, or `undefined` for a file in no listed folder. */
export const versionPathOfShared = async (
  folders: readonly LocatedFolder[],
  file: string
): Promise<string | undefined> => {
  if (folders.length === 0) return undefined
  const real = await realpath(file).catch(() => resolve(file))
  const folder = folders.find((candidate) => isWithin(candidate.root, real))
  return folder === undefined
    ? undefined
    : `${VERSION_SHARED_PREFIX}${folder.label}/${relative(folder.root, real).split(sep).join('/')}`
}

/** The folders a version's root lists, read from the version itself. */
export const versionListedFolders = async (
  directory: string,
  root: string | undefined
): Promise<readonly ListedFolder[]> => {
  if (root === undefined) return []
  const text = await readFile(join(directory, root), 'utf-8').catch(() => '')
  return listedOf(entriesOfRootText(text, root))
}

/** The listed folder and the path inside it a version file is the copy of, if any. */
const sharedPartOf = (
  folders: readonly ListedFolder[],
  file: string
): { readonly folder: ListedFolder; readonly rest: string } | undefined => {
  const folder = folders.find((candidate) =>
    file.startsWith(`${VERSION_SHARED_PREFIX}${candidate.label}/`)
  )
  return folder === undefined
    ? undefined
    : { folder, rest: file.slice(`${VERSION_SHARED_PREFIX}${folder.label}/`.length) }
}

/** Whether a version file is the copy of a shared file. */
export const isSharedVersionFile = (folders: readonly ListedFolder[], file: string): boolean =>
  sharedPartOf(folders, file) !== undefined

/**
 * The absolute path a version file stands for, given the app's folder: the
 * shared file where it lives today, or the app's own file.
 */
export const livePathOf = (
  folders: readonly ListedFolder[],
  projectDir: string,
  file: string
): string => {
  const shared = sharedPartOf(folders, file)
  return shared === undefined
    ? join(projectDir, file)
    : resolve(projectDir, shared.folder.entry, shared.rest)
}

/**
 * Whether a `$ref` written in the version file `fromFile` reaches into a
 * listed folder: the version holds that file under `shared/`.
 */
export const reachesListedFolder = (
  folders: readonly ListedFolder[],
  fromFile: string,
  ref: string
): boolean => {
  if (isAbsolute(ref)) return false
  const target = normalize(join(dirname(fromFile), ref))
  return folders.some((folder) => {
    const root = normalize(folder.entry)
    return target.startsWith(`${root}${sep}`)
  })
}
