/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a program Sovrium starts for a project is given: which program, and its
 * whole environment.
 *
 * `init`, `backup`, `restore` and `bundle` start `git`, `psql`, `pg_dump` and
 * Sovrium itself. Two rules hold for each of them, and both live here alone
 * (`program-start-census.test.ts` fails on a start that does not go through it):
 *
 * - **A program is taken from the machine, never from the project.** The folders
 *   of `PATH` that are relative, or that lie in the project by their written or
 *   their real place, are not looked in, nor passed on. What the project is, is
 *   said once ({@link projectFolders}). The program is started by its whole path.
 * - **A program is given a list of settings.** A variable that is not on its list
 *   is not passed on: a program reads settings, programs and folders from many,
 *   and gains some with each version. Sovrium started again for its own verbs is
 *   the one exception: it reads the settings the command itself reads.
 */

import { realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path'

/** What a program needs of the machine to be found and to run. */
const MACHINE = [
  'PATH',
  'PATHEXT',
  'SystemRoot',
  'SystemDrive',
  'TMPDIR',
  'TEMP',
  'TMP',
  'TZ',
] as const

/**
 * The settings of the PostgreSQL programs that say who connects, how, and with
 * what session: Sovrium's own connection reads them too, or they only make it
 * stricter. The other `PGSSL…` settings pass as well ({@link isPassedOn}).
 */
const POSTGRES_CLIENT_SETTINGS = [
  'PGPASSWORD',
  'PGPASSFILE',
  'PGCHANNELBINDING',
  'PGREQUIREAUTH',
  'PGREQUIREPEER',
  'PGOPTIONS',
  'PGAPPNAME',
  'PGCONNECT_TIMEOUT',
  // On Debian and Ubuntu: which version of the programs runs. The server is in the address.
  'PGCLUSTER',
] as const

/**
 * The settings of the person's that would send the PostgreSQL programs to another
 * server than the one Sovrium opens: never passed on, and named when they are set.
 */
const OTHER_SERVER_SETTINGS = ['PGHOSTADDR', 'PGSERVICE', 'PGTARGETSESSIONATTRS'] as const

/** The settings that hold a list of folders programs or libraries are taken from. */
const FOLDER_LISTS: readonly string[] = [
  'PATH',
  'LD_LIBRARY_PATH',
  'DYLD_LIBRARY_PATH',
  'DYLD_FALLBACK_LIBRARY_PATH',
]

/** The settings whose value is a file or a folder, which may count from the caller's folder. */
const PATH_SETTINGS: readonly string[] = [
  'PGPASSFILE',
  'PGSSLCERT',
  'PGSSLKEY',
  'PGSSLROOTCERT',
  'PGSSLCRL',
  'PGSSLCRLDIR',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'NODE_EXTRA_CA_CERTS',
]

/** One program Sovrium starts, by the list of settings it is given. */
const PASSED_ON = {
  /** `git` for `init --git`: its own settings are the caller's to add, the person's are not read. */
  git: MACHINE,
  /** `git` asked for the commit of this Sovrium, which may trust its folder in the person's settings. */
  'git-of-sovrium': [...MACHINE, 'HOME', 'USERPROFILE', 'XDG_CONFIG_HOME'],
  /** `psql` and `pg_dump`. */
  'postgres-client': [
    ...MACHINE,
    // Where the password file and the certificates are kept, and whose they are.
    'HOME',
    'USERPROFILE',
    'APPDATA',
    'USER',
    'LOGNAME',
    'USERNAME',
    // The language of what they say.
    'LANG',
    'LANGUAGE',
    'LOCPATH',
    'LOCALE_ARCHIVE',
    // The machine's certificates, and a PostgreSQL installed in a folder of its own.
    'SSL_CERT_FILE',
    'SSL_CERT_DIR',
    'LD_LIBRARY_PATH',
    'DYLD_LIBRARY_PATH',
    'DYLD_FALLBACK_LIBRARY_PATH',
    ...POSTGRES_CLIENT_SETTINGS,
  ],
  /**
   * `sovrium migrate`, building the tables of a restore from a config that may
   * come from somebody else: none of the operator's storage, mail, AI, auth or
   * encryption secrets. `NODE_EXTRA_CA_CERTS` is the runtime's trust for a database
   * behind a private certificate authority, never a secret, and the `PG…` settings
   * are the ones of the connection itself.
   *
   * `TMPDIR` is deliberately absent: the caller gives the build one of its own.
   */
  'sovrium-migrate': [
    'PATH',
    'HOME',
    'TZ',
    'LANG',
    'DATABASE_POOL_MAX',
    'NODE_EXTRA_CA_CERTS',
    'PGSSLMODE',
    'PGCHANNELBINDING',
    'PGOPTIONS',
    'PGAPPNAME',
    'PGCONNECT_TIMEOUT',
  ],
  /** `sovrium admin create` and `sovrium seed`: what the command itself reads. */
  'sovrium-verb': 'everything',
} as const satisfies Readonly<Record<string, readonly string[] | 'everything'>>

/** A program Sovrium starts, by the list it is given. */
export type StartedProgram = keyof typeof PASSED_ON

type Environment = Readonly<Record<string, string | undefined>>

/** Windows reads the name of a variable whatever its letter case. */
const sameName = (name: string): string =>
  process.platform === 'win32' ? name.toUpperCase() : name

const names = (list: readonly string[], name: string): boolean =>
  list.some((listed) => sameName(listed) === sameName(name))

const isPassedOn = (program: StartedProgram, name: string): boolean => {
  const list: readonly string[] | 'everything' = PASSED_ON[program]
  if (list === 'everything' || names(list, name)) return true
  return program === 'postgres-client' && /^(?:PGSSL|LC_)/.test(sameName(name))
}

/** What the disk says a path is, links followed; `undefined` when nothing readable is there. */
const identityOf = (path: string): string | undefined => {
  try {
    const { dev, ino } = statSync(path, { bigint: true })
    // Some volumes give no inode: the real path says it instead.
    return ino === 0n ? realpathSync(path).toLowerCase() : `${String(dev)} ${String(ino)}`
  } catch {
    return undefined
  }
}

const realPlaceOf = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/** A path, and every folder above it. */
const upwards = (path: string): readonly string[] => {
  const parent = dirname(path)
  return parent === path ? [path] : [path, ...upwards(parent)]
}

/** `path` and every folder above it, along its written and its real place. */
const placesAbove = (path: string): readonly string[] => {
  const written = resolve(path)
  return [...new Set([...upwards(written), ...upwards(realPlaceOf(written))])]
}

/** Whether `path` is one of `folders` or lies in one, by its written or its real place. */
const liesIn = (folders: readonly string[], path: string): boolean => {
  const places = placesAbove(path)
  if (folders.some((folder) => places.includes(folder))) return true
  const identities = new Set(places.map(identityOf))
  return folders.some((folder) => {
    const identity = identityOf(folder)
    return identity !== undefined && identities.has(identity)
  })
}

/** Where a command runs, and the home of the person who runs it. */
interface CommandPlace {
  /** `undefined` when that folder is no longer there. */
  readonly folder: string | undefined
  readonly home: string
}

const commandPlace = (): CommandPlace => {
  const home = homedir()
  try {
    return { folder: process.cwd(), home }
  } catch {
    return { folder: undefined, home }
  }
}

/**
 * Whether the folder a command runs in counts as the project: it holds it, as when
 * the config is kept in a subfolder. The person's home, a folder that holds it and
 * the root of a disk do not count: a scheduled command often runs there, with the
 * machine's own tools kept below.
 */
const isOfTheProject = (folder: string, home: string, project: string): boolean =>
  dirname(folder) !== folder && !liesIn([folder], home) && liesIn([folder], project)

/**
 * The folders no program is taken from: `project`, the folder the command runs in
 * when it {@link isOfTheProject}, and the `node_modules` of every folder above, which
 * a package manager's script puts on `PATH`. None for a command that has no project.
 */
export const projectFolders = (
  project: string | undefined,
  { folder, home }: CommandPlace = commandPlace()
): readonly string[] =>
  project === undefined
    ? []
    : [
        resolve(project),
        ...(folder !== undefined && isOfTheProject(folder, home, project) ? [folder] : []),
        ...placesAbove(project).map((above) => join(above, 'node_modules')),
      ]

/** Whether programs are taken from `folder`, one entry of a list such as `PATH`. */
const isLookedIn = (folder: string, ofTheProject: readonly string[]): boolean =>
  isAbsolute(folder) && !liesIn(ofTheProject, folder)

/** Where a program of the machine is, or that the only one there was may not be started. */
export type FoundProgram =
  | { readonly kind: 'found'; readonly path: string }
  | { readonly kind: 'only-in-project' }
  | { readonly kind: 'missing' }

/**
 * Look for the program `name` in the folders of `PATH`, those of the project
 * ({@link projectFolders}) and the relative ones left out. `only-in-project` when it
 * is in those alone, or when the one a folder names is itself in the project by its
 * real place. `project` is the folder the command makes, restores into or reads its
 * config from; `undefined` for a command that has none.
 */
export const findProgram = (
  name: string,
  project: string | undefined,
  path: string = process.env['PATH'] ?? '',
  place: CommandPlace = commandPlace()
): FoundProgram => {
  const folders = path === '' ? [] : path.split(delimiter)
  const ofTheProject = projectFolders(project, place)
  const candidates = folders.flatMap((folder) => {
    const candidate = Bun.which(name, { PATH: resolve(folder) })
    if (candidate === null) return []
    const isAllowed = isLookedIn(folder, ofTheProject) && !liesIn(ofTheProject, candidate)
    return [{ candidate, isAllowed }]
  })
  const first = candidates.find(({ isAllowed }) => isAllowed)
  if (first !== undefined) return { kind: 'found', path: first.candidate }
  return { kind: candidates.length === 0 ? 'missing' : 'only-in-project' }
}

/** A program that is not started: there is none, or the only one is of the project. */
export class ProgramNotStarted extends Error {
  override readonly name = 'ProgramNotStarted'

  constructor(
    program: string,
    readonly onlyInProject: boolean
  ) {
    super(`Executable not found in $PATH: "${program}"`)
  }
}

/** The whole path of the program `name`, as {@link findProgram} finds it; throws without one. */
export const programToStart = (name: string, project: string | undefined): string => {
  const found = findProgram(name, project)
  if (found.kind === 'found') return found.path
  throw new ProgramNotStarted(name, found.kind === 'only-in-project')
}

/** The setting and the parameter that name a key: a file, or one kept elsewhere (`engine:key`). */
const KEY_SETTING = /^(?:PG)?SSLKEY$/i

/** Whether the value of a key setting names no file; on Windows, `C:` starts the path of one. */
const isKeptElsewhere = (value: string): boolean =>
  value.includes(':') && !(process.platform === 'win32' && value[1] === ':')

/**
 * The value of the setting `name`, a file, by its whole path. `system` names the
 * machine's own certificates, not a file.
 */
export const wholePathOf = (name: string, value: string): string => {
  if (value === '' || value === 'system' || value.startsWith('~')) return value
  if (isAbsolute(value) || (KEY_SETTING.test(name) && isKeptElsewhere(value))) return value
  return resolve(value)
}

/** What a program is started for, and the settings the caller gives it itself. */
export interface StartedFor {
  /** As for {@link findProgram}. */
  readonly project: string | undefined
  /** The caller's own settings: they win over the inherited ones. */
  readonly own?: Environment
}

/**
 * The whole environment of a program Sovrium starts: the settings of its list,
 * then the caller's own. Folders a program is taken from are the ones
 * {@link findProgram} looks in, and a file named from the caller's folder is
 * written whole, since the program starts in another one.
 */
export const startedEnvironment = (
  program: StartedProgram,
  { project, own = {} }: StartedFor,
  inherited: Environment = process.env
): Record<string, string> => {
  const ofTheProject = projectFolders(project)
  const given = (name: string, value: string): string => {
    if (names(FOLDER_LISTS, name) && value !== '') {
      return value
        .split(delimiter)
        .filter((folder) => isLookedIn(folder, ofTheProject))
        .join(delimiter)
    }
    return names(PATH_SETTINGS, name) ? wholePathOf(name, value) : value
  }
  return Object.fromEntries([
    ...Object.entries(inherited).flatMap(([name, value]) =>
      value === undefined || !isPassedOn(program, name) ? [] : [[name, given(name, value)]]
    ),
    ...Object.entries(own).filter(([, value]) => value !== undefined),
  ])
}

/** The settings the person set that a backup and a restore do not use, by name. */
export const unusedPostgresSettings = (env: Environment = process.env): readonly string[] =>
  OTHER_SERVER_SETTINGS.filter((name) => (env[name] ?? '') !== '')
