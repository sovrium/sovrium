/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a capture host IS: where its config lives, whether it mounts the
 * console, which datasets apply to it, which roles can sign in, and which
 * scenario files describe it.
 *
 * ## Two kinds of host
 *
 * - a **template** (`src/templates/<slug>/`), whose own pages are described by
 *   `behaviour/scenarios.json` beside its stories (`templateStoriesDir`:
 *   `docs/user-stories/template-apps/<slug>/`, or the folder a template still named after
 *   a tool has);
 * - a **synthetic** host beside this harness, which carries its scenario file
 *   beside its config ({@link SYNTHETIC_HOSTS}): the kitchen-sink
 *   (`behaviour/kitchen-sink/`), which exists to cover what no template uses, and
 *   the parity host (`behaviour/parity/`), whose console shows what the console
 *   design boards draw, so every board gets a measured live twin.
 *
 * ## Datasets
 *
 * `empty` boots unseeded with only the bootstrap admin; `seeded` runs
 * `sovrium seed` first. A host without `seed/` has `empty` only, and the
 * manifest says `seeded` is not applicable rather than leaving it out.
 *
 * ## Roles
 *
 * See {@link credentialFor}: `anonymous`, `admin` (the bootstrap admin on
 * `empty`, the seed's first `role: admin` user on `seeded`), `viewer` (the
 * console's read-only tier: the seeded `role: admin-viewer` user, else the one
 * whose address starts with {@link VIEWER_LOCAL_PART}, granted in SQL by
 * `host-boot.ts`), and any role named in `seed/users.yaml` (`role:<name>` when
 * the name collides with one of those three).
 *
 * ## `behaviour-env.json`
 *
 * An optional committed file beside `app.yaml`: `{ "env": {…}, "never": […] }`.
 * `env` is what the host needs to boot at all (non-secret values only); `never`
 * names variables whose presence in the inherited environment makes the runner
 * REFUSE to boot it (a private-outbound allowance would turn the deliberately
 * failing loopback action into a success).
 *
 * The pure half (`profileOf`, `parseSeedUsers`, `appPagesOf`) is tested; the
 * reading half only gathers the facts it is handed.
 */

import { existsSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { walkSync } from '../../../lib/drift/walk'
import { discoverTemplateSlugs, TEMPLATES_DIR } from '../../../lib/template-hosts'
import { templateStoriesDir } from '../../../lib/template-names'
import { readHarnessUsers, type HarnessUser } from './host-seed'
import { itemSlugOf, type ForEachItem } from './matrix'
import { CONSOLE_STORIES } from './shot-paths'
import type { Dataset, ScenarioRequires } from './scenario-schema'
import type { HostEntry, HostKind } from './shot-record'

export const KITCHEN_SINK = 'kitchen-sink'
export const KITCHEN_SINK_DIR = 'scripts/harness/console-capture/behaviour/kitchen-sink'
export const PARITY = 'parity'
export const PARITY_DIR = 'scripts/harness/console-capture/behaviour/parity'

/**
 * The hosts that live beside this harness rather than under `src/templates/`: the
 * kitchen-sink first (it carries the shared pages and the whole console walk),
 * then the parity host.
 */
export const SYNTHETIC_HOSTS: Readonly<Record<string, string>> = {
  [KITCHEN_SINK]: KITCHEN_SINK_DIR,
  [PARITY]: PARITY_DIR,
}

/**
 * Hosts captured only when `--hosts` names them, never under `all`. The parity
 * host is a pixel-parity fixture for `parity:console`, not a behaviour corpus
 * host: a full behaviour run must not double its time walking it.
 */
export const OPT_IN_HOSTS: readonly string[] = [PARITY]

/** The console scenario file, shared by every host that mounts the console. */
export const CONSOLE_SCENARIOS = `${CONSOLE_STORIES}/behaviour/scenarios.json`

/** Where every ordinary app mounts the console. */
export const CONSOLE_MOUNT = '/_admin'

/** The console's read-only tier, as a role. */
export const CONSOLE_VIEWER_ROLE = 'admin-viewer'

/** Fallback: a seeded user `<this>…@…` is the console viewer when none holds the role. */
export const VIEWER_LOCAL_PART = 'opsviewer'

/** The optional, committed, NON-secret environment file beside a host's `app.yaml`. */
export const BEHAVIOUR_ENV_FILE = 'behaviour-env.json'

/** Hosts whose console walk is the whole console, not only its host-dependent pages. */
export const FULL_CONSOLE_HOSTS: readonly string[] = [KITCHEN_SINK, PARITY, 'crm']

export interface SeedUser {
  readonly email: string
  readonly role: string
  /** A pending invitation: no account exists, so nobody signs in as it. */
  readonly invited?: boolean
}

/** `behaviour-env.json`: what the host needs to boot, and what it must never inherit. */
export type EnvValue = string | { readonly generate: true }

export interface BehaviourEnv {
  /** A value, or `{ "generate": true }` for a random value made per run (a placeholder token). */
  readonly env: Readonly<Record<string, EnvValue>>
  readonly never: readonly string[]
}

/** The committed per-template table of boot environments, keyed by slug (templates ship publicly). */
export const HOST_ENV_TABLE = 'scripts/harness/console-capture/behaviour/host-env.json'

export interface HostProfile {
  readonly host: string
  readonly kind: HostKind
  /** Repo-relative config directory. */
  readonly dir: string
  readonly configFile: string
  readonly hasAuth: boolean
  readonly console: HostEntry['console']
  readonly datasets: HostEntry['datasets']
  /** Role → the seeded user who signs in as it (invitations excluded). */
  readonly roles: Readonly<Record<string, string>>
  /** The seed's first `role: admin` user — the admin of a SEEDED boot. */
  readonly seededAdmin?: string
  readonly viewerEmail?: string
  /** True when the viewer is found by address only, so the SQL grant must run. */
  readonly viewerNeedsGrant: boolean
  readonly behaviourEnv: BehaviourEnv
  readonly seedKeys: Readonly<Record<string, readonly string[]>>
  /** The capture's own seed accounts (`host-seed.ts`), added to the temp copy only. */
  readonly harnessUsers: readonly HarnessUser[]
  readonly scenarioFiles: readonly { readonly kind: 'app' | 'console'; readonly path: string }[]
}

/** The facts {@link profileOf} decides from. */
export interface HostFacts {
  readonly host: string
  readonly kind: HostKind
  readonly dir: string
  readonly hasSeed: boolean
  readonly hasAuth: boolean
  readonly seedUsers: readonly SeedUser[]
  /** Accounts the capture seeds on top of the host's own (`host-seed.json`). */
  readonly harnessUsers?: readonly HarnessUser[]
  readonly behaviourEnv?: BehaviourEnv
  /** Per seeded table, the record `key`s its seed file declares. */
  readonly seedKeys?: Readonly<Record<string, readonly string[]>>
  readonly appScenarios?: string
  readonly consoleScenarios?: string
}

/** `seed/users.yaml`, read as `{ users: [{ email, role, invited? }] }`. Rows without both are skipped. */
export const parseSeedUsers = (parsed: unknown): readonly SeedUser[] => {
  const users = (parsed as { users?: unknown } | null)?.users
  if (!Array.isArray(users)) return []
  return users.flatMap((u: unknown) => {
    const row = u as { email?: unknown; role?: unknown; invited?: unknown }
    return typeof row.email === 'string' && typeof row.role === 'string'
      ? [{ email: row.email, role: row.role, ...(row.invited === true ? { invited: true } : {}) }]
      : []
  })
}

/** Decode `behaviour-env.json`. Throws naming the file on any other shape. */
export const parseBehaviourEnv = (raw: unknown, origin: string): BehaviourEnv => {
  const value = raw as { env?: unknown; never?: unknown } | null
  const env = value?.env ?? {}
  const never = value?.never ?? []
  const keys = Object.keys(value ?? {}).filter((k) => k !== 'env' && k !== 'never')
  if (
    typeof value !== 'object' ||
    value === null ||
    keys.length > 0 ||
    typeof env !== 'object' ||
    env === null ||
    Object.values(env).some(
      (v) =>
        typeof v !== 'string' &&
        !(
          typeof v === 'object' &&
          v !== null &&
          (v as { generate?: unknown }).generate === true &&
          Object.keys(v).length === 1
        )
    ) ||
    !Array.isArray(never) ||
    never.some((n) => typeof n !== 'string')
  )
    throw new Error(
      `${origin} must be { "env": { NAME: "value" | { "generate": true } }, "never": ["NAME"] }`
    )
  return { env: env as Record<string, EnvValue>, never: never as string[] }
}

/** Two environments, the second winning per variable, `never` lists joined. */
export const mergeBehaviourEnv = (a: BehaviourEnv, b: BehaviourEnv): BehaviourEnv => ({
  env: { ...a.env, ...b.env },
  never: [...new Set([...a.never, ...b.never])],
})

/** Resolve generated values: each `{ generate: true }` becomes fresh random hex. */
export const resolveEnvValues = (
  env: Readonly<Record<string, EnvValue>>,
  random: () => string
): Readonly<Record<string, string>> =>
  Object.fromEntries(Object.entries(env).map(([k, v]) => [k, typeof v === 'string' ? v : random()]))

/** The `never` keys present in an environment: a host that must not boot under it. */
export const forbiddenInherited = (
  never: readonly string[],
  env: Readonly<Record<string, string | undefined>>
): readonly string[] => never.filter((key) => env[key] !== undefined)

export const profileOf = (facts: HostFacts): HostProfile => {
  const harnessUsers = facts.harnessUsers ?? []
  const extra: readonly SeedUser[] = harnessUsers
    .filter((h) => !facts.seedUsers.some((u) => u.email === h.email))
    .map(({ email, role }) => ({ email, role }))
  const accounts = [...facts.seedUsers, ...extra].filter((u) => u.invited !== true)
  const roles: Record<string, string> = {}
  for (const user of accounts) roles[user.role] ??= user.email
  const byRole = accounts.find((u) => u.role === CONSOLE_VIEWER_ROLE)
  const byAddress = accounts.find((u) => u.email.startsWith(VIEWER_LOCAL_PART))
  const viewer = byRole ?? byAddress
  const datasets: HostProfile['datasets'] = [
    { dataset: 'empty', applicable: true },
    facts.hasSeed
      ? { dataset: 'seeded', applicable: true }
      : { dataset: 'seeded', applicable: false, reason: 'no seed/' },
  ]
  return {
    host: facts.host,
    kind: facts.kind,
    dir: facts.dir,
    configFile: join(facts.dir, 'app.yaml'),
    hasAuth: facts.hasAuth,
    console: !facts.hasAuth ? 'none' : FULL_CONSOLE_HOSTS.includes(facts.host) ? 'full' : 'host',
    datasets,
    roles,
    ...(roles.admin === undefined ? {} : { seededAdmin: roles.admin }),
    ...(viewer === undefined ? {} : { viewerEmail: viewer.email }),
    viewerNeedsGrant: viewer !== undefined && byRole === undefined,
    behaviourEnv: facts.behaviourEnv ?? { env: {}, never: [] },
    harnessUsers,
    seedKeys: facts.seedKeys ?? {},
    scenarioFiles: [
      ...(facts.appScenarios === undefined
        ? []
        : [{ kind: 'app' as const, path: facts.appScenarios }]),
      ...(facts.consoleScenarios === undefined || !facts.hasAuth
        ? []
        : [{ kind: 'console' as const, path: facts.consoleScenarios }]),
    ],
  }
}

/** `--scenarios kind=path`: replace that kind's file on every host it applies to. */
export const withScenarioOverrides = (
  profile: HostProfile,
  overrides: readonly { readonly kind: 'app' | 'console'; readonly path: string }[]
): HostProfile => {
  if (overrides.length === 0) return profile
  const kinds = new Set(overrides.map((o) => o.kind))
  const applicable = overrides.filter((o) => o.kind === 'app' || profile.hasAuth)
  return {
    ...profile,
    scenarioFiles: [...profile.scenarioFiles.filter((f) => !kinds.has(f.kind)), ...applicable],
  }
}

/** Who a scenario's `as` signs in as. */
export type Credential =
  | { readonly kind: 'anonymous' }
  | { readonly kind: 'user'; readonly email: string; readonly password: string }
  | { readonly kind: 'unavailable'; readonly reason: string }

/**
 * Resolve `as` on a booted host. `anonymous`; `admin` — the bootstrap admin
 * (`AUTH_ADMIN_*`) on `empty`, the seed's first `role: admin` user on `seeded`
 * (the bootstrap admin is NOT created when the seed already made one);
 * `viewer` — the console's read-only tier; `role:<name>` or a bare role name —
 * the first seeded user holding it. Seeded users sign in with the run's seed
 * password, so they exist on `seeded` only.
 */
export const credentialFor = (
  as: string,
  profile: HostProfile,
  dataset: Dataset,
  boot: {
    readonly admin: { readonly email: string; readonly password: string }
    readonly seedPassword: string
  }
): Credential => {
  if (as === 'anonymous') return { kind: 'anonymous' }
  if (as === 'admin' && (dataset === 'empty' || profile.seededAdmin === undefined))
    return { kind: 'user', ...boot.admin }
  const email =
    as === 'admin'
      ? profile.seededAdmin
      : as === 'viewer'
        ? profile.viewerEmail
        : profile.roles[as.startsWith('role:') ? as.slice('role:'.length) : as]
  if (dataset !== 'seeded')
    return { kind: 'unavailable', reason: `role ${as} exists only on the seeded dataset` }
  if (email === undefined)
    return { kind: 'unavailable', reason: `no seeded user holds role ${as} on ${profile.host}` }
  return { kind: 'user', email, password: boot.seedPassword }
}

/**
 * Why a scenario's `requires` cannot be met on this host and dataset, or
 * `undefined`. An unmet requirement SKIPS the scenario — recorded, never failed.
 */
export const unmetRequirement = (
  requires: ScenarioRequires | undefined,
  profile: HostProfile,
  dataset: Dataset
): string | undefined => {
  if (requires === undefined) return undefined
  if (requires.hosts !== undefined && !requires.hosts.includes(profile.host))
    return `runs on ${requires.hosts.join(', ')} only`
  const placeholder = { admin: { email: '', password: '' }, seedPassword: '' }
  for (const role of requires.roles ?? []) {
    const credential = credentialFor(role, profile, dataset, placeholder)
    if (credential.kind === 'unavailable') return credential.reason
  }
  for (const { table, key } of requires.records ?? []) {
    if (dataset !== 'seeded') return `record ${table}.${key} exists only on the seeded dataset`
    if (!(profile.seedKeys[table] ?? []).includes(key))
      return `no seeded record ${table}.${key} on ${profile.host}`
  }
  return undefined
}

/** Whether a dataset applies to the host; the reason when it does not. */
export const datasetApplies = (profile: HostProfile, dataset: Dataset): string | undefined => {
  const entry = profile.datasets.find((d) => d.dataset === dataset)
  return entry?.applicable === true ? undefined : (entry?.reason ?? 'not applicable')
}

/**
 * The pages a `forEach: appPages` scenario walks: every declared page with a
 * static path. A parameterised path (`/blog/:slug`) has no address to open, so
 * it is reported, not guessed at.
 */
export const appPagesOf = (
  config: { readonly pages?: readonly { readonly path?: unknown }[] } | undefined
): { readonly items: readonly ForEachItem[]; readonly dynamic: readonly string[] } => {
  const paths = (config?.pages ?? []).flatMap((p) => (typeof p.path === 'string' ? [p.path] : []))
  const dynamic = paths.filter((p) => p.includes(':') || p.includes('*'))
  const items = [...new Set(paths.filter((p) => !dynamic.includes(p)))].map((path) => ({
    slug: itemSlugOf(path),
    path,
  }))
  return { items, dynamic }
}

/**
 * The hosts a `--hosts` value names: `all` is the synthetic hosts, then every
 * template alphabetically, less {@link OPT_IN_HOSTS}, which run only when named.
 */
export const resolveHostNames = async (
  hosts: 'all' | readonly string[]
): Promise<readonly string[]> => {
  const templates = await discoverTemplateSlugs()
  const synthetic = Object.entries(SYNTHETIC_HOSTS).flatMap(([host, dir]) =>
    existsSync(join(dir, 'app.yaml')) ? [host] : []
  )
  // The synthetic hosts first: the kitchen-sink carries the shared pages and the
  // whole console walk, so a long campaign has its anchor host before the templates.
  if (hosts === 'all') return [...synthetic, ...templates].filter((h) => !OPT_IN_HOSTS.includes(h))
  const known = new Set([...templates, ...synthetic])
  const unknown = hosts.filter((h) => !known.has(h))
  if (unknown.length > 0)
    throw new Error(`unknown host(s) ${unknown.join(', ')} — templates: ${templates.join(', ')}`)
  return hosts
}

const readSeedUsers = (dir: string): readonly SeedUser[] => {
  const file = join(dir, 'seed', 'users.yaml')
  return existsSync(file) ? parseSeedUsers(Bun.YAML.parse(readFileSync(file, 'utf8'))) : []
}

/** This host's row of {@link HOST_ENV_TABLE}, when it has one. */
const readHostEnvRow = (host: string): BehaviourEnv | undefined => {
  if (!existsSync(HOST_ENV_TABLE)) return undefined
  const table = JSON.parse(readFileSync(HOST_ENV_TABLE, 'utf8')) as Record<string, unknown>
  const row = table[host]
  return row === undefined ? undefined : parseBehaviourEnv(row, `${HOST_ENV_TABLE} → ${host}`)
}

/** Every `seed/<table>.yaml`'s record keys. */
const readSeedKeys = (dir: string): Readonly<Record<string, readonly string[]>> => {
  const seedDir = join(dir, 'seed')
  if (!existsSync(seedDir)) return {}
  return Object.fromEntries(
    walkSync({ root: seedDir, extensions: ['.yaml', '.yml'] }).flatMap((file) => {
      const records = (Bun.YAML.parse(readFileSync(file, 'utf8')) as { records?: unknown } | null)
        ?.records
      if (!Array.isArray(records)) return []
      const keys = records.flatMap((r: unknown) =>
        typeof (r as { key?: unknown }).key === 'string' ? [(r as { key: string }).key] : []
      )
      return [[basename(file).replace(/\.ya?ml$/, ''), keys]]
    })
  )
}

/** Gather a host's facts from disk. `hasAuth` comes from the loaded config. */
export const readHostFacts = (host: string, hasAuth: boolean): HostFacts => {
  const syntheticDir = SYNTHETIC_HOSTS[host]
  const kind: HostKind = syntheticDir === undefined ? 'template' : 'synthetic'
  const dir = syntheticDir ?? join(TEMPLATES_DIR, host)
  const appScenarios =
    syntheticDir === undefined
      ? `${templateStoriesDir(host)}/behaviour/scenarios.json`
      : join(syntheticDir, 'scenarios.json')
  const envFile = join(dir, BEHAVIOUR_ENV_FILE)
  const fileEnv = existsSync(envFile)
    ? parseBehaviourEnv(JSON.parse(readFileSync(envFile, 'utf8')), envFile)
    : undefined
  const tableRow = readHostEnvRow(host)
  const behaviourEnv =
    fileEnv === undefined
      ? tableRow
      : tableRow === undefined
        ? fileEnv
        : mergeBehaviourEnv(fileEnv, tableRow)
  return {
    host,
    kind,
    dir,
    hasSeed: existsSync(join(dir, 'seed')),
    hasAuth,
    seedUsers: readSeedUsers(dir),
    harnessUsers: readHarnessUsers(host),
    ...(behaviourEnv === undefined ? {} : { behaviourEnv }),
    seedKeys: readSeedKeys(dir),
    ...(existsSync(appScenarios) ? { appScenarios } : {}),
    ...(existsSync(CONSOLE_SCENARIOS) ? { consoleScenarios: CONSOLE_SCENARIOS } : {}),
  }
}
