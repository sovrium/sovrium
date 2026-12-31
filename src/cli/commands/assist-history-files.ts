/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The app as a set of files: what a builder window keeps before a change, and
 * what putting it back has to write.
 *
 * Only the files the app may write are in the set: one outside the project
 * folder, reached through a link to elsewhere, or in a protected place is never
 * changed by a request, so there is nothing of it to put back.
 */

import { readFile } from 'node:fs/promises'
import { relative } from 'node:path'
import { graphEnvOf, loadConfigGraph } from './mcp-config-graph'
import { isRefusal, locateReadable } from './mcp-config-write-files'
import { refAdmission, refsLeftOut } from './mcp-config-write-guards'
import type { ConfigWriteContext } from './mcp-config-write'

/** Each file's text, by its path in the project. */
export type AppFiles = Readonly<Record<string, string>>

/** The root file, by the path it goes by in the project. */
export const rootPathOf = (context: Readonly<ConfigWriteContext>): string =>
  relative(context.projectDir, context.configPath)

/** The text of a file the app may write, or nothing when it may not or there is none. */
const ownText = async (
  context: Readonly<ConfigWriteContext>,
  path: string
): Promise<string | undefined> => {
  const located = await locateReadable(context, path)
  if (isRefusal(located)) return undefined
  return readFile(located.absolutePath, 'utf-8').catch(() => undefined)
}

/**
 * The files the app is made of now, and those of `also` that are still on disk:
 * a file a change stopped using is compared as it is, not taken for gone.
 */
export const readAppFiles = async (
  context: Readonly<ConfigWriteContext>,
  also: readonly string[] = []
): Promise<AppFiles | undefined> => {
  const env = context.env ?? process.env
  const admitRef = refsLeftOut(refAdmission(context.projectDir, env))
  const graph = await loadConfigGraph(
    context.configPath,
    undefined,
    graphEnvOf(context),
    admitRef
  ).catch(() => undefined)
  if (graph === undefined) return undefined
  const used = graph.files.map((file) => relative(context.projectDir, file))
  const paths = [...new Set([...used, ...also])]
  const texts = await Promise.all(paths.map(async (path) => ownText(context, path)))
  return Object.fromEntries(
    paths.flatMap((path, index) => {
      const text = texts[index]
      return text === undefined ? [] : [[path, text]]
    })
  )
}

/** The paths of `files` that `now` does not hold as they are there, in path order. */
export const pathsToPutBack = (files: AppFiles, now: AppFiles): readonly string[] =>
  Object.keys(files)
    .filter((path) => files[path] !== now[path])
    .toSorted()
