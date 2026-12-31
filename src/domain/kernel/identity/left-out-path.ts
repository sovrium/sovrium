/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isEnvironmentFilePath } from '@/domain/kernel/identity/environment-file'
import { openedName, opensAs } from '@/domain/kernel/identity/opened-name'

/**
 * What a project made from somebody else's files never gets from them.
 *
 * Three kinds of files are never taken from a source: an environment file,
 * which sets one server's own settings; a server's own files, whether in a
 * `.sovrium` or where its settings put them; and the settings of a version
 * control tool, which acts on them without asking. `sovrium init` from a
 * repository or a bundle, `sovrium restore`, `sovrium bundle` and a host writing
 * a release all leave them out by this one rule, write everything else, and
 * name what they left out.
 */

export type LeftOutKind = 'environment-file' | 'data-directory' | 'version-control'

/** One thing left out, by the path it is named by: the file, or a whole folder once. */
export interface LeftOutPath {
  readonly kind: LeftOutKind
  readonly path: string
}

/**
 * Where, inside a project, a server's settings put its files: each place
 * relative to the project, `''` for the project folder itself.
 */
export interface ServerPlaces {
  /** Folders a server keeps its data in (`SOVRIUM_DATA_DIR`). */
  readonly dataFolders: readonly string[]
  /** Folders a server keeps its lock in (`SOVRIUM_LOCK_DIR`). */
  readonly lockFolders: readonly string[]
  /** Database files (`DATABASE_URL`). */
  readonly databases: readonly string[]
  /** Folders a server keeps the uploads in (`STORAGE_LOCAL_DIRECTORY`); only a bundle leaves them out. */
  readonly uploadsFolders: readonly string[]
  /** Files and folders left out whole, whatever they hold ({@link everythingServersKeep}). */
  readonly wholePlaces?: readonly string[]
}

/** No place but the default one, `.sovrium`, which is left out by name. */
export const NO_SERVER_PLACES: ServerPlaces = {
  dataFolders: [],
  lockFolders: [],
  databases: [],
  uploadsFolders: [],
}

/** Left out whole, in any folder. */
const DATA_DIRECTORY = '.sovrium'

/** The folders, or files, git and Mercurial read their settings from, left out whole in any folder. */
const VERSION_CONTROL = ['.git', '.hg'] as const

const LOCK_FILE = 'lock'

/** A SQLite database and the files it keeps beside itself. */
const databaseFiles = (name: string): readonly string[] => [
  name,
  `${name}-wal`,
  `${name}-shm`,
  `${name}-journal`,
]

/**
 * What decides something in a data folder: who can sign in and every record,
 * what the server trusts, which process is taken for the running server, and
 * the sessions an automation's browser is signed in with. The rest a server
 * writes there decides nothing, and people keep files of their own beside it.
 */
const DATA_FILES = [
  ...databaseFiles('database.db'),
  'encryption-key',
  LOCK_FILE,
  'browser-sessions',
] as const

/** The rest of what a server writes in its data folder. */
const OTHER_DATA_FILES = [
  'storage',
  'history',
  'reports',
  'heap-snapshots',
  'search-index',
  'tmp',
  'output.css',
  'status.json',
] as const

/**
 * The same places with all a server writes in them, for an archive made to be
 * shared: every name of a data folder, and the uploads whole. A file somebody
 * else keeps in a data folder is still nobody's but theirs, so it is not one.
 */
export const everythingServersKeep = (places: ServerPlaces): ServerPlaces => ({
  ...places,
  wholePlaces: [
    ...places.uploadsFolders,
    ...places.dataFolders.flatMap((folder) =>
      OTHER_DATA_FILES.map((name) => (folder === '' ? name : `${folder}/${name}`))
    ),
  ],
})

/** Whether `name`, directly in a data folder, is one of the files that decide something there. */
export const isDataFileName = (name: string): boolean =>
  DATA_FILES.some((reserved) => opensAs(name, reserved))

/** Whether `name`, one name without a folder, is a data directory's, whatever the letter case. */
export const isDataDirectoryName = (name: string): boolean => opensAs(name, DATA_DIRECTORY)

const isVersionControlName = (name: string): boolean =>
  VERSION_CONTROL.some((reserved) => opensAs(name, reserved))

/** The steps of a path; a backslash separates folders too, as it does on Windows. */
const stepsOf = (path: string): readonly string[] =>
  path.split(/[/\\]/).filter((step) => step !== '' && step !== '.')

/** Whether `steps` start with `place`, each name as a disk opens it (`opensAs`). */
const startsAt = (steps: readonly string[], place: readonly string[]): boolean =>
  place.every((step, index) => opensAs(steps[index] ?? '', step))

/** How many steps of a path name one of `names` directly in `folder`; `0` when it is none of them. */
const stepsIntoFolder = (
  steps: readonly string[],
  folder: readonly string[],
  names: readonly string[]
): number => {
  const name = steps[folder.length]
  return name !== undefined &&
    startsAt(steps, folder) &&
    names.some((reserved) => opensAs(name, reserved))
    ? folder.length + 1
    : 0
}

/** For each place of a server's files, how many steps of a path name one of them; `0` for none. */
const stepsIntoServerFiles = (
  steps: readonly string[],
  { dataFolders, lockFolders, databases, wholePlaces = [] }: ServerPlaces
): readonly number[] => [
  // The project folder itself is no such place: that would leave out everything.
  ...wholePlaces.map((whole) => (startsAt(steps, stepsOf(whole)) ? stepsOf(whole).length : 0)),
  steps.findIndex(isDataDirectoryName) + 1,
  ...dataFolders.map((folder) => stepsIntoFolder(steps, stepsOf(folder), DATA_FILES)),
  ...lockFolders.map((folder) => stepsIntoFolder(steps, stepsOf(folder), [LOCK_FILE])),
  ...databases.map((file) => {
    const place = stepsOf(file)
    const name = place.at(-1)
    return name === undefined ? 0 : stepsIntoFolder(steps, place.slice(0, -1), databaseFiles(name))
  }),
]

/** The first bytes of a `HEAD` file: a `ref:` line, or a commit id of either length git writes. */
const REPOSITORY_HEAD = /^(?:ref:|[0-9a-f]{40})/i

/**
 * Whether a file makes git take the folder it sits in for a repository, whatever
 * the folder is called: its `HEAD`. Without it git reads nothing there.
 */
const isRepositoryHead = (name: string, bytes: Uint8Array | undefined): boolean =>
  openedName(name) === 'head' &&
  bytes !== undefined &&
  REPOSITORY_HEAD.test(new TextDecoder('latin1').decode(bytes.subarray(0, 40)))

/**
 * Whether `path` is an environment file of a project that sits at `place` in
 * the same folder as the path, `''` for the folder itself. One that lies
 * outside the project is not: it is whatever its owner put there.
 */
export const isEnvironmentFileOfProject = (path: string, place: string): boolean => {
  const [steps, project] = [stepsOf(path), stepsOf(place)]
  return startsAt(steps, project) && isEnvironmentFilePath(steps.slice(project.length).join('/'))
}

/** Whether a file of this name is known by its content too, so its bytes must be given. */
export const isKnownByContent = (path: string): boolean =>
  openedName(stepsOf(path).at(-1) ?? '') === 'head'

/**
 * Why `path`, relative to a project, is left out, or `undefined` when it is
 * written. A folder left out whole is named by its own path, never by the files
 * in it; of two reasons, the one that names the folder nearest the root counts.
 *
 * `bytes` are the file's: only a `HEAD` is judged by them ({@link isKnownByContent}).
 */
export const leftOutPathOf = (
  path: string,
  places: ServerPlaces = NO_SERVER_PLACES,
  bytes?: Uint8Array
): LeftOutPath | undefined => {
  const steps = stepsOf(path)
  const versionControl = steps.findIndex(isVersionControlName) + 1
  const head = isRepositoryHead(steps.at(-1) ?? '', bytes) ? steps.length : 0
  const [nearest] = [
    ...stepsIntoServerFiles(steps, places).map((depth) => ({
      kind: 'data-directory' as const,
      depth,
    })),
    { kind: 'version-control' as const, depth: versionControl },
    { kind: 'version-control' as const, depth: head },
  ]
    .filter(({ depth }) => depth > 0)
    .toSorted((one, other) => one.depth - other.depth)
  if (nearest !== undefined) {
    return { kind: nearest.kind, path: steps.slice(0, nearest.depth).join('/') }
  }
  return isEnvironmentFilePath(path)
    ? { kind: 'environment-file', path: path.replaceAll('\\', '/') }
    : undefined
}

/** The items to write, and what is left out of them, one entry per path it is named by. */
export interface SortedOut<T> {
  readonly kept: readonly T[]
  readonly leftOut: readonly LeftOutPath[]
}

/** How an item is judged: its path in the project, and its bytes when its content counts. */
export interface JudgedBy<T> {
  readonly pathOf: (item: T) => string
  /** Asked only for a path {@link isKnownByContent}. */
  readonly bytesOf: (item: T) => Uint8Array | undefined
}

/** Sort `items` by the path each has in the project ({@link leftOutPathOf}). */
export const sortOutPaths = <T>(
  items: readonly T[],
  { pathOf, bytesOf }: JudgedBy<T>,
  places: ServerPlaces = NO_SERVER_PLACES
): SortedOut<T> => {
  const judged = items.map((item) => {
    const path = pathOf(item)
    const bytes = isKnownByContent(path) ? bytesOf(item) : undefined
    return { item, out: leftOutPathOf(path, places, bytes) }
  })
  const named = new Map(
    judged.flatMap(({ out }) => (out === undefined ? [] : [[`${out.kind}:${out.path}`, out]]))
  )
  return {
    kept: judged.filter(({ out }) => out === undefined).map(({ item }) => item),
    leftOut: [...named.values()],
  }
}
