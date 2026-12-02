/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium import --pages` — the shell partial a starter page joins.
 *
 * The loaded config has every `$ref` resolved, so which component of a page was
 * a partial can only be read from the files as written: the root config, and
 * each page file it `$ref`s. A partial is named by the file it points at, so two
 * pages in different folders including the same `_shell.yaml` share it, and the
 * starter page, written into the root config, points at it from there.
 *
 * Read only from a YAML or JSON root; a TypeScript root has no `$ref` to share.
 */

import { readFile } from 'node:fs/promises'
import { dirname, relative, resolve } from 'node:path'
import {
  isShellPage,
  nodeAtShellPlace,
  sharedShellOf,
  showsOwnTable,
  type PageShellRefs,
  type ShellFrame,
  type StarterShell,
  type StarterShellRef,
} from '@/domain/models/import/starter-page-service'
import { listOf } from './plan-merge'

type Json = Readonly<Record<string, unknown>>

const isRef = (value: unknown): value is { readonly $ref: string } =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Json)['$ref'] === 'string' &&
  Object.keys(value).length === 1

const readRaw = async (path: string): Promise<unknown> =>
  Bun.YAML.parse(await readFile(path, 'utf-8')) as unknown

/** A page as written, and the folder its `$ref`s are read from. */
const writtenPage = async (
  page: unknown,
  rootDir: string
): Promise<{ readonly page: unknown; readonly dir: string }> => {
  if (!isRef(page)) return { page, dir: rootDir }
  const file = resolve(rootDir, page.$ref)
  return { page: await readRaw(file), dir: dirname(file) }
}

/**
 * The `$ref` components among the given siblings and inside their containers, each
 * named by its file from the root folder, with the containers it is nested in.
 */
const refsAmong = (
  siblings: readonly unknown[],
  frame: readonly ShellFrame[],
  dir: string,
  rootDir: string
): readonly StarterShellRef[] =>
  siblings.flatMap((component: unknown, at): readonly StarterShellRef[] => {
    if (isRef(component)) {
      const ref = `./${relative(rootDir, resolve(dir, component.$ref))}`
      return [frame.length === 0 ? { ref, at } : { ref, at, frame }]
    }
    if (typeof component !== 'object' || component === null) return []
    const { type, element, props, children } = component as Json
    if (!Array.isArray(children)) return []
    const container: ShellFrame = {
      at,
      type,
      ...(element === undefined ? {} : { element }),
      ...(props === undefined ? {} : { props }),
    }
    return refsAmong(children, [...frame, container], dir, rootDir)
  })

/** The `$ref` components a written page includes, at any depth. */
const refsOf = (page: unknown, dir: string, rootDir: string): readonly StarterShellRef[] => {
  const components = (page as Json | undefined)?.['components']
  return Array.isArray(components) ? refsAmong(components, [], dir, rootDir) : []
}

/**
 * The shell partial every page showing one of the config's own tables includes,
 * with what it resolves to; none when they share none, or when the config is not
 * YAML or JSON, or a file cannot be read: a starter page is then drawn bare.
 */
export const readStarterShell = async (
  configPath: string,
  parsed: unknown
): Promise<StarterShell | undefined> => {
  if (!/\.(ya?ml|json)$/i.test(configPath)) return undefined
  try {
    const rootDir = dirname(resolve(configPath))
    const written = (await readRaw(configPath)) as Json | undefined
    const rawPages = Array.isArray(written?.['pages']) ? written['pages'] : []
    const loaded = listOf(parsed, 'pages')
    const tables = new Set(listOf(parsed, 'tables').map((table) => String(table['name'])))
    const pages: readonly PageShellRefs[] = await Promise.all(
      rawPages.map(async (raw: unknown, index): Promise<PageShellRefs> => {
        const { page, dir } = await writtenPage(raw, rootDir)
        return {
          showsTable: showsOwnTable(loaded[index], tables),
          refs: refsOf(page, dir, rootDir),
        }
      })
    )
    const shell = sharedShellOf(pages)
    if (shell === undefined) return undefined
    const owner = pages.findIndex(isShellPage)
    const components = loaded[owner]?.['components']
    const content = Array.isArray(components) ? nodeAtShellPlace(components, shell) : undefined
    return content === undefined ? undefined : { ...shell, content }
  } catch {
    // A page file that cannot be read leaves the starter page bare; the import's
    // own load has already judged the config, so nothing is hidden by this.
    return undefined
  }
}
