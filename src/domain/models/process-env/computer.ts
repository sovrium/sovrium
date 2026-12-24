/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isAbsolute, parse, relative, resolve } from 'node:path'
import { blankToUndefined } from '@/domain/kernel/config-parsing/blank-text'
import { isDesktopEnv } from './browser'
import { parseDataDir } from './data-dir'

/**
 * The `computer` action family's environment ([internal ref] D1, D8).
 *
 * The family acts on the machine the engine runs on, so no config key may
 * switch it on: it is on in the desktop app (the marker its shell sets) and
 * off everywhere else unless the operator says `SOVRIUM_COMPUTER_ACCESS=on`.
 * `off` is honoured in the desktop app too: it is how a person switches one
 * app's automations away from her machine.
 *
 * Env vars: SOVRIUM_COMPUTER_ACCESS, SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS,
 *           SOVRIUM_COMPUTER_FOLDER_<NAME> (a server's folder bindings, D5),
 *           SOVRIUM_TEST_COMPUTER_HOST (the loopback-only test seam),
 *           SOVRIUM_INSTALL_METHOD (the desktop marker, read by `isDesktopEnv`)
 *
 * Pure: the environment is a parameter. Whether the test seam is honoured
 * (loopback only, an existing directory) is decided by its reader in
 * infrastructure, which can ask the machine.
 */

type Env = Readonly<Record<string, string | undefined>>

export const SOVRIUM_COMPUTER_ACCESS_VAR = 'SOVRIUM_COMPUTER_ACCESS'
export const SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS_VAR = 'SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS'
export const SOVRIUM_TEST_COMPUTER_HOST_VAR = 'SOVRIUM_TEST_COMPUTER_HOST'

/** The longest a run may hold the machine awake in total, when the operator says nothing: 4 hours. */
export const DEFAULT_COMPUTER_KEEP_AWAKE_MAX_MS = 14_400_000

/** The longest deadline a JavaScript timer can hold (2^31 - 1 ms, about 24.8 days). */
const MAX_TIMER_MS = 2_147_483_647

/** The folder-name grammar a config may use ([internal ref] D5): lower-kebab, 1 to 63 characters. */
export const COMPUTER_FOLDER_NAME = /^[a-z][a-z0-9-]{0,62}$/

/** Whether the family may act on this machine. */
export type ComputerAccess = 'on' | 'off'

/** The `SOVRIUM_COMPUTER_*` configuration, every default applied. */
export interface ComputerConfig {
  readonly access: ComputerAccess
  /** `true` when `SOVRIUM_COMPUTER_ACCESS` was not set and the default applied. */
  readonly accessDefaulted: boolean
  /** The engine runs under the desktop app (`SOVRIUM_INSTALL_METHOD=desktop`). */
  readonly desktop: boolean
  /** The most a run may hold the machine awake, counted over its held stretches. */
  readonly keepAwakeMaxMs: number
  /** `SOVRIUM_TEST_COMPUTER_HOST` as written, when set: its reader decides whether to honour it. */
  readonly testHostDir?: string
  /** A server's folders, by name, each the absolute path its variable binds (empty under the desktop app). */
  readonly folders: ReadonlyMap<string, string>
  /** The folder variables set under the desktop app, where they bind nothing: each is warned about once. */
  readonly ignoredFolderVariables: readonly string[]
}

export type ComputerEnvParse =
  | { readonly ok: true; readonly config: ComputerConfig }
  | { readonly ok: false; readonly error: string }

/** `on`, `off` or `undefined` (unset or blank), or the refusal naming the value. */
const readAccess = (
  env: Env
): { readonly access?: ComputerAccess } | { readonly error: string } => {
  const raw = blankToUndefined(env[SOVRIUM_COMPUTER_ACCESS_VAR])
  if (raw === undefined) return {}
  const lower = raw.toLowerCase()
  if (lower === 'on' || lower === 'off') return { access: lower }
  return {
    error: `${SOVRIUM_COMPUTER_ACCESS_VAR}=${raw} is not a value it accepts: write on or off, in any letter case, or leave it empty for the default (on in the desktop app, off elsewhere).`,
  }
}

/** A positive whole number of milliseconds a timer can hold, or the refusal. */
const readKeepAwakeMax = (env: Env): { readonly ms: number } | { readonly error: string } => {
  const raw = blankToUndefined(env[SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS_VAR])
  if (raw === undefined) return { ms: DEFAULT_COMPUTER_KEEP_AWAKE_MAX_MS }
  const ms = /^\d+$/.test(raw) ? Number(raw) : Number.NaN
  if (Number.isSafeInteger(ms) && ms > 0 && ms <= MAX_TIMER_MS) return { ms }
  return {
    error: `${SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS_VAR}=${raw} is not a positive whole number of milliseconds of at most ${String(MAX_TIMER_MS)}: write, for example, 3600000 for one hour, or leave it empty for 4 hours.`,
  }
}

/** The prefix of a server's folder variables ([internal ref] D1, D5). */
export const SOVRIUM_COMPUTER_FOLDER_PREFIX = 'SOVRIUM_COMPUTER_FOLDER_'

/** The variable that binds folder `name` on a server: the name upper-cased, `-` written `_`. */
export const computerFolderVariable = (name: string): string =>
  `${SOVRIUM_COMPUTER_FOLDER_PREFIX}${name.toUpperCase().replaceAll('-', '_')}`

/** Whether `child` is `parent` or inside it, compared segment by segment. */
const isWithinPlace = (child: string, parent: string): boolean => {
  const rel = relative(parent, child)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** Whether `place` is `other`, inside it, or holds it. */
export const computerPlacesOverlap = (place: string, other: string): boolean =>
  isWithinPlace(place, other) || isWithinPlace(other, place)

/** Whether `place` is the root of its disk. */
const isDiskRoot = (place: string): boolean => parse(place).root === place

/**
 * Why a server's folder now leads somewhere its variable could not bind
 * ([internal ref] D5), or `undefined`: the whole disk, or a place that holds or sits
 * inside the app's data folder. Asked of the boot's binding and again, at each
 * use, of where it leads through its links then: a folder replaced by a link
 * since the boot is judged by its new place. Both places are absolute.
 */
export const computerServerBindingRefusal = (
  place: string,
  dataDir: string
): string | undefined => {
  if (isDiskRoot(place)) return 'it is the whole disk'
  return computerPlacesOverlap(place, dataDir)
    ? "it holds or sits inside the app's data folder"
    : undefined
}

/** The folder variables set to a value, in a stable order. */
const folderVariablesOf = (env: Env): ReadonlyArray<readonly [string, string]> =>
  Object.entries(env)
    .filter(([variable]) => variable.startsWith(SOVRIUM_COMPUTER_FOLDER_PREFIX))
    .flatMap(([variable, value]) => {
      const written = blankToUndefined(value)
      return written === undefined ? [] : [[variable, written] as const]
    })
    .toSorted(([a], [b]) => a.localeCompare(b))

/** Why one folder variable refuses the boot, or the folder it binds. */
const readFolderVariable = (
  env: Env,
  variable: string,
  written: string
): { readonly name: string; readonly place: string } | { readonly error: string } => {
  const name = variable
    .slice(SOVRIUM_COMPUTER_FOLDER_PREFIX.length)
    .toLowerCase()
    .replaceAll('_', '-')
  if (!COMPUTER_FOLDER_NAME.test(name)) {
    return {
      error: `${variable} names no folder: after ${SOVRIUM_COMPUTER_FOLDER_PREFIX} write the folder name the config uses, upper-cased, with _ for - (receipts → ${computerFolderVariable('receipts')}).`,
    }
  }
  if (!isAbsolute(written)) {
    return {
      error: `${variable} is not an absolute path: write the full path of the folder on this server, starting with /.`,
    }
  }
  const place = resolve(written)
  if (isDiskRoot(place)) {
    return {
      error: `${variable} binds the whole disk: bind the one folder the app may reach.`,
    }
  }
  if (computerPlacesOverlap(place, parseDataDir(env))) {
    return {
      error: `${variable} overlaps the app's data folder (SOVRIUM_DATA_DIR): bind a folder outside it, which does not hold it either.`,
    }
  }
  return { name, place }
}

/** A server's folders, or the refusal of the first malformed variable; none under the desktop app. */
const readFolders = (
  env: Env,
  desktop: boolean
):
  | {
      readonly folders: ReadonlyMap<string, string>
      readonly ignored: readonly string[]
    }
  | { readonly error: string } => {
  const variables = folderVariablesOf(env)
  if (desktop) return { folders: new Map(), ignored: variables.map(([variable]) => variable) }
  const read = variables.map(([variable, written]) => readFolderVariable(env, variable, written))
  const refused = read.find((entry) => 'error' in entry)
  if (refused !== undefined && 'error' in refused) return { error: refused.error }
  return {
    folders: new Map(
      read.flatMap((entry) => ('place' in entry ? [[entry.name, entry.place] as const] : []))
    ),
    ignored: [],
  }
}

/**
 * Read the `SOVRIUM_COMPUTER_*` variables. Total: a value the boot must refuse
 * is `{ ok: false }` with a sentence naming the variable and its value.
 */
export const parseComputerEnv = (env: Env): ComputerEnvParse => {
  const access = readAccess(env)
  if ('error' in access) return { ok: false, error: access.error }
  const keepAwake = readKeepAwakeMax(env)
  if ('error' in keepAwake) return { ok: false, error: keepAwake.error }
  const desktop = isDesktopEnv(env)
  const folders = readFolders(env, desktop)
  if ('error' in folders) return { ok: false, error: folders.error }
  const testHostDir = blankToUndefined(env[SOVRIUM_TEST_COMPUTER_HOST_VAR])
  return {
    ok: true,
    config: {
      access: access.access ?? (desktop ? 'on' : 'off'),
      accessDefaulted: access.access === undefined,
      desktop,
      keepAwakeMaxMs: keepAwake.ms,
      ...(testHostDir === undefined ? {} : { testHostDir }),
      folders: folders.folders,
      ignoredFolderVariables: folders.ignored,
    },
  }
}

/** Why the boot is refused for the `SOVRIUM_COMPUTER_*` variables, or `undefined`. */
export const computerEnvRefusal = (env: Env): string | undefined => {
  const parsed = parseComputerEnv(env)
  return parsed.ok ? undefined : parsed.error
}

/**
 * Whether the recorder seam's directory is written as an absolute path. Its
 * existence and the loopback bind are checked by the reader; a value failing
 * either is ignored with a warning, never refused.
 */
export const isAbsoluteTestHostDir = (dir: string): boolean => isAbsolute(dir)

/** Who performs an operation of the family ([internal ref] D3). */
export type ComputerExecutor = 'desktop' | 'engine'

/**
 * Why an operation may not act on this machine, as a code of the family and
 * its sentence, or `undefined` when it may: the family switched off fails
 * `computer_unavailable` (decided at use, never at boot, so the same config
 * starts everywhere); an operation the desktop app performs fails
 * `computer_unsupported` on an engine running without it.
 */
export const computerAccessRefusal = (
  config: ComputerConfig,
  executor: ComputerExecutor
):
  | { readonly code: 'computer_unavailable' | 'computer_unsupported'; readonly detail: string }
  | undefined => {
  if (config.access === 'off') {
    return {
      code: 'computer_unavailable',
      detail: config.desktop
        ? "computer access is switched off for this app; turn it back on in Sovrium's settings, under Your computer."
        : config.accessDefaulted
          ? `computer access is off on this server; the operator turns it on with ${SOVRIUM_COMPUTER_ACCESS_VAR}=on.`
          : `computer access is switched off on this server (${SOVRIUM_COMPUTER_ACCESS_VAR}=off).`,
    }
  }
  if (executor === 'desktop' && !config.desktop) {
    return {
      code: 'computer_unsupported',
      detail: 'only the Sovrium desktop app can do this, and this engine runs without it.',
    }
  }
  return undefined
}

/**
 * The system folders the engine refuses a grant of ([internal ref] D5), on top of the
 * disk's root and the home folder: each one itself and everything in it, and,
 * for a folder that only holds others (`/var`, `/Users`), itself alone, since
 * a person's own folders and the system's temporary ones sit inside it. The
 * desktop app refuses more than this (its own settings, hidden folders); the
 * engine refuses what it can know.
 */
const SYSTEM_FOLDERS: Readonly<
  Record<string, { readonly whole: readonly string[]; readonly itself: readonly string[] }>
> = {
  darwin: {
    whole: [
      '/System',
      '/Library',
      '/Applications',
      '/bin',
      '/sbin',
      '/usr',
      '/etc',
      '/dev',
      '/cores',
    ],
    itself: [
      '/private',
      '/private/var',
      '/private/tmp',
      '/var',
      '/tmp',
      '/Users',
      '/Volumes',
      '/Network',
      '/opt',
    ],
  },
  linux: {
    whole: ['/bin', '/sbin', '/usr', '/lib', '/lib64', '/etc', '/boot', '/dev', '/proc', '/sys'],
    itself: ['/var', '/tmp', '/home', '/root', '/mnt', '/media', '/run', '/opt', '/srv'],
  },
}

/**
 * Why the engine drops a folder the desktop app granted ([internal ref] D5), or
 * `undefined` when it keeps it. Every place is absolute and resolved through
 * its links by the caller: `place` the grant, `home` the person's home folder,
 * `dataDir` the app's data folder, `projectDir` the app's project folder when
 * a supervisor named one. The
 * reason is worded for a warning and holds no path.
 */
export const computerGrantRefusal = (
  place: string,
  machine: {
    readonly home: string
    readonly dataDir: string
    /** Named only when a supervisor opened the app in a project folder. */
    readonly projectDir?: string | undefined
    readonly platform: string
  }
): string | undefined => {
  if (!isAbsolute(place)) return 'its path is not absolute'
  if (isDiskRoot(place)) return 'it is the whole disk'
  if (isWithinPlace(machine.home, place)) return 'it is the home folder, or holds it'
  const system = SYSTEM_FOLDERS[machine.platform]
  if (
    system !== undefined &&
    (system.whole.some((folder) => isWithinPlace(place, folder)) || system.itself.includes(place))
  ) {
    return 'it is a system folder'
  }
  if (computerPlacesOverlap(place, machine.dataDir))
    return "it holds or sits inside the app's data folder"
  if (machine.projectDir !== undefined && computerPlacesOverlap(place, machine.projectDir))
    return "it holds or sits inside the app's project folder"
  return undefined
}
