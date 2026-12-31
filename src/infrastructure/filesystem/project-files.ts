/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where a path written from the project folder really leads.
 *
 * The one judgement behind every file a page reads by path: `customHTML.htmlSrc`,
 * `markdown.file`, `source.file` and the articles of a `contentDir`. The spelling
 * is judged by the rule the config was accepted with (`isProjectFilePath`), which
 * matters again here because an `htmlSrc` can be filled from the page address.
 * Then links are followed on both sides, the file and the project folder, so what
 * counts is where the file really is. Two kinds of file are the project's without
 * being its content, and name nothing here either: one below a name starting with
 * a dot, and one in the data directory. The server reads through
 * `infrastructure/markdown/page-files`; `sovrium validate` asks the same question
 * to warn about what the server would not find.
 */

import { realpath, stat } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { isProjectFilePath } from '@/domain/models/app/pages/page-file-path'
import {
  DEFAULT_DATA_DIR,
  defaultEncryptionKeyPath,
  defaultSqliteDbPath,
  parseDataDir,
} from '@/domain/models/process-env/data-dir'
import { isPathWithin } from '@/domain/models/process-env/desktop'
import {
  foldCase,
  ignoresLetterCase,
  isHiddenName,
} from '@/infrastructure/filesystem/name-comparison'

type Env = Readonly<Record<string, string | undefined>>

/** The real path a project path leads to, or why it names nothing of the project's content. */
type ProjectFileLocation =
  | { readonly kind: 'inside'; readonly landing: string }
  | { readonly kind: 'missing' }
  /** `within`: the hidden name or the data directory that holds it, when it is in the project. */
  | { readonly kind: 'outside'; readonly within?: string }

/** The project folder with its links followed, and the real path of each place of runtime data. */
interface ProjectFolder {
  readonly dir: string
  readonly real: string | undefined
  readonly dataPlaces: readonly string[]
}

const realPathOf = (path: string): Promise<string | undefined> =>
  realpath(path).catch(() => undefined)

/** Whether `place` is `path` or holds it, letter case left out where the volume leaves it out. */
const holds = async (place: string, path: string): Promise<boolean> =>
  isPathWithin(place, path) ||
  (isPathWithin(foldCase(place), foldCase(path)) && (await ignoresLetterCase(dirname(place))))

/**
 * The project folder, resolved once for every path judged against it. The data
 * directory is the one the environment names and the default one. A data
 * directory that holds the project is no place inside it: only the database and
 * the key an install writes there are.
 */
const projectFolderAt = async (dir: string, env: Env): Promise<ProjectFolder> => {
  const [real, ...places] = await Promise.all(
    [
      dir,
      parseDataDir(env),
      join(dir, DEFAULT_DATA_DIR),
      defaultEncryptionKeyPath(env),
      defaultSqliteDbPath(env),
    ].map(realPathOf)
  )
  if (real === undefined) return { dir, real, dataPlaces: [] }
  const inside = await Promise.all(
    [...new Set(places)].map(async (place) =>
      place === undefined || (await holds(place, real)) ? [] : [place]
    )
  )
  return { dir, real, dataPlaces: inside.flat() }
}

/** The data place holding the file at `landing`, named from the project folder. */
const dataPlaceOf = async (
  { dataPlaces }: ProjectFolder,
  real: string,
  landing: string
): Promise<string | undefined> => {
  const held = await Promise.all(dataPlaces.map((place) => holds(place, landing)))
  const place = dataPlaces[held.indexOf(true)]
  return place === undefined ? undefined : relative(real, place).split(sep).join('/')
}

/** Judge `path` against the project folder, as it is spelled and then where it lands. */
const locateBelow = async (folder: ProjectFolder, path: string): Promise<ProjectFileLocation> => {
  if (!isProjectFilePath(path)) return { kind: 'outside' }
  const spelled = path.split('/').find(isHiddenName)
  if (spelled !== undefined) return { kind: 'outside', within: spelled }
  const { dir, real } = folder
  const landing = await realPathOf(resolve(dir, path))
  if (landing === undefined || real === undefined) return { kind: 'missing' }
  if (!isPathWithin(real, landing)) return { kind: 'outside' }
  const within =
    relative(real, landing).split(sep).find(isHiddenName) ??
    (await dataPlaceOf(folder, real, landing))
  return within === undefined ? { kind: 'inside', landing } : { kind: 'outside', within }
}

/**
 * The real path of each file, in order; `undefined` for one that is missing,
 * really outside the project folder, or no content of it. `env` names the data
 * directory.
 */
export const landProjectFiles = async (
  projectDir: string,
  paths: readonly string[],
  env: Env = process.env
): Promise<readonly (string | undefined)[]> => {
  const folder = await projectFolderAt(projectDir, env)
  const located = await Promise.all(paths.map((path) => locateBelow(folder, path)))
  return located.map((location) => (location.kind === 'inside' ? location.landing : undefined))
}

/**
 * Whether `path` names a file (or a directory) of the project, names nothing
 * there, or leads outside its content: out of the folder, below a hidden name or
 * into the data directory.
 */
export const projectFileState = async (
  projectDir: string,
  path: string,
  expected: 'file' | 'directory',
  env: Env = process.env
): Promise<'present' | 'missing' | 'outside'> => {
  const location = await locateBelow(await projectFolderAt(projectDir, env), path)
  if (location.kind !== 'inside') return location.kind
  const isExpected = await stat(location.landing).then(
    (stats) => (expected === 'file' ? stats.isFile() : stats.isDirectory()),
    () => false
  )
  return isExpected ? 'present' : 'missing'
}

/**
 * The hidden name, or the data directory, that holds the file `path` names in
 * the project; `undefined` for any other path.
 */
export const heldWithin = async (
  projectDir: string,
  path: string,
  env: Env = process.env
): Promise<string | undefined> => {
  const location = await locateBelow(await projectFolderAt(projectDir, env), path)
  return location.kind === 'outside' ? location.within : undefined
}
