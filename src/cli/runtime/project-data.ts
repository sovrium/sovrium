/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A project's first data: an admin account, then its `seed/`, written into
 * the data directory the environment names (`SOVRIUM_DATA_DIR`).
 *
 * Shared by `sovrium dev`, which recreates its own data directory on every
 * run, and `sovrium init --from-bundle --with-demo-data`, which fills a new
 * project's once. Both verbs run as CHILD processes of this same program:
 * `seed` ends in `process.exit`, and neither may share a SQLite file with a
 * live writer, so each has finished before anything else opens the database.
 */

import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { makeEmptyFolder } from '@/infrastructure/process/empty-folder'
import { isBunfsPath } from '@/infrastructure/process/package-paths'
import { startedEnvironment } from '@/infrastructure/process/started-program'

/** How long `admin create` and `seed` may take, each. */
const CHILD_TIMEOUT_MS = 120_000

/** The settings the two verbs read whose value is a path. */
const PATH_SETTINGS = [
  'SOVRIUM_DATA_DIR',
  'SOVRIUM_LOCK_DIR',
  'SOVRIUM_PROJECT_DIR',
  'SOVRIUM_CONTENT_DIR',
  'SOVRIUM_CSS_FILE',
  'SOVRIUM_BREACHED_PASSWORDS_FILE',
  'STORAGE_LOCAL_DIRECTORY',
  'AI_KNOWLEDGE_DIR',
  'NODE_EXTRA_CA_CERTS',
] as const

/**
 * The path settings of `env` that count from the folder a command runs in,
 * written whole, for a child that starts in another folder.
 */
export const wholePathSettings = (
  env: Readonly<Record<string, string | undefined>>
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    PATH_SETTINGS.flatMap((name) => {
      const value = env[name] ?? ''
      return value === '' || isAbsolute(value) ? [] : [[name, resolve(value)]]
    })
  )

/**
 * Run one verb of this same program to its end — `restart`'s argv rule.
 * `input` is written to the child's standard input: a secret goes there, never
 * on its argv, which any user of the machine can read in the process list.
 * It reads the settings this command reads, `env` over them, and takes no program
 * from `project`. `folder` is where it starts, the caller's own by default.
 */
export const runOwnVerb = (
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  {
    project,
    input,
    folder,
  }: {
    readonly project: string
    readonly input?: string
    readonly folder?: string | undefined
  }
): { readonly ok: boolean; readonly output: string } => {
  const entry = process.argv[1]
  const viaScript = entry !== undefined && !isBunfsPath(entry)
  const result = spawnSync(process.execPath, [...(viaScript ? [entry] : []), ...args], {
    env: startedEnvironment('sovrium-verb', { project, own: env }),
    encoding: 'utf-8',
    timeout: CHILD_TIMEOUT_MS,
    ...(input === undefined ? {} : { input }),
    ...(folder === undefined ? {} : { cwd: folder }),
  })
  return {
    ok: result.status === 0,
    output: `${result.stdout ?? ''}${result.stderr ?? ''}`.trim(),
  }
}

/**
 * A random password for an account a command creates or resets on the
 * person's behalf: 24 URL-safe characters (144 bits), longer when the app's
 * password policy asks for more.
 */
export const randomAccountPassword = (minLength: number): string => {
  const length = Math.max(24, minLength)
  return randomBytes(Math.ceil((length * 3) / 4))
    .toString('base64url')
    .slice(0, length)
}

/** The `admin create` argv for an account whose password arrives on standard input. */
export const adminCreateArgs = (email: string, configFile: string): readonly string[] => [
  'admin',
  'create',
  email,
  configFile,
  '--password-stdin',
]

/** What {@link prepareProjectData} did. */
export type PreparedData =
  | {
      readonly ok: true
      readonly adminCreated: boolean
      /** `none` when the project has no `seed/` directory. */
      readonly seed: 'loaded' | 'failed' | 'none'
      /** The seed run's own output, when it failed. */
      readonly seedOutput: string
      /** How long the seed run took, wall clock, in milliseconds; `0` when none ran. */
      readonly seedMs: number
    }
  | { readonly ok: false; readonly output: string }

interface ProjectDataInput {
  readonly hasAuth: boolean
  readonly configFile: string
  readonly email: string
  readonly password: string
  /** Extra arguments for `seed` (e.g. `--report <file>`). */
  readonly seedArgs?: readonly string[]
  /** Extra environment for `seed` (e.g. `SOVRIUM_SEED_PASSWORD`). */
  readonly seedEnv?: Readonly<Record<string, string>>
}

/**
 * {@link prepareProjectData} for a project whose files came from elsewhere:
 * both verbs are given its config by its whole path and start in an empty folder,
 * so nothing in the project decides how they run.
 */
export const prepareReceivedProjectData = (input: ProjectDataInput): PreparedData => {
  const folder = makeEmptyFolder()
  try {
    return prepareIn(
      { ...input, configFile: resolve(input.configFile) },
      { folder: folder.path, env: wholePathSettings(process.env) }
    )
  } finally {
    folder.remove()
  }
}

/** {@link prepareProjectData} for the person's own project, run from their folder. */
export const prepareProjectData = (input: ProjectDataInput): PreparedData =>
  prepareIn(input, { folder: undefined, env: {} })

/**
 * Create the admin (when the app declares `auth`), then load `seed/` when the
 * project has one. A refused admin stops here, before any seed runs. A failed
 * seed does not: it is reported, and the admin it follows stays.
 */
const prepareIn = (
  input: ProjectDataInput,
  {
    folder,
    env,
  }: { readonly folder: string | undefined; readonly env: Readonly<Record<string, string>> }
): PreparedData => {
  const { hasAuth, configFile, email, password } = input
  const project = dirname(resolve(configFile))
  if (hasAuth) {
    const admin = runOwnVerb(adminCreateArgs(email, configFile), env, {
      project,
      input: password,
      folder,
    })
    if (!admin.ok) return { ok: false, output: admin.output }
  }
  if (!existsSync(join(project, 'seed'))) {
    return { ok: true, adminCreated: hasAuth, seed: 'none', seedOutput: '', seedMs: 0 }
  }
  const startedAt = performance.now()
  const seed = runOwnVerb(
    ['seed', configFile, ...(input.seedArgs ?? [])],
    { ...env, ...input.seedEnv },
    { project, folder }
  )
  return {
    ok: true,
    adminCreated: hasAuth,
    seed: seed.ok ? 'loaded' : 'failed',
    seedOutput: seed.ok ? '' : seed.output,
    seedMs: Math.round(performance.now() - startedAt),
  }
}
