/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import * as path from 'node:path'

/**
 * The rules an app's `sharedFolders` list must satisfy, and the test every
 * file of its config graph must pass once the list exists.
 *
 * Pure path arithmetic over REAL paths: the caller resolves symbolic links
 * (and reads whether each folder exists) before asking, so a `../` or a link
 * that leaves a folder is judged by where it lands.
 */

/** `candidate` is `root` itself or sits beneath it (both absolute). */
const isPathWithin = (root: string, candidate: string): boolean => {
  const relative = path.relative(root, candidate)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

/**
 * System folders no app may list. Compared on real paths, so macOS's
 * `/etc` (a link to `/private/etc`) is listed under both spellings.
 */
export const SYSTEM_FOLDERS: ReadonlyArray<string> = [
  '/etc',
  '/usr',
  '/bin',
  '/sbin',
  '/boot',
  '/dev',
  '/proc',
  '/sys',
  '/System',
  '/private/etc',
  'C:\\Windows',
]

/** One entry of the list, as the loader found it on disk. */
export interface SharedFolderProbe {
  /** The entry exactly as written in the config. */
  readonly entry: string
  /** Its real absolute path, or `undefined` when nothing exists there. */
  readonly realPath: string | undefined
  /** Whether that path is a directory. */
  readonly isDirectory: boolean
}

/** A listed folder that passed every rule. */
export interface SharedFolder {
  readonly entry: string
  /** Real absolute path of the folder. */
  readonly root: string
  /** The folder's name: how archives and reports label it. */
  readonly label: string
}

/** Whether an entry has the shape of a relative path written with `/`. */
const isRelativeEntry = (entry: string): boolean =>
  entry.length > 0 &&
  !entry.startsWith('/') &&
  !entry.startsWith('~') &&
  !entry.includes('\\') &&
  !/^[A-Za-z]:/.test(entry) &&
  entry.split('/').every((segment) => segment !== '')

const quoted = (entry: string): string => `"${entry}"`

/** Why one probed entry is refused on its own, or `undefined`. */
const ownProblem = (
  probe: SharedFolderProbe,
  appDir: string,
  homeDir: string
): string | undefined => {
  const name = quoted(probe.entry)
  if (!isRelativeEntry(probe.entry)) {
    return `${name} must be a path relative to the config's folder, written with '/' (e.g. '../../brand-kit')`
  }
  const root = probe.realPath
  if (root === undefined) return `${name} does not exist`
  if (!probe.isDirectory) return `${name} is not a folder`
  if (isPathWithin(appDir, root)) return `${name} is the app's own folder or a folder inside it`
  if (isPathWithin(root, appDir)) return `${name} contains the app's folder`
  if (isPathWithin(root, homeDir) || path.dirname(root) === root) {
    return `${name} is the home folder, the filesystem root or a folder that contains one`
  }
  if (SYSTEM_FOLDERS.some((system) => isPathWithin(system, root))) {
    return `${name} is a system folder`
  }
  return undefined
}

/** Problems between entries that each passed alone: overlaps and shared names. */
const pairProblems = (folders: ReadonlyArray<SharedFolder>): ReadonlyArray<string> =>
  folders.flatMap((folder, index) =>
    folders.slice(0, index).flatMap((earlier): ReadonlyArray<string> => {
      if (folder.root === earlier.root) {
        return [`${quoted(folder.entry)} names the same folder as ${quoted(earlier.entry)}`]
      }
      if (isPathWithin(earlier.root, folder.root)) {
        return [`${quoted(folder.entry)} is inside ${quoted(earlier.entry)}`]
      }
      if (isPathWithin(folder.root, earlier.root)) {
        return [`${quoted(earlier.entry)} is inside ${quoted(folder.entry)}`]
      }
      if (folder.label === earlier.label) {
        return [
          `${quoted(folder.entry)} and ${quoted(earlier.entry)} are both named "${folder.label}"; ` +
            'two shared folders need different names',
        ]
      }
      return []
    })
  )

/**
 * Listed folders whose name the app already uses for a folder of its own
 * under `shared/`. The config history keeps a listed folder's files under
 * `shared/<name>/` beside the app's own files, so the two would be one path.
 */
const appFolderProblems = (
  folders: ReadonlyArray<SharedFolder>,
  appSharedNames: ReadonlySet<string>
): ReadonlyArray<string> =>
  folders
    .filter((folder) => appSharedNames.has(folder.label))
    .map(
      (folder) =>
        `${quoted(folder.entry)} is named "${folder.label}", and the app holds its own folder ` +
        `shared/${folder.label}; the config history keeps a shared folder's files under ` +
        `shared/<name>/, so rename one of the two`
    )

/** The result of judging a list: the accepted folders, or every problem found. */
export type SharedFolderVerdict =
  | { readonly ok: true; readonly folders: ReadonlyArray<SharedFolder> }
  | { readonly ok: false; readonly problems: ReadonlyArray<string> }

/**
 * Judge an app's `sharedFolders` list.
 *
 * @param appDir - real path of the folder holding the root config
 * @param homeDir - real path of the user's home folder
 * @param appSharedNames - the folders the app holds under its own `shared/`
 */
export const judgeSharedFolders = (
  appDir: string,
  homeDir: string,
  probes: ReadonlyArray<SharedFolderProbe>,
  appSharedNames: ReadonlySet<string> = new Set()
): SharedFolderVerdict => {
  const own = probes.flatMap((probe) => {
    const problem = ownProblem(probe, appDir, homeDir)
    return problem === undefined ? [] : [problem]
  })
  if (own.length > 0) return { ok: false, problems: own }
  const folders = probes.map((probe) => {
    const root = probe.realPath ?? ''
    return { entry: probe.entry, root, label: path.basename(root) }
  })
  const problems = [...pairProblems(folders), ...appFolderProblems(folders, appSharedNames)]
  return problems.length > 0 ? { ok: false, problems } : { ok: true, folders }
}

/** The refusal message for a list that failed, naming each problem. */
export const formatSharedFolderProblems = (
  configPath: string,
  problems: ReadonlyArray<string>
): string =>
  [
    `sharedFolders in ${configPath} is refused:`,
    ...problems.map((problem) => `  - ${problem}`),
  ].join('\n')

/** The shared folder holding `realPath`, if any. */
export const sharedFolderOf = (
  folders: ReadonlyArray<SharedFolder>,
  realPath: string
): SharedFolder | undefined => folders.find((folder) => isPathWithin(folder.root, realPath))

/** Whether a file (real path) may be read: inside the app or a listed folder. */
export const isReadableFromApp = (
  appDir: string,
  folders: ReadonlyArray<SharedFolder>,
  realPath: string
): boolean => isPathWithin(appDir, realPath) || sharedFolderOf(folders, realPath) !== undefined

/**
 * The refusal for a config file outside the app and every listed folder.
 * Names the file by its real path, and the path it was reached by when a
 * link made the two differ. Never quotes the file's content.
 */
export const outsideFileMessage = (realPath: string, reachedAs: string): string =>
  `${realPath} is outside the app's folder and the folders it lists under sharedFolders` +
  (reachedAs === realPath ? '' : ` (reached as ${reachedAs})`) +
  '; list its folder under sharedFolders, or move the file into the app.'

/**
 * The first file of a config graph (real paths) that sits outside the app and
 * every listed folder. This is the rule for an `app.ts` import as much as for
 * a `$ref`: a TypeScript config may import from a listed folder, and from
 * nowhere else outside the app.
 */
export const findFileOutsideSharedRoots = (
  appDir: string,
  folders: ReadonlyArray<SharedFolder>,
  realPaths: ReadonlyArray<string>
): string | undefined => realPaths.find((file) => !isReadableFromApp(appDir, folders, file))

/** One listed folder's `public/` files, as paths inside that `public/`. */
export interface SharedPublicLayer {
  /** Absolute path of the folder's `public/`. */
  readonly directory: string
  /** Its files, relative, written with `/`. */
  readonly files: ReadonlyArray<string>
}

/**
 * The first file two listed folders both serve at one path, named by both
 * absolute paths, or `undefined`. The app's own public folder is not a layer
 * here: its file wins a collision silently, so only two shared folders can
 * disagree, and neither may win by the order of the list.
 */
export const findSharedPublicCollision = (
  layers: ReadonlyArray<SharedPublicLayer>
): string | undefined => {
  const served = layers.flatMap((layer) =>
    layer.files.map((file) => ({ file, directory: layer.directory }))
  )
  const clash = served
    .map((later, index) => ({
      later,
      first: served
        .slice(0, index)
        .find((earlier) => earlier.file === later.file && earlier.directory !== later.directory),
    }))
    .find(({ first }) => first !== undefined)
  if (clash?.first === undefined) return undefined
  const { file } = clash.later
  return (
    `/${file} is served by two shared folders: ${path.join(clash.first.directory, file)} and ` +
    `${path.join(clash.later.directory, file)}. Keep the file in one of them, or put the ` +
    "app's own copy in its public folder, which wins."
  )
}
