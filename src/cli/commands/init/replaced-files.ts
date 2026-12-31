/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium init --force` over a project that is there: which files of the
 * scaffold are its configuration, and writing those over the project's, a copy
 * of each one replaced kept in the project's config history first.
 *
 * Only the files the scaffold's root file reaches are replaced. Everything
 * else in the project stays: its records, its `seed/` and `public/`, and each
 * configuration file that was added since, which nothing names any more.
 */

import { mkdir } from 'node:fs/promises'
import { join, posix, resolve } from 'node:path'
import { reachableFiles } from '@/domain/kernel/config-parsing/ref-write-back'
import { readYaml } from '@/domain/kernel/config-parsing/yaml-open-path'
import { checkDestination, replaceFile, requireReplaceable } from '../history-restore-write'

/** The root file of a scaffold. */
const ROOT = 'app.yaml'

/** The configuration files among `texts` (by path in the project): the root and every file it leads to. */
export const configurationFilesOf = (texts: ReadonlyMap<string, string>): readonly string[] => {
  const graph = {
    root: ROOT,
    target: (from: string, ref: string) => posix.join(posix.dirname(from), ref),
  }
  const trees = new Map([...texts].map(([path, text]) => [path, readYaml(text)] as const))
  return [...reachableFiles(graph, trees)].filter((path) => texts.has(path)).toSorted()
}

/** Why the files could not be put in the project; nothing was written. */
export interface NotReplaced {
  readonly headline: string
  readonly guidance: string
}

type Env = Readonly<Record<string, string | undefined>>

/** Keep what `paths` hold now as a version of the project's history. */
const keepReplaced = async (
  projectDir: string,
  paths: readonly string[],
  given: Env
): Promise<void> => {
  const [{ inAppEnv }, { readGraphFiles }, made, history] = await Promise.all([
    import('../app-prelude-record-counts'),
    import('../config-history-copy'),
    import('../config-history-made'),
    import('../config-snapshot-history'),
  ])
  const { env } = await inAppEnv({ projectDir, env: given })
  const dir = history.historyDir(env)
  const root = join(projectDir, ROOT)
  // The root is in every version, changed or not: a version with none is no state of the app.
  const files = [...new Set([ROOT, ...paths])].map((path) => join(projectDir, path))
  await history.writeVersion(
    root,
    await readGraphFiles(root, files),
    { source: 'before-restore' },
    dir
  )
  // The scaffold's own from now on, whatever wrote them before.
  const created = Object.entries(await made.readMadeFiles(dir, projectDir))
  await made.saveMadeFiles(
    dir,
    projectDir,
    Object.fromEntries(created.filter(([path]) => !paths.includes(path)))
  )
}

/**
 * Write `files` (text by path in the project) over the project's own, after a
 * copy of every one it changes was kept in the history. Nothing is written
 * when one cannot be replaced, or when the copy cannot be kept.
 */
export const replaceProjectFiles = async (
  targetDir: string,
  files: ReadonlyMap<string, string>,
  env: Env = process.env
): Promise<NotReplaced | undefined> => {
  const projectDir = resolve(targetDir)
  const states = await Promise.all(
    [...files].map(async ([path, text]) => {
      const { kind } = await checkDestination(projectDir, path)
      const held = Bun.file(join(projectDir, path))
      const exists = kind === 'ok' && (await held.exists())
      return { path, kind, isChanged: exists && (await held.text()) !== text }
    })
  )
  const refused = states.find(({ kind }) => kind !== 'ok')
  if (refused !== undefined)
    return {
      headline: `${join(projectDir, refused.path)} cannot be replaced, so nothing was written.`,
      guidance:
        'It is a link, not a plain file, or it belongs to another account. Move it, then run init again.',
    }
  const changed = states.flatMap(({ path, isChanged }) => (isChanged ? [path] : []))
  try {
    if (changed.length > 0) await keepReplaced(projectDir, changed, env)
  } catch (error) {
    return {
      headline: 'No copy of the files to replace could be kept, so nothing was written.',
      guidance: error instanceof Error ? error.message : String(error),
    }
  }
  await mkdir(projectDir, { recursive: true })
  // The root last: until it lands, the app is made of the files it named.
  const ordered = [...files].toSorted(([a], [b]) => Number(a === ROOT) - Number(b === ROOT))
  for (const [path, text] of ordered)
    await replaceFile(join(projectDir, path), new TextEncoder().encode(text), {
      root: projectDir,
      beforeRename: () => requireReplaceable(projectDir, path),
    })
  return undefined
}
