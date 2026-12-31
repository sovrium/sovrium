/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The list `sovrium mcp --apps <file>` serves, read afresh on every call.
 *
 * The desktop app keeps the file and the engine only reads it: no app is ever
 * found by scanning the disk, and an app made, opened or removed in Sovrium is
 * reachable (or not) on the very next call. A list that cannot be read serves
 * no app, and nothing falls back to the working directory.
 *
 * Each listed app is then looked at where the list says it is, and only there:
 * its business name comes from its own config's root file (its display name,
 * else its name), and an app whose folder holds no config is listed as not
 * reachable under the name the list last saw. Nothing is searched for and
 * nothing is created.
 */

import { basename, join } from 'node:path'
import { lazyImportSchema } from '@/cli/runtime/lazy-modules'
import { detectFormat } from '@/domain/kernel/config-parsing/format-detection'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import {
  decodeAppsList,
  folderNameOf,
  type AppsListEntry,
  type ListedApp,
} from '@/domain/models/api/config'
import { parseYamlContent } from '@/domain/models/app/app-content-parsing'
import { readRootConfig } from '@/infrastructure/config/landing-read'
import { printStderr } from '@/infrastructure/logging/cli-output'

/** One listed app, with where its config is when it can be reached. */
export interface ServedApp {
  readonly listed: ListedApp
  /** The app's folder, absolute, exactly as the list names it. */
  readonly folder: string
  /** The config's root file, when the folder holds one. */
  readonly configPath: string | undefined
  /** The config's own `name`, when its root could be read. */
  readonly appName: string | undefined
}

/** The list as one call sees it: the apps, or why none is served. */
export type ServedApps =
  | { readonly kind: 'listed'; readonly apps: ReadonlyArray<ServedApp> }
  | { readonly kind: 'unreadable' }

/**
 * The names a config's root declares, or nothing when it cannot be read.
 *
 * The root ALONE, judged inside `folder` where it really lands: a root that
 * lands outside stays unread, and no file it references is opened.
 */
export const rootNamesOf = async (
  configPath: string,
  folder: string
): Promise<{ readonly name?: string; readonly displayName?: string }> => {
  const format = detectFormat(configPath)
  // A `.ts` root is a program: listing the apps never runs one.
  if (format !== 'yaml' && format !== 'json') return {}
  // Judged as the app's own engine judges it: inside its folder, where it really lands.
  const content = await readRootConfig(configPath, { SOVRIUM_PROJECT_DIR: folder }).catch(
    () => undefined
  )
  if (content === undefined) return {}
  const parsed = format === 'json' ? parseJsonText(content) : parseYamlOrUndefined(content)
  if (typeof parsed !== 'object' || parsed === null) return {}
  const { name, displayName } = parsed as Readonly<Record<string, unknown>>
  return { ...namedAs('name', name), ...namedAs('displayName', displayName) }
}

/** `{ [key]: value }` when `value` is a non-empty name, else nothing. */
const namedAs = <K extends string>(key: K, value: unknown): Partial<Record<K, string>> =>
  typeof value === 'string' && value !== '' ? ({ [key]: value } as Record<K, string>) : {}

const parseYamlOrUndefined = (content: string): unknown => {
  try {
    return parseYamlContent(content, Bun.YAML)
  } catch {
    return undefined
  }
}

/** One entry of the list, looked at in its own folder and nowhere else. */
const serveEntry = async (entry: AppsListEntry): Promise<ServedApp> => {
  const { discoverDefaultConfigFile } = await lazyImportSchema()
  const found = await discoverDefaultConfigFile(entry.folder).catch(() => undefined)
  const configPath = found === undefined ? undefined : join(entry.folder, found)
  const names = configPath === undefined ? {} : await rootNamesOf(configPath, entry.folder)
  return {
    listed: {
      id: entry.id,
      name: names.displayName ?? names.name ?? entry.name,
      folder: folderNameOf(entry.folder),
      reachable: configPath !== undefined,
    },
    folder: entry.folder,
    configPath,
    appName: names.name,
  }
}

/** Say on stderr why the list serves nothing, naming it. */
const unreadable = (listPath: string, why: string): ServedApps => {
  printStderr(
    `[mcp] The list of apps ${basename(listPath)} ${why}, so no app is served. ` +
      `It is the file Sovrium keeps for "Your apps": open Sovrium to write it again.`
  )
  return { kind: 'unreadable' }
}

/**
 * Read the list at `listPath` and look at each app it names, for ONE call.
 *
 * Entries the list holds but breaks the rules for are named on stderr and
 * skipped; the others are served.
 */
export const readServedApps = async (listPath: string): Promise<ServedApps> => {
  const text = await Bun.file(listPath)
    .text()
    .catch(() => undefined)
  if (text === undefined) return unreadable(listPath, 'could not be read')
  const list = decodeAppsList(parseJsonText(text))
  if (list === undefined) return unreadable(listPath, 'is not a list of apps of version 1')
  list.skipped.forEach((index) =>
    printStderr(
      `[mcp] ${basename(listPath)}: entry ${String(index + 1)} was skipped: it needs an id of ` +
        `letters, digits, "-" or "_" not used by an earlier entry, an absolute folder and a name.`
    )
  )
  return { kind: 'listed', apps: await Promise.all(list.apps.map(serveEntry)) }
}
